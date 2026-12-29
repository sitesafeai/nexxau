/**
 * POST /api/yolo/ingest
 * Rule-based detection ingest from YOLO detection service.
 * Expects: { camera_id, violations: [{type, confidence, bbox}], frame_data }
 * Auth: Bearer INTERNAL_SERVICE_TOKEN
 *
 * Flow:
 *   1. Log every detection to DetectionLog (always)
 *   2. Load active CustomRules for this camera/worksite
 *   3. For each rule whose objectClass matches a detected violation:
 *      - Create SafetyViolation (always logged)
 *      - Create Alert record
 *      - Emit alertCreated event (in-app notifications)
 *      - Send Resend email to rule.emailRecipients if emailEnabled
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { isOnCooldown, setCooldown } from '@/app/lib/cooldown';
import { siteManagerEmails } from '@/app/lib/starter-rules';
import { emitAlertCreated } from '@/app/lib/alert-events';
import { isCompliancePass } from '@/app/lib/detection-classes';
import { isDetectionInZone, zonesFromCameraMetadata } from '@/app/lib/zones';
import { sendEmailAlert } from '@/lib/notifications';
import { sendAlertSms } from '@/app/lib/sms-telnyx';
import { signedSnapshotUrl } from '@/app/lib/snapshot-token';

const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? '';

// Map custom-rule severity strings → AlertSeverity enum values
const SEVERITY_MAP: Record<string, 'HIGH' | 'MEDIUM' | 'LOW'> = {
  critical: 'HIGH',
  high:     'HIGH',
  medium:   'MEDIUM',
  low:      'LOW',
};

export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization');
  if (auth !== `Bearer ${INTERNAL_TOKEN}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json();
  const { camera_id, violations, frame_data, frame_size } = body as {
    camera_id: string;
    violations: { type?: string; confidence?: number; bbox?: number[] }[];
    frame_data?: string | null; // base64 JPEG data URI from YOLO service
    // [width, height] of the frame the bboxes were measured against. The snapshot
    // itself is downscaled to <=640px, so this is what lets /api/alerts/:id/snapshot
    // rescale the box onto the stored image. Absent on pre-annotation deploys.
    frame_size?: number[] | null;
  };

  if (!camera_id || !Array.isArray(violations) || violations.length === 0) {
    return NextResponse.json({ ok: true });
  }

  const camera = await prisma.camera.findUnique({
    where: { id: camera_id },
    include: { worksite: true },
  });

  if (!camera) {
    return NextResponse.json({ error: 'Camera not found' }, { status: 404 });
  }

  const now = new Date();

  // 0. Stamp lastSeenAt on the camera AND write a CameraHealth record so the
  //    health system knows this camera is online even when YOLO slows down.
  //    Both are fire-and-forget — never block detection logging.
  prisma.camera.update({
    where: { id: camera_id },
    data: {
      status: 'online',
      metadata: {
        ...((camera.metadata as Record<string, unknown>) ?? {}),
        lastSeenAt: now.toISOString(),
      },
    },
  }).catch((e) => console.warn('[ingest] camera status update failed:', e?.message));

  // Write a CameraHealth row — the CAMERA report picks the latest via
  // `orderBy: { lastCheck: 'desc' }, take: 1`.
  prisma.cameraHealth.create({
    data: {
      cameraId:  camera_id,
      status:    'ONLINE',
      lastCheck: now,
    },
  }).catch((e) => console.warn('[ingest] cameraHealth write failed:', e?.message));

  // Prune old CameraHealth rows (~1% of requests) to prevent table bloat
  if (Math.random() < 0.01) {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    prisma.cameraHealth
      .deleteMany({ where: { lastCheck: { lt: cutoff } } })
      .catch(() => {});
  }

  // 1. Log every detection to DetectionLog
  for (const v of violations) {
    await prisma.detectionLog.create({
      data: {
        cameraId:    camera_id,
        worksiteId:  camera.worksiteId,
        type:        v.type ?? 'unknown',
        confidence:  Number(v.confidence) || 0,
        bbox:        v.bbox ?? [],
        frameData:   frame_data ?? null,
        timestamp:   now,
      },
    });
  }

  // 1b. Billing pause (lib/billing-state.ts): keep the detection log above so the history
  //     is intact, but create NO alerts or emails. The UI shows every user a red
  //     NOT MONITORING bar, so nobody believes the site is watched.
  if (camera.worksite?.companyId) {
    const co = (await prisma.company
      .findUnique({ where: { id: camera.worksite.companyId }, select: { monitoringPausedAt: true } as any })
      .catch(() => null)) as { monitoringPausedAt?: Date | null } | null;
    if (co?.monitoringPausedAt) {
      console.log(`[ingest] camera ${camera_id}: company monitoring paused (billing) — no alerts`);
      return NextResponse.json({ ok: true, paused: true, alertsCreated: 0 });
    }
  }

  // 2. Load active CustomRules scoped to this camera or its worksite
  const customRules = await prisma.customRule.findMany({
    where: {
      isActive: true,
      OR: [
        // New: rule explicitly lists this camera in cameraIds array
        { cameraIds: { has: camera_id } },
        // Backward compat: old single-camera rules
        { cameraId: camera_id },
        // Global rules: scoped to this worksite with no specific cameras set
        { worksiteId: camera.worksiteId, cameraId: null, cameraIds: { isEmpty: true } },
      ],
    },
  });

  // Diagnostic: always log what came in and how many rules are even in scope for this
  // camera, so "why didn't this fire" is answerable from Railway logs in 10 seconds
  // instead of guessing. This was previously completely silent either way.
  const incomingSummary = violations
    .map((v) => `${v.type ?? 'unknown'}@${Math.round((v.confidence ?? 0) * 100)}%`)
    .join(', ');
  console.log(`[ingest] camera=${camera_id} received [${incomingSummary}] — ${customRules.length} active rule(s) in scope`);

  // Zones are normalised polygons stored on the camera; bboxes arrive in original frame
  // pixels. frame_size is what bridges the two — see app/lib/zones.ts.
  const cameraZones = zonesFromCameraMetadata(camera.metadata);
  const frameW = Array.isArray(frame_size) ? Number(frame_size[0]) || 0 : 0;
  const frameH = Array.isArray(frame_size) ? Number(frame_size[1]) || 0 : 0;

  // 3. Evaluate each rule against the incoming violations
  for (const rule of customRules) {
    const criteria      = rule.detectionCriteria as Record<string, any>;
    const targetClass   = criteria?.objectClass as string | undefined;
    const minConf       = rule.confidenceThreshold ?? 0.5;

    if (!targetClass) {
      console.log(`[ingest] rule ${rule.id} (${rule.name}) skipped — no objectClass in detectionCriteria`);
      continue;
    }

    // Find the best matching detection of this class, regardless of confidence, so we
    // can tell the difference between "class not detected" and "detected but too low
    // confidence" — those are very different bugs to chase.
    const candidates = violations.filter((v: { type?: string }) => v.type === targetClass);
    const confident = candidates.filter((v: { confidence?: number }) => (v.confidence ?? 0) >= minConf);

    // ── Zone scoping ──────────────────────────────────────────────────────────
    // Any rule can be limited to a drawn area via detectionCriteria.zoneId. This
    // replaces the old "zone_violation" detectionType, which never worked: ingest only
    // ever matched objectClass, so a zone rule fired on every person in frame no matter
    // where the drawn area was.
    //
    // Needs frame_size to denormalise the polygon. The detector has sent it since the
    // snapshot-annotation work; if it's missing (older detector build) we FAIL OPEN and
    // let the rule fire, logging loudly. On a safety product a missed alert is worse
    // than a wrongly-scoped one.
    const zoneId = criteria?.zoneId as string | undefined;
    let match = confident[0];
    if (zoneId && confident.length > 0) {
      const zone = cameraZones.find((z) => z.id === zoneId);
      if (!zone) {
        console.warn(`[ingest] rule ${rule.id} (${rule.name}) references zone "${zoneId}" which no longer exists on this camera — firing unscoped`);
      } else if (!frameW || !frameH) {
        console.warn(`[ingest] rule ${rule.id} (${rule.name}) is zone-scoped but the payload carried no frame_size — cannot test the polygon, firing unscoped`);
      } else {
        const anchor = (criteria?.zoneAnchor as 'feet' | 'center') ?? undefined;
        const inZone = confident.filter((v) =>
          Array.isArray(v.bbox) && v.bbox.length === 4
            ? isDetectionInZone(v.bbox as [number, number, number, number], frameW, frameH, zone, anchor)
            : false
        );
        if (inZone.length === 0) {
          console.log(`[ingest] rule ${rule.id} (${rule.name}) target=${targetClass} detected but outside zone "${zone.name}" — not triggered`);
          continue;
        }
        match = inZone[0];
      }
    }

    if (!match) {
      if (candidates.length > 0) {
        const best = Math.max(...candidates.map((c) => c.confidence ?? 0));
        console.log(`[ingest] rule ${rule.id} (${rule.name}) target=${targetClass} SEEN at ${Math.round(best * 100)}% but rule requires >=${Math.round(minConf * 100)}% — not triggered`);
      }
      continue;
    }

    // Per-rule cooldown so we don't flood notifications. Duration now comes from the
    // rule's own cooldownMinutes (previously hardcoded to 60s for every rule regardless
    // of what was configured in the dashboard).
    const cooldownKey = `${camera_id}:rule:${rule.id}`;
    if (isOnCooldown(camera_id, cooldownKey)) {
      console.log(`[ingest] rule ${rule.id} (${rule.name}) matched but on cooldown — skipping`);
      continue;
    }
    const cooldownMs = Math.max(1, rule.cooldownMinutes ?? 1) * 60_000;
    setCooldown(camera_id, cooldownKey, cooldownMs);

    const conf = match.confidence as number;

    // A rule may legitimately target a COMPLIANT class (vest, helmet) to log that PPE
    // was confirmed. Those must never carry violation severity: the dashboard, the
    // safety score and the alert emails all read severity, so a "Safety Vest ✓" rule
    // left at high was surfacing a correctly-equipped worker as a high-severity safety
    // event. Clamp rather than reject, so existing rules keep logging as intended.
    const compliancePass = isCompliancePass(targetClass);
    const severity = compliancePass
      ? 'LOW'
      : SEVERITY_MAP[(rule.severity ?? 'medium').toLowerCase()] ?? 'MEDIUM';
    if (compliancePass && (rule.severity ?? '').toLowerCase() !== 'low') {
      console.log(
        `[ingest] rule ${rule.id} (${rule.name}) targets compliant class "${targetClass}" ` +
        `with severity="${rule.severity}" — clamped to LOW. Compliance confirmations are ` +
        `not violations; edit the rule if you meant to target no_${targetClass}.`
      );
    }

    // Always log a SafetyViolation record
    await prisma.safetyViolation.create({
      data: {
        cameraId:      camera_id,
        worksiteId:    camera.worksiteId,
        violationType: targetClass,
        // Same clamp as the Alert above — the SafetyViolation row feeds the safety
        // score, so a compliant detection logged as "high" would drag the score down
        // for a worker who was correctly equipped.
        severity:      severity.toLowerCase(),
        location:      camera.zone ?? camera.name,
        description:   rule.name,
        confidence:    conf,
        detectedAt:    now,
      },
    });

    // Always create an Alert record
    const alert = await prisma.alert.create({
      data: {
        title:        rule.name,
        description:  `${rule.name} detected on ${camera.name} (${Math.round(conf * 100)}% confidence)`,
        severity,
        status:       'ACTIVE',
        source:       'yolo_detection',
        location:     camera.zone ?? camera.name,
        worksiteId:   camera.worksiteId,
        cameraId:     camera_id,
        violationType: targetClass,
        metadata: {
          cameraId:    camera_id,
          cameraName:  camera.name,
          confidence:  conf,
          ruleId:      rule.id,
          ruleName:    rule.name,
          // store raw base64 here so snapshot endpoint can serve it
          snapshotData: frame_data ?? null,
          // Box of the ONE detection that tripped this rule, in original-frame pixels,
          // plus the frame dimensions needed to rescale it onto the downscaled snapshot.
          // Deliberately not every detection in the payload: when four people are in
          // frame and one is missing a vest, the email should point at that person.
          bbox:        Array.isArray(match.bbox) && match.bbox.length === 4 ? match.bbox : null,
          frameW:      Array.isArray(frame_size) ? frame_size[0] ?? null : null,
          frameH:      Array.isArray(frame_size) ? frame_size[1] ?? null : null,
        },
      },
    });

    // Back-fill detectionSnapshot with the URL to serve it (we now have the alert id)
    if (frame_data) {
      await prisma.alert.update({
        where: { id: alert.id },
        data: { detectionSnapshot: `/api/alerts/${alert.id}/snapshot` },
      });
    }

    // Emit for in-app notifications
    emitAlertCreated({
      id:          alert.id,
      title:       alert.title,
      description: alert.description,
      severity:    alert.severity,
      source:      alert.source,
      location:    alert.location ?? null,
      worksiteId:  alert.worksiteId ?? camera.worksiteId,
      status:      alert.status,
      metadata:    (alert.metadata as Record<string, any>) ?? {},
      createdAt:   alert.createdAt.toISOString(),
    });

    // Send email to rule's recipients + ALERT_EMAIL fallback.
    // ALERT_EMAIL env var is the catch-all for when no recipients are set on the rule
    // (also works around Resend's single-verified-address restriction in test mode).
    // Only when the rule has "Send email" on — this used to email recipients regardless
    // of the toggle. Starter rules (lib/starter-rules.ts) also email the site's managers,
    // looked up now so admins added later are included.
    let ruleRecipients: string[] = [];
    if (rule.emailEnabled) {
      ruleRecipients = Array.isArray(rule.emailRecipients)
        ? (rule.emailRecipients as string[]).filter(Boolean)
        : [];
      const settings = (rule.alertSettings as Record<string, any> | null) ?? {};
      if (settings.emailToSiteManagers && camera.worksiteId) {
        ruleRecipients = [...ruleRecipients, ...(await siteManagerEmails(camera.worksiteId).catch(() => []))];
      }
    }
    const fallbackEmail = process.env.ALERT_EMAIL?.trim();
    const allRecipients = fallbackEmail
      ? [...new Set([...ruleRecipients, fallbackEmail])]
      : ruleRecipients;

    console.log(`[ingest] rule ${rule.id} matched — allRecipients: [${allRecipients.join(', ')}], ALERT_EMAIL env: ${process.env.ALERT_EMAIL ?? '(not set)'}`);

    if (allRecipients.length > 0) {
      // Runtime vars, not NEXT_PUBLIC_APP_URL (inlined at build time, can be empty).
      const appUrl = process.env.APP_URL || process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://nexxau.com';
      // Signed: the snapshot route requires login, which an email client can't do.
      const snapshotUrl = frame_data ? signedSnapshotUrl(alert.id, appUrl) : undefined;
      sendEmailAlert(allRecipients, {
        cameraName:   camera.name,
        worksiteName: camera.worksite?.name ?? 'Unknown Worksite',
        type:         targetClass,
        confidence:   conf,
        timestamp:    now.toISOString(),
        snapshotUrl,
      }).then((ok) => {
        if (ok) {
          console.log(`[ingest] ✅ Alert email sent for rule ${rule.id} to: ${allRecipients.join(', ')}`);
        } else {
          console.error(`[ingest] ❌ Alert email FAILED for rule ${rule.id}`);
        }
      }).catch((err) =>
        console.error(`[ingest] ❌ Alert email exception for rule ${rule.id}:`, err)
      );
    } else {
      console.log(`[ingest] ⚠️  No email recipients for rule ${rule.id} — ALERT_EMAIL not set in Railway env vars, and rule has no emailRecipients. Skipping email.`);
    }

    // SMS (Telnyx). Only when the rule has "Send SMS" on, and only to numbers that opted in
    // themselves (sendAlertSms filters by SmsConsent). No-op until TELNYX_* env vars are set.
    if ((rule as any).smsEnabled) {
      sendAlertSms((rule as any).smsRecipients, {
        violation:    targetClass,
        worksiteName: camera.worksite?.name ?? 'your site',
        cameraName:   camera.name,
        at:           now,
      })
        .then((n) => n && console.log(`[ingest] 📱 ${n} alert SMS sent for rule ${rule.id}`))
        .catch((err) => console.error(`[ingest] ❌ Alert SMS exception for rule ${rule.id}:`, err));
    }
  }

  return NextResponse.json({ ok: true });
}
