/**
 * GET /api/company/billing-status — powers the top BillingBanner on every app page.
 *
 * Any signed-in user with a company may call it, but non-admins only ever learn
 * whether monitoring is PAUSED (they need to know their site isn't watched). The
 * overdue amount/days are admin-only — a site worker doesn't need to see the boss's
 * invoice status.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { getCachedSession } from '@/app/lib/session-cache';
import { normalizeRole } from '@/app/lib/roles';
import { computeBillingState } from '@/app/lib/billing-state';

export async function GET(request: NextRequest) {
  const session = await getCachedSession(request);
  const user = session?.user as { companyId?: string; role?: string } | undefined;
  if (!user) return NextResponse.json({ success: false }, { status: 401 });
  if (!user.companyId) return NextResponse.json({ success: true, data: null });

  const company = (await prisma.company.findUnique({
    where: { id: user.companyId },
    select: {
      name: true,
      pilotEndsAt: true,
      monitoringPausedAt: true,
      billingRecords: {
        where: { paidThrough: { not: null } },
        orderBy: { paidThrough: 'desc' },
        take: 1,
        select: { paidThrough: true },
      },
    } as any,
  })) as any;
  if (!company) return NextResponse.json({ success: true, data: null });

  const state = computeBillingState(company, company.billingRecords?.[0]?.paidThrough ?? null);
  const role = normalizeRole(user.role);
  const isAdmin = role === 'COMPANY_ADMIN' || role === 'SUPER_ADMIN';

  if (!isAdmin) {
    return NextResponse.json({
      success: true,
      data: state.stage === 'paused' ? { stage: 'paused', pausedAt: state.pausedAt, isAdmin: false, companyName: company.name } : null,
    });
  }
  return NextResponse.json({ success: true, data: { ...state, isAdmin: true, companyName: company.name } });
}
