/**
 * POST /api/cameras/heartbeat
 * Lightweight "I'm alive" ping from the YOLO detection service.
 * Called on a regular interval (e.g. every 30 s) even when there are no detections,
 * so cameras don't go offline just because the scene is clean.
 *
 * Auth: Bearer INTERNAL_SERVICE_TOKEN (same token as /api/yolo/ingest)
 *
 * Body: { camera_ids: string[] }   — batch ping multiple cameras at once
 *  OR   { camera_id: string }      — single camera
 */

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { writeAuditLog } from '@/app/lib/audit';
import { notifyCameraOffline, notifyCameraOnline } from '@/app/lib/camera-offline-email';
import { setDetectorStatus } from '@/app/lib/detector-status';

const INTERNAL_TOKEN = process.env.INTERNAL_SERVICE_TOKEN ?? '';

export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization');
  if (!INTERNAL_TOKEN || auth !== `Bearer ${INTERNAL_TOKEN}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { camera_ids?: string[]; camera_id?: string; service?: unknown; sweep?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // The detector piggybacks its loaded-model state on the heartbeat because it runs no
  // inbound HTTP server. Optional — older detector builds simply omit it.
  if (body.service) setDetectorStatus(body.service);

  // Normalise to an array
  const ids: string[] = body.camera_ids?.length
    ? body.camera_ids
    : body.camera_id
    ? [body.camera_id]
    : [];

  const now = new Date();

  // {sweep: true} with no camera ids: the detector's once-a-minute check-in. Just look for
  // cameras that went quiet. This is what catches a site whose ONLY camera died.
  if (!ids.length && body.sweep === true) {
    const flipped = await sweepOfflineCameras(now, []);
    return NextResponse.json({ ok: true, sweep: true, offline: flipped });
  }

  if (!ids.length) {
    return NextResponse.json({ error: 'No camera IDs provided' }, { status: 400 });
  }

  // Only act on camera IDs that actually exist in the DB — grab current status for transition detection
  const existingCameras = await prisma.camera.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, status: true, worksiteId: true },
  });
  const validIds = existingCameras.map((c) => c.id);

  if (!validIds.length) {
    return NextResponse.json({ ok: false, error: 'No matching cameras found', updated: 0 }, { status: 404 });
  }

  // Cameras that are transitioning from offline → online
  const comingOnline = existingCameras.filter((c) => c.status !== 'online');

  // Update camera.status for all valid IDs in one query
  await prisma.camera.updateMany({
    where: { id: { in: validIds } },
    data: { status: 'online' },
  });

  // The detector only sends heartbeats while frames are actually arriving, so this is
  // the real "stream is live" signal. Before, CameraHealth was only written by ingest
  // when something was DETECTED — an empty site (nobody in frame) went "offline" in the
  // dashboard after 60s, and uptime had no data. Fire-and-forget.
  prisma.cameraHealth
    .createMany({ data: validIds.map((cameraId) => ({ cameraId, status: 'ONLINE' as const, lastCheck: now })) })
    .catch((e) => console.warn('[heartbeat] cameraHealth write failed:', e?.message));
  if (Math.random() < 0.01) {
    prisma.cameraHealth
      .deleteMany({ where: { lastCheck: { lt: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000) } } })
      .catch(() => {});
  }

  // Log CAMERA_ONLINE transitions (fire-and-forget)
  for (const cam of comingOnline) {
    notifyCameraOnline({ id: cam.id, name: cam.name ?? null, worksiteId: cam.worksiteId ?? null })
      .catch((e: any) => console.warn('[heartbeat] back-online email failed:', e?.message));
    writeAuditLog({
      action: 'CAMERA_ONLINE',
      entity: 'CAMERA',
      entityId: cam.id,
      entityName: cam.name || cam.id,
      worksiteId: cam.worksiteId,
      severity: 'INFO',
      result: 'SUCCESS',
      details: { previousStatus: cam.status || 'unknown' },
    }).catch(() => {});
  }

  // Detect cameras that have gone offline: any camera still marked online whose last
  // heartbeat is older than 90 s (3 missed). This used to only check cameras at the SAME
  // worksites as the cameras in this heartbeat, so a 1-camera site could never be detected
  // as offline (when its only camera dies, nothing from that site heartbeats any more).
  // Now any heartbeat from any live camera checks every camera. Cameras that never sent a
  // heartbeat (not managed by the detector) are skipped rather than flipped offline.
  await sweepOfflineCameras(now, validIds);

  // Write a CameraHealth row per camera — one round-trip per camera, but typically
  // the YOLO service only manages a handful of cameras so this is fine.
  const healthWrites = validIds.map((cameraId) =>
    prisma.cameraHealth
      .create({ data: { cameraId, status: 'ONLINE', lastCheck: now } })
      .catch((e) => console.warn(`[heartbeat] health write failed for ${cameraId}:`, e?.message))
  );

  // Stamp lastSeenAt on each camera's metadata — do it one-by-one so we can
  // merge the existing JSON rather than replacing it.
  const metaWrites = validIds.map(async (cameraId) => {
    try {
      const cam = await prisma.camera.findUnique({
        where: { id: cameraId },
        select: { metadata: true },
      });
      await prisma.camera.update({
        where: { id: cameraId },
        data: {
          metadata: {
            ...((cam?.metadata as Record<string, unknown>) ?? {}),
            lastSeenAt: now.toISOString(),
          },
        },
      });
    } catch (e: any) {
      console.warn(`[heartbeat] metadata stamp failed for ${cameraId}:`, e?.message);
    }
  });

  await Promise.all([...healthWrites, ...metaWrites]);

  // Prune CameraHealth rows older than 7 days — fire-and-forget, runs ~1% of requests
  if (Math.random() < 0.01) {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    prisma.cameraHealth
      .deleteMany({ where: { lastCheck: { lt: cutoff } } })
      .catch((e) => console.warn('[heartbeat] prune failed:', e?.message));
  }

  return NextResponse.json({ ok: true, updated: validIds.length, at: now.toISOString() });
}

async function sweepOfflineCameras(now: Date, excludeIds: string[]): Promise<number> {
  let flipped = 0;
  const staleThreshold = new Date(now.getTime() - 90_000);
  const staleCameras = await prisma.camera.findMany({
    where: {
      id: { notIn: excludeIds },
      status: 'online',
    },
    select: { id: true, name: true, worksiteId: true },
  });
  
  if (staleCameras.length) {
    // Verify they actually have no recent heartbeat before marking offline
    for (const cam of staleCameras) {
      const latestHealth = await prisma.cameraHealth.findFirst({
        where: { cameraId: cam.id },
        orderBy: { lastCheck: 'desc' },
        select: { lastCheck: true },
      });
      if (latestHealth && latestHealth.lastCheck < staleThreshold) {
        // Mark offline
        flipped++;
        await prisma.camera.update({
          where: { id: cam.id },
          data: { status: 'offline' },
        }).catch(() => {});
        await prisma.cameraHealth.create({
          data: { cameraId: cam.id, status: 'OFFLINE', lastCheck: now },
        }).catch(() => {});
        writeAuditLog({
          action: 'CAMERA_OFFLINE',
          entity: 'CAMERA',
          entityId: cam.id,
          entityName: cam.name || cam.id,
          worksiteId: cam.worksiteId,
          severity: 'WARNING',
          result: 'SUCCESS',
          details: { lastSeen: latestHealth?.lastCheck?.toISOString() || null },
        }).catch(() => {});
  
        // Email site admins/supervisors (fire-and-forget). Replaces the old workflow
        // engine call, which never worked (the Workflow table lacks its columns).
        notifyCameraOffline(cam, latestHealth?.lastCheck ?? null)
          .catch((e: any) => console.warn('[heartbeat] offline email failed:', e?.message));
      }
    }
  }
  return flipped;
}
