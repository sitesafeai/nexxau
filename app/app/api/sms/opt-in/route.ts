import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { prisma } from '@/app/lib/prisma';
import { normalizePhoneInput } from '@/app/lib/phone-normalize';
import { SMS_CONSENT_TEXT } from '@/app/lib/sms-consent';

// SMS opt-in for the LOGGED-IN user only (Settings → SMS safety alerts).
// Each opt-in row records WHO agreed, to WHAT exact text, WHEN, and from WHERE (A2P 10DLC proof).
const db = prisma as any;

async function currentUser() {
  const session = await getServerSession(authOptions);
  const id = (session?.user as any)?.id as string | undefined;
  if (!id) return null;
  return prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, phoneNumber: true, company: { select: { name: true } } },
  });
}

// GET → is this user signed up right now?
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const active = await db.smsConsent.findFirst({
    where: { userId: user.id, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  return NextResponse.json({
    optedIn: !!active,
    phoneNumber: active?.phoneNumber ?? user.phoneNumber ?? '',
    since: active?.createdAt ?? null,
  });
}

// POST { phone, agreed: true } → sign up (replaces any earlier number)
export async function POST(req: NextRequest) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({}));
    const phone = normalizePhoneInput(String(body.phone ?? ''));
    if (!phone) return NextResponse.json({ error: 'Enter a valid mobile number.' }, { status: 400 });
    if (body.agreed !== true) {
      return NextResponse.json({ error: 'Tick the consent box to turn on text alerts.' }, { status: 400 });
    }
    const now = new Date();
    await db.smsConsent.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
    await db.smsConsent.create({
      data: {
        userId: user.id,
        phoneNumber: phone,
        name: user.name || user.email || 'Unknown',
        company: user.company?.name ?? null,
        consentText: SMS_CONSENT_TEXT,
        source: 'app:settings',
        ipAddress: (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || null,
        userAgent: req.headers.get('user-agent')?.slice(0, 300) ?? null,
      },
    });
    await prisma.user.update({ where: { id: user.id }, data: { phoneNumber: phone } });
    return NextResponse.json({ ok: true, phoneNumber: phone });
  } catch (err) {
    console.error('[SMS opt-in] POST error', err);
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}

// DELETE → turn texts off (same effect as replying STOP)
export async function DELETE() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  await db.smsConsent.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  return NextResponse.json({ ok: true });
}
