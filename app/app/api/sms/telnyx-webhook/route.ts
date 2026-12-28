import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { revokeSmsConsent } from '@/app/lib/sms-consent-server';

// Telnyx messaging webhooks: delivery reports and inbound replies.
// Inbound STOP-type replies revoke that number's opt-in so we never text it again
// (Telnyx also blocks replies to opted-out numbers on its side).
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'OPTOUT', 'REVOKE']);

function verify(raw: string, sigB64: string | null, ts: string | null): boolean {
  const pub = process.env.TELNYX_PUBLIC_KEY;
  if (!pub) return true; // not configured yet: accept (set TELNYX_PUBLIC_KEY before going live)
  if (!sigB64 || !ts) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // reject replays older than 5 min
  try {
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pub, 'base64')]);
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(`${ts}|${raw}`), key, Buffer.from(sigB64, 'base64'));
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!verify(raw, req.headers.get('telnyx-signature-ed25519'), req.headers.get('telnyx-timestamp'))) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 403 });
  }
  let evt: any;
  try { evt = JSON.parse(raw); } catch { return NextResponse.json({ error: 'Bad JSON' }, { status: 400 }); }

  const type = evt?.data?.event_type as string | undefined;
  const p = evt?.data?.payload ?? {};
  if (type === 'message.received') {
    const word = String(p.text ?? '').trim().toUpperCase();
    const from = p.from?.phone_number as string | undefined;
    if (from && STOP_WORDS.has(word)) {
      await revokeSmsConsent(from);
      console.log(`[telnyx] opt-out recorded for ${from.slice(0, 5)}…`);
    }
  } else if (type === 'message.finalized') {
    const status = p.to?.[0]?.status;
    if (status && status !== 'delivered') console.warn(`[telnyx] message ${p.id} finished as ${status}`);
  }
  return NextResponse.json({ ok: true });
}
