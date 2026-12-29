import type { Metadata } from 'next';
import Link from 'next/link';
import MarketingNavbar from '../components/MarketingNavbar';

export const metadata: Metadata = {
  title: 'See Nexxau in Action | Demo',
  description:
    'A 50-second look at Nexxau: AI on your existing site cameras spots missing hard hats and safety vests and emails your safety team a photo.',
  keywords: ['safety monitoring demo', 'PPE detection demo', 'construction safety demo', 'hard hat detection'],
  openGraph: {
    title: 'See Nexxau in Action | Demo',
    description:
      'A 50-second look at Nexxau: AI on your existing site cameras spots missing hard hats and safety vests and emails your safety team a photo.',
    url: 'https://www.nexxau.com/demo',
    images: ['/demo/poster.jpg'],
  },
  alternates: {
    canonical: 'https://www.nexxau.com/demo',
  },
};

// Everything shown here is the real product on sample footage (public PPE training
// images), never a real customer's site. Keep the disclaimer next to anything that
// shows people. Assets live in /public/demo and are cut from the demo video.
const STEPS = [
  {
    n: '01',
    title: 'Watch',
    image: '/demo/detection.jpg',
    alt: 'Nexxau camera view flagging three workers at an entry gate without hard hats',
    heading: 'Every camera, checked around the clock',
    body: 'Nexxau runs on the cameras you already have. It checks each feed every few seconds for hard hats and high-visibility vests, and only flags a violation once it has been seen for a few seconds, not on a single blurry frame.',
  },
  {
    n: '02',
    title: 'Alert',
    image: '/demo/alert.jpg',
    alt: 'Nexxau alert email on a phone showing the site, camera, time and a snapshot of the violation',
    heading: 'A photo in your safety team’s inbox',
    body: 'When someone is missing PPE, the site’s managers get an email with the site, the camera, the time and a snapshot with the violation boxed. One tap opens the dashboard.',
  },
  {
    n: '03',
    title: 'Record',
    image: '/demo/log.jpg',
    alt: 'Nexxau dashboard with live detections and a log of active violations',
    heading: 'Every violation logged',
    body: 'Detections and violations are saved per site and camera, so you have a record to review with your crews and to show owners and insurers.',
  },
];

const TODAY = ['Hard hat detection', 'High-visibility vest detection', 'Email alerts with snapshot', 'Dashboard, violation log and reports', 'Camera offline / back online emails'];
const NEXT = ['Restricted-area zones', 'Text-message (SMS) alerts'];

export default function DemoPage() {
  return (
    <div className="min-h-screen bg-[#0a1628]">
      <MarketingNavbar variant="dark" />

      <main className="pt-20">
        {/* Hero */}
        <section className="pt-20 pb-12">
          <div className="container mx-auto px-6 max-w-3xl text-center">
            <h1 className="text-4xl md:text-5xl font-bold text-white mb-6">See Nexxau in action</h1>
            <p className="text-xl text-[#8b9bb1]">
              50 seconds: how Nexxau turns the cameras already on your site into a safety team that never looks away.
            </p>
          </div>
        </section>

        {/* Video */}
        <section className="pb-20">
          <div className="container mx-auto px-6 max-w-5xl">
            <div className="rounded-2xl overflow-hidden border border-white/10 bg-black shadow-2xl">
              <video
                className="w-full h-auto block"
                controls
                playsInline
                preload="metadata"
                poster="/demo/poster.jpg"
              >
                <source src="/demo/nexxau-demo.mp4" type="video/mp4" />
                Your browser can’t play this video. <a href="/demo/nexxau-demo.mp4">Download it here.</a>
              </video>
            </div>
            <p className="text-xs text-[#8b9bb1] text-center mt-3">
              Sample footage from public PPE training data, not a real Nexxau customer site.
            </p>
          </div>
        </section>

        {/* How it works */}
        <section className="py-20 bg-[#0d1f35]">
          <div className="container mx-auto px-6 max-w-6xl">
            <div className="text-center mb-14">
              <h2 className="text-3xl font-bold text-white mb-4">How it works</h2>
              <p className="text-lg text-[#8b9bb1]">No new cameras. No changes to your network. A small device on site does the rest.</p>
            </div>
            <div className="space-y-16">
              {STEPS.map((s, i) => (
                <div
                  key={s.n}
                  className={`grid grid-cols-1 lg:grid-cols-2 gap-10 items-center ${i % 2 === 1 ? 'lg:[&>*:first-child]:order-2' : ''}`}
                >
                  <div className="rounded-xl overflow-hidden border border-white/10 bg-black">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.image} alt={s.alt} className="w-full h-auto block" loading="lazy" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold tracking-widest text-[#6b93ff] mb-3">
                      {s.n} · {s.title.toUpperCase()}
                    </p>
                    <h3 className="text-2xl md:text-3xl font-bold text-white mb-4">{s.heading}</h3>
                    <p className="text-lg text-[#8b9bb1] leading-relaxed">{s.body}</p>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-xs text-[#8b9bb1] text-center mt-12">
              Screens from the Nexxau product, shown on sample footage from public PPE training data.
            </p>
          </div>
        </section>

        {/* What it does today */}
        <section className="py-20">
          <div className="container mx-auto px-6 max-w-4xl">
            <h2 className="text-3xl font-bold text-white mb-10 text-center">What you get today</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="rounded-xl border border-white/10 bg-[#1e3a5f]/40 p-6">
                <p className="text-sm font-semibold tracking-widest text-green-400 mb-4">LIVE NOW</p>
                <ul className="space-y-3">
                  {TODAY.map((t) => (
                    <li key={t} className="flex gap-3 text-white">
                      <span className="text-green-400" aria-hidden="true">✓</span>
                      {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#1e3a5f]/20 p-6">
                <p className="text-sm font-semibold tracking-widest text-[#8b9bb1] mb-4">ON THE ROADMAP</p>
                <ul className="space-y-3">
                  {NEXT.map((t) => (
                    <li key={t} className="flex gap-3 text-[#8b9bb1]">
                      <span aria-hidden="true">○</span>
                      {t}
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-[#8b9bb1] mt-6">
                  Nexxau detects PPE only. It does not use facial recognition or identify individuals.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="py-20 bg-[#0d1f35]">
          <div className="container mx-auto px-6 max-w-2xl text-center">
            <h2 className="text-3xl font-bold text-white mb-4">Try it on your own site, free for 30 days</h2>
            <p className="text-lg text-[#8b9bb1] mb-8">
              We set it up on one site with the cameras you already have. You see every alert and decide if it’s worth keeping.
            </p>
            <Link
              href="/contact/sales"
              className="inline-block px-6 py-3 bg-white text-[#0a1628] hover:bg-white/90 rounded-lg transition-colors font-semibold text-sm"
            >
              Start a free pilot
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
