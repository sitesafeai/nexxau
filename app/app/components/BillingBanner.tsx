'use client';

/**
 * Thin bar across the top of every app page when billing needs attention.
 * Rules live in lib/billing-state.ts. Shape:
 *   paused  → red, everyone, can't dismiss: "Monitoring paused — this site is NOT being watched"
 *   overdue → admins only; yellow (dismissable for the session) for days 1–7, red after
 */
import { CONTACT } from '@/app/lib/contact-emails';
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';

const APP_PREFIXES = [
  '/dashboard',
  '/company',
  '/cameras',
  '/workflow',
  '/user-dashboard',
  '/incident-report',
  '/onboarding',
];

type State = {
  stage: 'overdue' | 'paused';
  daysOverdue?: number;
  level?: 'yellow' | 'red' | null;
  paidThrough?: string | null;
  pauseEligibleOn?: string | null;
  isAdmin?: boolean;
  companyName?: string;
};

const fmt = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';

export default function BillingBanner() {
  const pathname = usePathname() || '';
  const { status } = useSession();
  const [state, setState] = useState<State | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [siteName, setSiteName] = useState<string>('');

  // Selected worksite comes from DashboardContext via sessionStorage + an event
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('nexxau_selected_site');
      if (raw) setSiteName(JSON.parse(raw)?.name || '');
    } catch {}
    const on = (e: Event) => setSiteName((e as CustomEvent<{ name?: string } | null>).detail?.name || '');
    window.addEventListener('nexxau:site-selected', on as EventListener);
    return () => window.removeEventListener('nexxau:site-selected', on as EventListener);
  }, []);

  const onAppPage = APP_PREFIXES.some((p) => pathname.startsWith(p));

  useEffect(() => {
    if (status !== 'authenticated' || !onAppPage) return;
    let alive = true;
    const load = () =>
      fetch('/api/company/billing-status', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          if (!alive) return;
          const d = j?.data;
          setState(d && (d.stage === 'overdue' || d.stage === 'paused') ? d : null);
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 5 * 60 * 1000);
    try {
      setDismissed(sessionStorage.getItem('billing_banner_dismissed') === '1');
    } catch {}
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [status, onAppPage]);

  if (!onAppPage || !state) return null;

  const paused = state.stage === 'paused';
  const red = paused || state.level === 'red';
  if (!red && dismissed) return null;

  let text: string;
  if (paused) {
    text = state.isAdmin
      ? 'Monitoring is paused for unpaid billing. Your sites are NOT being watched and no alerts are being sent.'
      : 'Monitoring is paused. Your sites are NOT being watched and no alerts are being sent. Contact your company admin.';
  } else {
    const d = state.daysOverdue ?? 0;
    text = `Payment overdue by ${d} day${d === 1 ? '' : 's'}${state.paidThrough ? ` (paid through ${fmt(state.paidThrough)})` : ''}. Monitoring is still running.`;
    if (state.pauseEligibleOn) {
      text += new Date(state.pauseEligibleOn) <= new Date()
        ? ' Monitoring can be paused at any time.'
        : ` Monitoring may be paused on ${fmt(state.pauseEligibleOn)}.`;
    }
  }

  return (
    <div
      role="alert"
      className={`sticky top-0 z-[60] w-full border-b px-4 py-2 text-sm ${
        red
          ? 'bg-red-600 border-red-700 text-white'
          : 'bg-amber-400 border-amber-500 text-slate-900'
      }`}
    >
      <div className="mx-auto flex max-w-7xl items-center gap-3">
        <span className="font-semibold uppercase tracking-wide text-xs shrink-0">
          {paused ? 'Not monitoring' : 'Billing'}
        </span>
        <span className="flex-1">{text}</span>
        {(state.isAdmin || paused) && (
          <a
            href={`mailto:${CONTACT.billing}?subject=${encodeURIComponent(
              ['Nexxau billing', state.companyName, siteName].filter(Boolean).join(' — ')
            )}`}
            className={`shrink-0 rounded px-2.5 py-1 text-xs font-semibold ${
              red ? 'bg-white/15 hover:bg-white/25' : 'bg-slate-900/10 hover:bg-slate-900/20'
            }`}
          >
            Contact billing
          </a>
        )}
        {!red && (
          <button
            onClick={() => {
              setDismissed(true);
              try {
                sessionStorage.setItem('billing_banner_dismissed', '1');
              } catch {}
            }}
            className="shrink-0 text-slate-900/70 hover:text-slate-900"
            aria-label="Dismiss"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  );
}
