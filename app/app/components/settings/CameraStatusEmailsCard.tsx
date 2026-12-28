'use client';

import { useEffect, useState } from 'react';

// Settings → "Camera Status Emails": email me when a camera on my site goes offline / comes back.
export default function CameraStatusEmailsCard() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/user/camera-status-emails')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => setEnabled(j ? !!j.enabled : true));
  }, []);

  async function toggle() {
    if (enabled === null) return;
    const next = !enabled;
    setSaving(true);
    const r = await fetch('/api/user/camera-status-emails', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }),
    });
    setSaving(false);
    if (r.ok) setEnabled(next);
  }

  return (
    <div className="bg-slate-800/50 border border-slate-700/50 rounded">
      <div className="px-6 py-4 border-b border-slate-700/50">
        <h3 className="text-sm font-medium text-white">Camera Status Emails</h3>
      </div>
      <div className="p-6 flex items-start justify-between gap-6">
        <div>
          <p className="text-sm text-white">Email me when a camera on my sites goes offline, and when it comes back.</p>
          <p className="text-xs text-slate-500 mt-1">
            Sent to site admins, supervisors and company admins. While a camera is offline, Nexxau can&apos;t watch that area.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!!enabled}
          aria-label="Camera status emails"
          onClick={toggle}
          disabled={enabled === null || saving}
          className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${enabled ? 'bg-blue-600' : 'bg-slate-600'}`}
        >
          <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform mt-0.5 ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </button>
      </div>
    </div>
  );
}
