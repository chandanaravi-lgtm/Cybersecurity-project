import type { ReactNode } from 'react';
import { ShieldCheck } from 'lucide-react';

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden border-r border-line bg-ink-850 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-accent/30 bg-accent-soft text-accent"><ShieldCheck className="h-5 w-5" aria-hidden /></span>
          <div>
            <p className="font-semibold">PromptShield AI</p>
            <p className="text-xs text-fg-subtle">AI Security Operations &amp; Assessment Workspace</p>
          </div>
        </div>
        <div className="max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">Test LLM, RAG and agent applications before they reach production.</h2>
          <ul className="mt-6 space-y-3 text-sm text-fg-muted">
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />Evidence-backed results from real test execution, never simulated dashboards.</li>
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ai" />Human review of every automated risk classification.</li>
            <li className="flex gap-2"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-out-pass" />Testing is limited to controlled sample applications with simulated data.</li>
          </ul>
        </div>
        <p className="text-xs text-fg-subtle">Authorised, defensive security testing only. Test data is synthetic.</p>
      </aside>
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-2.5 lg:hidden">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-accent/30 bg-accent-soft text-accent"><ShieldCheck className="h-5 w-5" aria-hidden /></span>
            <span className="font-semibold">PromptShield AI</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-fg-muted">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}
