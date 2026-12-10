/**
 * POST /api/admin/companies/:id/monitoring  { paused: boolean }
 * Super admin only. The manual "pause monitoring" switch for overdue billing.
 * Paused = detection still logs, but /api/yolo/ingest creates no alerts or emails,
 * and every user of that company sees the red NOT MONITORING bar.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { requireSuperAdmin } from '@/app/lib/require-super-admin';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireSuperAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  let paused: boolean;
  try {
    const body = await request.json();
    if (typeof body?.paused !== 'boolean') throw new Error();
    paused = body.paused;
  } catch {
    return NextResponse.json({ success: false, error: 'Body must be { paused: boolean }' }, { status: 400 });
  }

  const company = await prisma.company.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  if (!company) return NextResponse.json({ success: false, error: 'Company not found' }, { status: 404 });

  const monitoringPausedAt = paused ? new Date() : null;
  await prisma.company.update({ where: { id }, data: { monitoringPausedAt } as any });
  console.log(`[admin][monitoring] company ${id} ${paused ? 'PAUSED' : 'resumed'} by ${auth.session.user?.email}`);

  return NextResponse.json({ success: true, data: { monitoringPausedAt } });
}
