'use client';

import Link from 'next/link';
import Logo from '../../components/Logo';

export default function PrivacyPage() {
  return (
    <div className="flex flex-col gap-6 max-w-xl mx-auto">
      <div className="relative flex flex-col items-center gap-2 text-center">
        {/* Only ever reached from Settings — a plain Link back there reads
            as "close this" without depending on browser history (a
            bookmarked/direct visit has none to go back to). */}
        <Link
          href="/settings"
          aria-label="Close"
          className="absolute -top-1 right-0 text-amber-100/70 hover:text-amber-50 text-2xl leading-none w-8 h-8 flex items-center justify-center"
        >
          ×
        </Link>
        <Logo variant="icon" size={56} className="ring-2 ring-white/20" />
        <h1 className="text-2xl font-bold text-amber-50" style={{ textShadow: '0 1px 3px rgba(0,0,0,0.4)' }}>
          Privacy Policy
        </h1>
        <p className="text-amber-100/70 text-sm">Last updated: 18 November 2026</p>
      </div>

      <div className="bg-amber-50/75 backdrop-blur-sm rounded-2xl border border-amber-100/50 shadow-sm p-6 flex flex-col gap-5 text-stone-700 text-sm leading-relaxed">
        <p>
          Spello is a small, independently-run German vocabulary trainer. This page explains
          what data it collects, why, and who it's shared with — in plain language, covering
          exactly what the app actually does.
        </p>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">What we collect</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li><strong>Your email address</strong>, used only to send you a one-time sign-in link and identify your account. We never see or store a password.</li>
            <li><strong>Your learning progress</strong> — which words you've studied, your review schedule, streak, and settings (pace, level, language) — so it can sync across your devices.</li>
            <li><strong>Text you submit for the AI translation exercise</strong> — your attempted German translation of a practice sentence, sent to our AI provider to be corrected.</li>
            <li>
              <strong>Basic usage activity</strong>, recorded once a day per device (whether or
              not you sign in) so we can see roughly how many people actually use Spello: a
              random identifier for your browser (not tied to your name or email unless you're
              signed in), your IP address, browser/device type, and which level you're studying.
              If you're not signed in, we also keep a running daily count of how many words
              you've studied and mastered that day, tied to that same random device identifier —
              a total for the day, never which specific words. We don't use any of this to
              individually track what any one person does in the app — no per-word/per-action
              event log, no cross-site tracking, no ad or analytics network involved.
            </li>
            <li>Anything you submit through the bug-report button — your message, the page you were on, and your browser/device type, so we can actually fix what you reported.</li>
          </ul>
          <p>
            We don't run ads, don't use third-party analytics or advertising trackers, and don't
            sell or share your data with advertisers.
          </p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">Where it's stored</h2>
          <p>
            Your account and progress, the usage activity described above, and any bug report
            you send are all stored with Supabase (hosted in the EU). A local copy of your
            progress also lives in your browser's storage so the app keeps working offline; it
            syncs back up whenever you're signed in and online.
          </p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">Third parties</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li><strong>Supabase</strong> — authentication and database hosting.</li>
            <li><strong>OpenAI</strong> — generates practice sentences and corrects your translation attempts. Only the specific sentence/translation being processed is sent, not your email or account history. If you tap &ldquo;Say it instead&rdquo;, that short recording is sent to OpenAI to turn it into text; Spello doesn&apos;t store the audio, and the microphone is only used while you&apos;re recording. A photo you choose on the Photo page is shrunk on your device and sent to OpenAI once to name what&apos;s in it; Spello doesn&apos;t store it on its servers (your photo gallery stays on your device).</li>
          </ul>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">Your choices</h2>
          <ul className="list-disc pl-5 flex flex-col gap-1">
            <li>Erase your learning progress for a single level, or reset your entire account back to brand-new (keeping the same sign-in), anytime from Profile → Reset.</li>
            <li>Delete your account and everything saved with it yourself, any time: Profile → Account → &ldquo;Delete my account&rdquo;. You can also email us (below).</li>
            <li>Sign out anytime from Profile; your local device copy stays until you clear it or a level's progress is erased.</li>
          </ul>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">Children</h2>
          <p>
            Spello isn't directed at children under 16. If you believe a child has created an
            account without appropriate consent, contact us and we'll remove it.
          </p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">Changes</h2>
          <p>
            If how we handle data changes meaningfully (e.g. when paid plans launch), we'll
            update this page and the "last updated" date above.
          </p>
        </section>

        <section className="flex flex-col gap-1.5">
          <h2 className="font-semibold text-stone-800">Contact</h2>
          <p>
            Questions, deletion requests, anything else — reach us at{' '}
            <span className="font-semibold">evecui250@gmail.com</span>.
          </p>
        </section>

        <p className="text-stone-400 text-xs pt-2 border-t border-amber-100/60">
          This policy describes Spello's practices in plain terms but isn't a substitute for
          formal legal advice — worth a proper review before any wider public launch or paid
          plans.
        </p>
      </div>

      <Link href="/terms" className="text-center text-amber-200 hover:text-amber-100 underline text-sm">
        Read the Terms of Service →
      </Link>
    </div>
  );
}
