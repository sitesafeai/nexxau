/**
 * What billing means for a company RIGHT NOW. One place, used by the top banner,
 * the super-admin view and /api/yolo/ingest.
 *
 * Policy (agreed Dec 2026 — billing never silently changes detection):
 *   pilot     : pilot running → no banner, ever
 *   ok        : paid through a future date
 *   unknown   : no billing record and no pilot → no banner (we don't nag on missing data)
 *   overdue   : paidThrough in the past. Detection keeps running.
 *                 days 1–7   → yellow bar, admins only
 *                 days 8–21  → red bar, admins only
 *                 days 22+   → red bar + "monitoring may be paused on <date>", admins only
 *   paused    : super admin pressed "Pause monitoring". Detection logs, but NO alerts or
 *               emails. EVERY user sees a red "NOT MONITORING" bar — nobody may believe
 *               a site is watched when it isn't.
 */
export type BillingStage = 'pilot' | 'ok' | 'unknown' | 'overdue' | 'paused';

export type BillingState = {
  stage: BillingStage;
  daysOverdue: number;
  /** 'yellow' | 'red' | null — the bar colour for admins */
  level: 'yellow' | 'red' | null;
  paidThrough: string | null;
  pilotEndsAt: string | null;
  /** Earliest date we'd pause, shown from day 22 */
  pauseEligibleOn: string | null;
  pausedAt: string | null;
};

const DAY = 24 * 60 * 60 * 1000;
export const PAUSE_AFTER_DAYS = 30;

export function computeBillingState(
  company: {
    pilotEndsAt?: Date | string | null;
    monitoringPausedAt?: Date | string | null;
  },
  latestPaidThrough: Date | string | null | undefined,
  now = new Date()
): BillingState {
  const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
  const base = {
    paidThrough: iso(latestPaidThrough),
    pilotEndsAt: iso(company.pilotEndsAt),
    pausedAt: iso(company.monitoringPausedAt),
    pauseEligibleOn: null as string | null,
  };

  if (company.monitoringPausedAt) {
    return { ...base, stage: 'paused', daysOverdue: daysPast(latestPaidThrough, now), level: 'red' };
  }
  if (company.pilotEndsAt && new Date(company.pilotEndsAt) > now) {
    return { ...base, stage: 'pilot', daysOverdue: 0, level: null };
  }
  if (!latestPaidThrough) {
    return { ...base, stage: 'unknown', daysOverdue: 0, level: null };
  }
  const days = daysPast(latestPaidThrough, now);
  if (days <= 0) return { ...base, stage: 'ok', daysOverdue: 0, level: null };

  return {
    ...base,
    stage: 'overdue',
    daysOverdue: days,
    level: days <= 7 ? 'yellow' : 'red',
    pauseEligibleOn:
      days >= 22 ? new Date(new Date(latestPaidThrough).getTime() + PAUSE_AFTER_DAYS * DAY).toISOString() : null,
  };
}

function daysPast(d: Date | string | null | undefined, now: Date): number {
  if (!d) return 0;
  return Math.max(0, Math.ceil((now.getTime() - new Date(d).getTime()) / DAY));
}
