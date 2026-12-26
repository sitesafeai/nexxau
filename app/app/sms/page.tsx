'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { SMS_CONSENT_TEXT } from '../lib/sms-consent';

// Public page (not behind login) so carriers can verify the A2P 10DLC opt-in flow.
export default function SmsAlertsPage() {
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [agreed, setAgreed] = useState(false); // MUST start unchecked
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState('sending');
    setError('');
    const res = await fetch('/api/sms/opt-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, company, phone, agreed }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) setState('done');
    else { setState('error'); setError(j.error || 'Something went wrong.'); }
  }

  return (
    <div className="min-h-screen bg-gray-900 text-gray-300">
      <header className="border-b border-white/10">
        <div className="container mx-auto px-6 py-4">
          <Link href="/" className="text-xl tracking-tight text-white font-bold">NEXXAU</Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-16">
        <h1 className="text-4xl font-bold text-white">Nexxau SMS Safety Alerts</h1>
        <p className="mt-4">
          Nexxau monitors construction and warehouse site cameras for missing PPE (hard hats and safety vests).
          Safety managers, supervisors and site staff at Nexxau customer companies can sign up here to get a text
          message when a safety violation is detected on a site they are responsible for.
        </p>

        <div className="mt-8 bg-gray-800 rounded-2xl p-6 border border-gray-700">
          <h2 className="text-xl font-semibold text-white mb-1">Sign up for text alerts</h2>
          <p className="text-sm text-gray-400 mb-5">Optional. You can use Nexxau without signing up for texts.</p>

          {state === 'done' ? (
            <p className="text-green-400">
              You&apos;re signed up. Reply STOP to any Nexxau text at any time to opt out, or HELP for help.
            </p>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <label className="block text-sm text-white mb-1" htmlFor="name">Full name</label>
                <input id="name" required value={name} onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg bg-gray-900 border border-gray-600 px-3 py-2 text-white" />
              </div>
              <div>
                <label className="block text-sm text-white mb-1" htmlFor="company">Company</label>
                <input id="company" value={company} onChange={(e) => setCompany(e.target.value)}
                  className="w-full rounded-lg bg-gray-900 border border-gray-600 px-3 py-2 text-white" />
              </div>
              <div>
                <label className="block text-sm text-white mb-1" htmlFor="phone">Mobile number</label>
                <input id="phone" type="tel" required placeholder="(305) 555-0123" value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg bg-gray-900 border border-gray-600 px-3 py-2 text-white" />
              </div>
              <label className="flex gap-3 items-start text-sm">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)}
                  className="mt-1 h-4 w-4" />
                <span>
                  {SMS_CONSENT_TEXT} See our <Link href="/terms" className="underline text-blue-400">Terms</Link> and{' '}
                  <Link href="/privacy" className="underline text-blue-400">Privacy Policy</Link>.
                </span>
              </label>
              {state === 'error' && <p className="text-red-400 text-sm">{error}</p>}
              <button type="submit" disabled={state === 'sending'}
                className="rounded-lg bg-blue-600 hover:bg-blue-500 px-5 py-2 font-semibold text-white disabled:opacity-60">
                {state === 'sending' ? 'Signing up…' : 'Sign up for alerts'}
              </button>
            </form>
          )}
        </div>

        <h2 className="text-2xl font-bold text-white mt-12 mb-3">Program details</h2>
        <ul className="space-y-2">
          <li>• <strong className="text-white">Program:</strong> Nexxau SMS Safety Alerts.</li>
          <li>• <strong className="text-white">What you get:</strong> automated alerts when a camera detects a PPE violation on your site, for example:
            <em> &quot;Nexxau: No hard hat detected at Downtown Tower, Entry Gate, 9:42 AM. View: nexxau.com/alerts. Reply STOP to opt out.&quot;</em></li>
          <li>• <strong className="text-white">Frequency:</strong> varies with site activity.</li>
          <li>• <strong className="text-white">Cost:</strong> Nexxau does not charge for texts. Message and data rates may apply.</li>
          <li>• <strong className="text-white">Opt out:</strong> reply STOP to any message. You will get one confirmation and no further texts.</li>
          <li>• <strong className="text-white">Help:</strong> reply HELP, or email support@nexxau.com.</li>
          <li>• <strong className="text-white">No marketing:</strong> we only send safety alerts. We never sell or share your number or SMS consent with third parties for marketing.</li>
          <li>• Carriers are not liable for delayed or undelivered messages.</li>
        </ul>
        <p className="mt-8 text-sm text-gray-400">
          <Link href="/terms" className="underline">Terms of Service</Link> · <Link href="/privacy" className="underline">Privacy Policy</Link>
        </p>
      </main>
    </div>
  );
}
