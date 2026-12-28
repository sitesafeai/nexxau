// SMS alerts via Telnyx (replaces the removed Twilio code; Twilio rejected the account).
//
// Env vars (Railway → next):
//   TELNYX_API_KEY       API key from portal.telnyx.com → Keys & Credentials
//   TELNYX_FROM_NUMBER   your Telnyx 10DLC number, E.164 (e.g. +13055550123)
//   TELNYX_PUBLIC_KEY    portal → Keys & Credentials → Public Key (verifies webhooks)
// Texts only go to numbers with an active self opt-in (Settings → SMS Safety Alerts).

import { filterToConsented } from './sms-consent-server';

const API = 'https://api.telnyx.com/v2/messages';
const APP = (process.env.APP_URL || process.env.NEXTAUTH_URL || 'https://nexxau.com').replace(/\/$/, '');

export function isSmsConfigured(): boolean {
  return !!(process.env.TELNYX_API_KEY && process.env.TELNYX_FROM_NUMBER);
}

export async function sendSms(to: string, text: string): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (!isSmsConfigured()) return { ok: false, error: 'Telnyx not configured' };
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.TELNYX_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: process.env.TELNYX_FROM_NUMBER,
        to,
        text,
        webhook_url: `${APP}/api/sms/telnyx-webhook`,
      }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, error: j?.errors?.[0]?.detail || `HTTP ${r.status}` };
    return { ok: true, id: j?.data?.id };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'network error' };
  }
}

const LABELS: Record<string, string> = {
  no_helmet: 'No hard hat',
  no_vest: 'No safety vest',
  person_detected: 'Person detected',
};

/** One alert text per opted-in recipient. Matches the sample message registered with the carriers. */
export async function sendAlertSms(
  recipients: unknown,
  d: { violation: string; worksiteName: string; cameraName: string; at: Date }
): Promise<number> {
  if (!isSmsConfigured()) return 0;
  const to = await filterToConsented(recipients);
  if (to.length === 0) return 0;
  const label = LABELS[d.violation] || d.violation.replace(/_/g, ' ');
  const time = d.at.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  const text = `Nexxau: ${label} detected at ${d.worksiteName}, ${d.cameraName}, ${time}. View: ${APP.replace(/^https?:\/\//, '')}/dashboard. Reply STOP to opt out.`;
  let sent = 0;
  for (const n of to) {
    const res = await sendSms(n, text);
    if (res.ok) sent++;
    else console.warn(`[sms] send to ${n.slice(0, 5)}… failed: ${res.error}`);
  }
  return sent;
}
