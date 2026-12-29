import { prisma } from './prisma';

// Starter rules: the two alerts every site needs on day one, created for a worksite the
// first time a camera is added to it. They are ordinary CustomRules (the only kind
// /api/yolo/ingest reads), scoped to the whole worksite so new cameras are covered too.
//
// Email goes to the site's managers, looked up when the alert fires (see
// siteManagerEmails), so a new admin starts getting alerts without anyone editing the
// rule. Customers can edit, pause or delete them like any other rule.
//
// Not the same thing as CameraRule / lib/defaultRules.ts — those rows are display-only
// and nothing in the detection path reads them.

const STARTERS = [
  { objectClass: 'no_helmet', name: 'No Hard Hat', description: 'A person is detected without a hard hat.' },
  { objectClass: 'no_vest', name: 'No Safety Vest', description: 'A person is detected without a high-visibility vest.' },
] as const;

const STARTER_CONFIDENCE = 0.5; // must stay >= YOLO_CONFIDENCE (0.25) or it can never fire

/**
 * Create the starter rules for a worksite unless it already has a site-wide rule for that
 * class. Safe to call repeatedly. Returns the names of the rules it created.
 */
export async function ensureStarterRules(worksiteId: string, createdBy?: string | null): Promise<string[]> {
  const existing = await prisma.customRule.findMany({
    where: { worksiteId },
    select: { detectionCriteria: true },
  });
  const covered = new Set(
    existing.map((r) => (r.detectionCriteria as Record<string, any> | null)?.objectClass).filter(Boolean)
  );

  const created: string[] = [];
  for (const s of STARTERS) {
    if (covered.has(s.objectClass)) continue;
    await prisma.customRule.create({
      data: {
        name: s.name,
        description: s.description,
        ruleType: 'object_detection',
        category: 'safety',
        severity: 'high',
        isActive: true,
        priority: 2,
        detectionCriteria: { detectionType: 'object_present', objectClass: s.objectClass, zoneId: null, starter: true },
        triggerConditions: {},
        alertSettings: { actions: ['send_email'], severity: 'high', emailToSiteManagers: true, smsRecipients: [], emailRecipients: [] },
        aiModelType: 'yolo',
        confidenceThreshold: STARTER_CONFIDENCE,
        smsEnabled: false,
        emailEnabled: true,
        dashboardEnabled: true,
        cooldownMinutes: 15,
        worksiteId,
        cameraId: null,
        cameraIds: [],
        createdBy: createdBy ?? null,
      },
    });
    created.push(s.name);
  }
  return created;
}

/** Company admins of the site's company + that site's ADMINs and SUPERVISORs. */
export async function siteManagerEmails(worksiteId: string): Promise<string[]> {
  const site = await prisma.worksite.findUnique({ where: { id: worksiteId }, select: { companyId: true } });
  if (!site) return [];
  const users = await (prisma as any).user.findMany({
    where: {
      email: { not: null },
      OR: [
        { role: 'COMPANY_ADMIN', companyId: site.companyId },
        { worksiteAccess: { some: { worksiteId, role: { in: ['ADMIN', 'SUPERVISOR'] } } } },
      ],
    },
    select: { email: true },
  });
  return [...new Set(users.map((u: { email: string }) => u.email.toLowerCase()))] as string[];
}
