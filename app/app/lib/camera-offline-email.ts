import { prisma } from './prisma';
import { sendResendHtml, isResendConfigured } from './resend-mail';

// "Camera went offline" / "back online" emails.
// Who gets them: that worksite's ADMINs and SUPERVISORs, plus the company's COMPANY_ADMINs,
// unless they switched it off in Settings (User.cameraOfflineEmails).
// Called from /api/cameras/heartbeat when a camera flips online <-> offline.

const db = prisma as any;
const APP = (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://nexxau.com').replace(/\/$/, '');
const RESEND_EVERY_MS = 30 * 60_000; // a flapping camera emails at most once per 30 min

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

export async function notifyCameraOffline(cam: Cam, lastSeen: Date | null) {
  if (!cam.worksiteId || !isResendConfigured()) return;
  const full = await prisma.camera.findUnique({ where: { id: cam.id }, select: { metadata: true } });
  const meta = ((full?.metadata as any) ?? {}) as Record<string, any>;
  const last = meta.offlineEmailAt ? new Date(meta.offlineEmailAt).getTime() : 0;
  if (Date.now() - last < RESEND_EVERY_MS) return;

  const { emails, siteName } = await recipientsFor(cam.worksiteId);
  if (emails.length === 0) return;
  const name = cam.name || 'A camera';
  const seen = lastSeen ? lastSeen.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' }) + ' ET' : 'unknown';
  const res = await sendResendHtml({
    to: emails,
    subject: `Camera offline: ${name} at ${siteName}`,
    html: wrap(`${name} is offline`, `<p><b>${name}</b> at <b>${siteName}</b> stopped sending video. Nexxau is <b>not monitoring</b> this camera until it comes back.</p>
      <p>Last seen: ${seen}</p>
      <p>Common causes: site internet or power went out, the on-site device lost power, or the camera was unplugged or moved.</p>`, '#dc2626'),
  });
  if (res.success) {
    await prisma.camera.update({ where: { id: cam.id }, data: { metadata: { ...meta, offlineEmailAt: new Date().toISOString() } } });
  } else {
    console.warn('[camera-offline-email] send failed:', res.error);
  }
}

export async function notifyCameraOnline(cam: Cam) {
  if (!cam.worksiteId || !isResendConfigured()) return;
  const full = await prisma.camera.findUnique({ where: { id: cam.id }, select: { metadata: true } });
  const meta = ((full?.metadata as any) ?? {}) as Record<string, any>;
  if (!meta.offlineEmailAt) return; // only follow up if we told them it went down
  const { emails, siteName } = await recipientsFor(cam.worksiteId);
  const name = cam.name || 'Your camera';
  if (emails.length) {
    await sendResendHtml({
      to: emails,
      subject: `Back online: ${name} at ${siteName}`,
      html: wrap(`${name} is back online`, `<p><b>${name}</b> at <b>${siteName}</b> is sending video again. Monitoring has resumed.</p>`, '#16a34a'),
    });
  }
  const { offlineEmailAt, ...rest } = meta;
  await prisma.camera.update({ where: { id: cam.id }, data: { metadata: rest } });
}
