import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/app/lib/prisma';
import { getCachedSession } from '@/app/lib/session-cache';
import { normalizeRole } from '@/app/lib/roles';
import { enforceWorksiteAccess } from '@/app/lib/worksite-access';

/**
 * Tenant gates for /api/workflows. Before this, any signed-in user could list every
 * company's workflows (with their email/SMS recipients), edit or delete them by id,
 * and create "global" workflows (worksiteId null) that apply across all tenants.
 * Global workflows are now super-admin only. 404 (not 403) for anything foreign.
 */
export async function isSuperAdminRequest(request: NextRequest): Promise<boolean> {
  const s = await getCachedSession(request);
  return normalizeRole((s?.user as { role?: string } | undefined)?.role) === 'SUPER_ADMIN';
}

export async function accessibleWorksiteIds(request: NextRequest): Promise<string[] | null> {
  const s = await getCachedSession(request);
  const u = s?.user as { id?: string; email?: string; role?: string } | undefined;
  if (!u) return [];
  if (normalizeRole(u.role) === 'SUPER_ADMIN') return null; // everything
  const row = await prisma.user.findFirst({
    where: u.id ? { id: u.id } : { email: u.email || '' },
    select: { id: true, companyId: true },
  });
  if (!row) return [];
  const [byCompany, byAccess] = await Promise.all([
    row.companyId
      ? prisma.worksite.findMany({ where: { companyId: row.companyId }, select: { id: true } })
      : Promise.resolve([] as { id: string }[]),
    prisma.worksiteUser.findMany({ where: { userId: row.id }, select: { worksiteId: true } }),
  ]);
  return [...new Set([...byCompany.map((w) => w.id), ...byAccess.map((w) => w.worksiteId)])];
}

/** null = allowed; otherwise the response to return. */
export async function enforceWorkflowAccess(request: NextRequest, workflowId: string) {
  const wf = await prisma.workflow.findUnique({ where: { id: workflowId }, select: { worksiteId: true } });
  const notFound = NextResponse.json({ success: false, error: 'Workflow not found' }, { status: 404 });
  if (!wf) return notFound;
  if (!wf.worksiteId) return (await isSuperAdminRequest(request)) ? null : notFound;
  const denied = await enforceWorksiteAccess(request, wf.worksiteId);
  return denied ? (denied.status === 401 ? denied : notFound) : null;
}
