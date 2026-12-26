import { prisma } from './prisma';
import { normalizePhoneInput } from './phone-normalize';

// Server-side SMS consent gate (A2P 10DLC / TCPA).
// Nobody gets a Nexxau text unless they opted in themselves in Settings and haven't opted out.
const db = prisma as any;

/** Returns only the numbers (normalized to E.164) that have an active opt-in. */
export async function filterToConsented(phones: unknown): Promise<string[]> {
  if (!Array.isArray(phones)) return [];
  const normalized = [...new Set(phones.map((p) => normalizePhoneInput(String(p ?? ''))).filter(Boolean) as string[])];
  if (normalized.length === 0) return [];
  const rows = await db.smsConsent.findMany({
    where: { phoneNumber: { in: normalized }, revokedAt: null },
    select: { phoneNumber: true },
  });
  const ok = new Set(rows.map((r: { phoneNumber: string }) => r.phoneNumber));
  return normalized.filter((p) => ok.has(p));
}

export async function hasActiveSmsConsent(phone: string): Promise<boolean> {
  return (await filterToConsented([phone])).length === 1;
}

/** userId → opted-in phone, for the given users. */
export async function optedInPhonesByUser(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await db.smsConsent.findMany({
    where: { userId: { in: userIds }, revokedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { userId: true, phoneNumber: true },
  });
  const m = new Map<string, string>();
  for (const r of rows) if (r.userId && !m.has(r.userId)) m.set(r.userId, r.phoneNumber);
  return m;
}

/** Called when Twilio reports an opt-out (STOP): revoke every active consent for that number. */
export async function revokeSmsConsent(phone: string): Promise<void> {
  const p = normalizePhoneInput(phone);
  if (!p) return;
  await db.smsConsent.updateMany({ where: { phoneNumber: p, revokedAt: null }, data: { revokedAt: new Date() } });
}
