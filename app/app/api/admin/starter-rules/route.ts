import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/app/lib/auth';
import { normalizeRole } from '@/app/lib/roles';
import { prisma } from '@/app/lib/prisma';
import { ensureStarterRules } from '@/app/lib/starter-rules';

export const runtime = 'nodejs';

// One-off backfill: give every worksite that already has cameras its starter rules
// (new worksites get them automatically when their first camera is added).
// Idempotent — a worksite that already has a rule for a class is skipped for that class.
export async function POST() {
  const session = await getServerSession(authOptions);
  if (!session?.user || normalizeRole(session.user.role) !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const sites = await prisma.worksite.findMany({
    where: { cameras: { some: {} } },
    select: { id: true, name: true },
  });
  const results: { worksite: string; created: string[] }[] = [];
  for (const s of sites) {
    results.push({ worksite: s.name, created: await ensureStarterRules(s.id, (session.user as any).id ?? null) });
  }
  return NextResponse.json({ ok: true, results });
}
