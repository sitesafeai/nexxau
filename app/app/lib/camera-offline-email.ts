import { prisma } from './prisma';
import { sendResendHtml, isResendConfigured } from './resend-mail';
import { writeAuditLog } from './audit';

// "Camera went offline" / "back online" emails.
// Who gets them: that worksite's ADMINs and SUPERVISORs, plus the company's COMPANY_ADMINs,
// unless they switched it off in Settings (User.cameraOfflineEmails).
// Called from /api/cameras/heartbeat when a camera flips online <-> offline.

const db = prisma as any;
const APP = (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://nexxau.com').replace(/\/$/, '');

type Cam = { id: string; name: string | null; worksiteId: string | null };

async function recipientsFor(worksiteId: string): Promise<{ emails: string[]; siteName: string }> {
  const site = await prisma.worksite.findUnique({ where: { id: worksiteId }, select: { name: true, companyId: true } });
  if (!site) return { emails: [], siteName: 'your site' };
  const users = await db.user.findMany({
    where: {
      email: { not: null },
      cameraOfflineEmails: true,
      OR: [
        { role: 'COMPANY_ADMIN', companyId: site.companyId },
        { worksiteAccess: { some: { worksiteId, role: { in: ['ADMIN', 'SUPERVISOR'] } } } },
      ],
    },
    select: { email: true },
  });
  const emails = [...new Set(users.map((u: { email: string }) => u.email.toLowerCase()))] as string[];
  return { emails, siteName: site.name };
}

function wrap(title: string, body: string, color: string) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
  <div style="border-left:4px solid ${color};padding:4px 0 4px 14px;margin-bottom:16px"><h2 style="margin:0;font-size:20px">${title}</h2></div>
  ${body}
  <p style="margin:24px 0"><a href="${APP}/dashboard" style="background:#0f172a;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">Open dashboard</a></p>
  <p style="font-size:12px;color:#64748b">Nexxau Safety Monitoring. You get this because you manage this site. Turn these emails off in Settings → Camera Status Emails.</p></div>`;
}

// Which email went out last for this camera is tracked as AuditLog rows, NOT in
// Camera.metadata: every heartbeat rewrites metadata (lastSeenAt) a few times a minute,
// which raced with and wiped/restored the old "offlineEmailAt" marker.
const OFFLINE_EMAIL = 'CAMERA_OFFLINE_EMAIL';
const ONLINE_EMAIL = 'CAMERA_ONLINE_EMAIL';
const MAX_OFFLINE_EMAILS_PER_HOUR = 4; // a badly flapping camera stops emailing after 4/hour

async function lastStatusEmail(cameraId: string): Promise<'offline' | 'online' | null> {
  const row = await db.auditLog.findFirst({
    where: { entityId: cameraId, action: { in: [OFFLINE_EMAIL, ONLINE_EMAIL] } },
    orderBy: { createdAt: 'desc' },
    select: { action: true },
  });
  return row ? (row.action === OFFLINE_EMAIL ? 'offline' : 'online') : null;
}

// Resend's free plan allows 2 requests/second; a violation email often goes out in the
// same second as a status change. Retry a couple of times instead of dropping it.
async function sendWithRetry(opts: Parameters<typeof sendResendHtml>[0]) {
  let res = await sendResendHtml(opts);
  for (let i = 0; i < 2 && !res.success; i++) {
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    res = await sendResendHtml(opts);
  }
  return res;
}

async function logEmail(cam: Cam, action: string, to: string[]) {
  await writeAuditLog({
    action, entity: 'CAMERA', entityId: cam.id, entityName: cam.name, worksiteId: cam.worksiteId,
    severity: 'INFO', result: 'SUCCESS', details: { recipients: to.length },
  });
}

export async function notifyCameraOffline(cam: Cam, lastSeen: Date | null) {
  if (!cam.worksiteId || !isResendConfigured()) return;
  if ((await lastStatusEmail(cam.id)) === 'offline') return; // already told them it's down
  const sentLastHour = await db.auditLog.count({
    where: { entityId: cam.id, action: OFFLINE_EMAIL, createdAt: { gt: new Date(Date.now() - 60 * 60_000) } },
  });
  if (sentLastHour >= MAX_OFFLINE_EMAILS_PER_HOUR) return;

  const { emails, siteName } = await recipientsFor(cam.worksiteId);
  if (emails.length === 0) return;
  const name = cam.name || 'A camera';
  const seen = lastSeen ? lastSeen.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }) + ' ET' : 'unknown';
  const res = await sendWithRetry({
    to: emails,
    subject: `Camera offline: ${name} at ${siteName}`,
    html: wrap(`${name} is offline`, `<p><b>${name}</b> at <b>${siteName}</b> stopped sending video. Nexxau is <b>not monitoring</b> this camera until it comes back.</p>
      <p>Last seen: ${seen}</p>
      <p>Common causes: site internet or power went out, the on-site device lost power, or the camera was unplugged or moved.</p>`, '#dc2626'),
  });
  if (res.success) await logEmail(cam, OFFLINE_EMAIL, emails);
  else console.warn('[camera-offline-email] offline send failed:', res.error);
}

export async function notifyCameraOnline(cam: Cam) {
  if (!cam.worksiteId || !isResendConfigured()) return;
  if ((await lastStatusEmail(cam.id)) !== 'offline') return; // only follow up an offline email
  const { emails, siteName } = await recipientsFor(cam.worksiteId);
  if (emails.length === 0) return;
  const name = cam.name || 'Your camera';
  const res = await sendWithRetry({
    to: emails,
    subject: `Back online: ${name} at ${siteName}`,
    html: wrap(`${name} is back online`, `<p><b>${name}</b> at <b>${siteName}</b> is sending video again. Monitoring has resumed.</p>`, '#16a34a'),
  });
  if (res.success) await logEmail(cam, ONLINE_EMAIL, emails);
  else console.warn('[camera-offline-email] online send failed:', res.error);
}
