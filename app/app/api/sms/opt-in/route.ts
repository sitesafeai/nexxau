import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { normalizePhoneInput } from '@/app/lib/phone-normalize';

import { SMS_CONSENT_TEXT } from '@/app/lib/sms-consent';

// Public SMS opt-in endpoint used by /sms (A2P 10DLC consent record).
// Stores WHO consented, to WHAT exact text, WHEN, and from WHERE.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const name = String(body.name ?? '').trim().slice(0, 120);
    const company = String(body.company ?? '').trim().slice(0, 160);
    const phone = normalizePhoneInput(String(body.phone ?? ''));
    const agreed = body.agreed === true;

    if (!name || !phone) {
      return NextResponse.json({ error: 'Name and a valid mobile number are required.' }, { status: 400 });
    }
    if (!agreed) {
      return NextResponse.json({ error: 'You must tick the SMS consent box to sign up for text alerts.' }, { status: 400 });
    }

    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null;
    await (prisma as any).smsConsent.create({
      data: {
        phoneNumber: phone,
        name,
        company: company || null,
        consentText: SMS_CONSENT_TEXT,
        source: 'web:/sms',
        ipAddress: ip,
        userAgent: req.headers.get('user-agent')?.slice(0, 300) ?? null,
      },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[SMS opt-in] error', err);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
