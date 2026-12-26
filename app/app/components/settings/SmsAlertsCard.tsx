'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SMS_CONSENT_TEXT } from '../../lib/sms-consent';

// Settings → "SMS safety alerts". Each user opts in their OWN number (A2P 10DLC consent).
export default function SmsAlertsCard() {
  const [loading, setLoading] = useState(true);
  const [optedIn, setOptedIn] = useState(false);
  const [phone, setPhone] = useState('');
  const [agreed, setAgreed] = useState(false); // must start unchecked
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch('/api/sms/opt-in')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j) { setOptedIn(!!j.optedIn); setPhone(j.phoneNumber || ''); } })
      .finally(() => setLoading(false));
  }, []);

  async function turnOn() {
    setSaving(true); setMsg(null);
    const r = await fetch('/api/sms/opt-in', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, agreed }),
    });
    const j = await r.json().catch(() => ({}));
    setSaving(false);
    if (r.ok) { setOptedIn(true); setPhone(j.phoneNumber || phone); setAgreed(false); setMsg({ ok: true, text: 'Text alerts are on.' }); }
    else setMsg({ ok: false, text: j.error || 'Could not turn on text alerts.' });
  }

  async function turnOff() {
    setSaving(true); setMsg(null);
    const r = await fetch('/api/sms/opt-in', { method: 'DELETE' });
    setSaving(false);
    if (r.ok) { setOptedIn(false); setMsg({ ok: true, text: 'Text alerts are off. You will not get any more texts.' }); }
    else setMsg({ ok: false, text: 'Could not turn off text alerts.' });
  }

  return (
    <div className="bg-slate-800/50 border border-slate-700/50 rounded">
      <div className="px-6 py-4 border-b border-slate-700/50 flex items-center justify-between">
        <h3 className="text-sm font-medium text-white">SMS Safety Alerts</h3>
        {!loading && (
          <span className={`text-xs px-2 py-0.5 rounded border ${optedIn ? 'text-green-400 border-green-500/40 bg-green-500/10' : 'text-slate-400 border-slate-600'}`}>
            {optedIn ? 'ON' : 'OFF'}
          </span>
        )}
      </div>
      <div className="p-6 space-y-4">
        <p className="text-sm text-slate-400">
          Optional. Get a text when a camera on your site detects a missing hard hat or safety vest.
          You can use Nexxau without text alerts.
        </p>

        {loading ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : optedIn ? (
          <div className="space-y-3">
            <p className="text-sm text-white">Alerts go to <span className="font-mono">{phone}</span>.</p>
            <p className="text-xs text-slate-500">To change the number, turn alerts off and back on. You can also reply STOP to any Nexxau text.</p>
            <button onClick={turnOff} disabled={saving}
              className="px-4 py-2 rounded border border-slate-600 text-sm text-white hover:bg-slate-700 disabled:opacity-60">
              {saving ? 'Saving…' : 'Turn off text alerts'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="max-w-sm">
              <label htmlFor="sms-phone" className="block text-sm text-slate-300 mb-1">Mobile number</label>
              <input id="sms-phone" type="tel" placeholder="(305) 555-0123" value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 bg-slate-700/50 border border-slate-600 rounded text-white" />
            </div>
            <label className="flex gap-3 items-start text-sm text-slate-300 max-w-2xl">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1 h-4 w-4" />
              <span>
                {SMS_CONSENT_TEXT} See our <Link href="/terms" target="_blank" className="underline text-blue-400">Terms</Link> and{' '}
                <Link href="/privacy" target="_blank" className="underline text-blue-400">Privacy Policy</Link>.
              </span>
            </label>
            <button onClick={turnOn} disabled={saving || !agreed || !phone.trim()}
              className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-500 text-sm font-medium text-white disabled:opacity-50">
              {saving ? 'Saving…' : 'Turn on text alerts'}
            </button>
          </div>
        )}
        {msg && <p className={`text-sm ${msg.ok ? 'text-green-400' : 'text-red-400'}`}>{msg.text}</p>}
      </div>
    </div>
  );
}
