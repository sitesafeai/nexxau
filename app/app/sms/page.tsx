import Link from 'next/link';
import { SMS_CONSENT_TEXT } from '../lib/sms-consent';
import NexxauLogo, { NexxauTile, NexxauWordmark } from '@/app/components/brand/NexxauLogo';

// Public, unlinked page for carrier (A2P 10DLC) reviewers. The real opt-in lives behind login in
// Dashboard → Settings → SMS Safety Alerts; this page shows exactly what users see there.
export const metadata = { title: 'Nexxau SMS Safety Alerts', robots: { index: false } };

export default function SmsProgramPage() {
  return (
    <div className="min-h-screen bg-gray-900 text-gray-300">
      <header className="border-b border-white/10">
        <div className="container mx-auto px-6 py-4">
          <Link href="/" className="inline-flex items-center"><NexxauLogo size={28} /></Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-16">
        <h1 className="text-4xl font-bold text-white">Nexxau SMS Safety Alerts</h1>
        <p className="mt-4">
          Nexxau monitors construction and warehouse site cameras for missing PPE (hard hats and safety vests).
          Employees of Nexxau customer companies (safety managers, supervisors and site staff) can choose to get a text
          message when a violation is detected on a site they are responsible for.
        </p>

        <h2 className="text-2xl font-bold text-white mt-10 mb-3">How users opt in</h2>
        <ol className="list-decimal pl-5 space-y-1">
          <li>The user logs in to their own Nexxau account at nexxau.com.</li>
          <li>They open <strong className="text-white">Settings → SMS Safety Alerts</strong>.</li>
          <li>They type their own mobile number and tick the consent checkbox, which is <strong className="text-white">unchecked by default</strong>.</li>
          <li>They click <strong className="text-white">Turn on text alerts</strong>. We store the number, the consent wording, the date, time and IP address.</li>
        </ol>
        <p className="mt-3">
          Only the account holder can opt in their own number; administrators cannot opt in other people.
          Text alerts are optional and are not required to use Nexxau or to buy any Nexxau service.
        </p>

        <p className="mt-8 mb-2 text-sm text-gray-400">This is the exact opt-in screen inside Nexxau Settings:</p>
        <div className="bg-slate-800/50 border border-slate-700/50 rounded" aria-label="Screenshot of the in-app opt-in form">
          <div className="px-6 py-4 border-b border-slate-700/50 flex items-center justify-between">
            <h3 className="text-sm font-medium text-white">SMS Safety Alerts</h3>
            <span className="text-xs px-2 py-0.5 rounded border text-slate-400 border-slate-600">OFF</span>
          </div>
          <div className="p-6 space-y-4">
            <p className="text-sm text-slate-400">
              Optional. Get a text when a camera on your site detects a missing hard hat or safety vest.
              You can use Nexxau without text alerts.
            </p>
            <div className="max-w-sm">
              <div className="block text-sm text-slate-300 mb-1">Mobile number</div>
              <div className="w-full px-3 py-2 bg-slate-700/50 border border-slate-600 rounded text-slate-500">(305) 555-0123</div>
            </div>
            <div className="flex gap-3 items-start text-sm text-slate-300">
              <span className="mt-1 h-4 w-4 shrink-0 rounded-sm border border-slate-400 bg-white" aria-label="unchecked checkbox" />
              <span>{SMS_CONSENT_TEXT} See our <Link href="/terms" className="underline text-blue-400">Terms</Link> and{' '}
                <Link href="/privacy" className="underline text-blue-400">Privacy Policy</Link>.</span>
            </div>
            <div className="inline-block px-4 py-2 rounded bg-blue-600/50 text-sm font-medium text-white">Turn on text alerts</div>
          </div>
        </div>

        <h2 className="text-2xl font-bold text-white mt-12 mb-3">Program details</h2>
        <ul className="space-y-2">
          <li>• <strong className="text-white">Program:</strong> Nexxau SMS Safety Alerts.</li>
          <li>• <strong className="text-white">Example message:</strong>
            <em> &quot;Nexxau: No hard hat detected at Downtown Tower, Entry Gate, 9:42 AM. View: nexxau.com/alerts. Reply STOP to opt out.&quot;</em></li>
          <li>• <strong className="text-white">Frequency:</strong> varies with site activity.</li>
          <li>• <strong className="text-white">Cost:</strong> Nexxau does not charge for texts. Message and data rates may apply.</li>
          <li>• <strong className="text-white">Opt out:</strong> reply STOP to any message, or turn alerts off in Settings.</li>
          <li>• <strong className="text-white">Help:</strong> reply HELP, or email support@nexxau.com.</li>
          <li>• <strong className="text-white">No marketing:</strong> safety alerts only. We never sell or share your number or SMS consent with third parties for marketing.</li>
          <li>• Carriers are not liable for delayed or undelivered messages.</li>
        </ul>
        <p className="mt-8 text-sm text-gray-400">
          <Link href="/terms" className="underline">Terms of Service</Link> · <Link href="/privacy" className="underline">Privacy Policy</Link>
        </p>
      </main>
    </div>
  );
}
