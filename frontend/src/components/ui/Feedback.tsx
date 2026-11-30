import type { ReactNode } from 'react';
import { AlertTriangle, Inbox, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './Button';

export function Panel({ title, description, actions, children, className = '' }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel min-w-0 ${className}`}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:flex-nowrap sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-fg">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-fg-subtle">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function Badge({ children, tone = 'neutral', className = '' }: { children: ReactNode; tone?: 'neutral' | 'accent' | 'ai' | 'pass' | 'fail' | 'warn' | 'error'; className?: string }) {
  const tones = {
    neutral: 'border-line bg-ink-750 text-fg-muted',
    accent: 'border-accent/30 bg-accent-soft text-accent',
    ai: 'border-ai/30 bg-ai-soft text-ai',
    pass: 'border-out-pass/30 bg-out-pass/10 text-out-pass',
    fail: 'border-out-fail/30 bg-out-fail/10 text-out-fail',
    warn: 'border-out-inconclusive/30 bg-out-inconclusive/10 text-out-inconclusive',
    error: 'border-out-error/30 bg-out-error/10 text-out-error',
  } as const;
  return <span className={`inline-flex max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-left text-xs font-medium [overflow-wrap:anywhere] ${tones[tone]} ${className}`}>{children}</span>;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-fg-muted">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {label}...
    </div>
  );
}

export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <div className="mb-3 rounded-full border border-line bg-ink-750 p-3 text-fg-subtle">{icon ?? <Inbox className="h-5 w-5" aria-hidden />}</div>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      {children && <p className="mt-1 max-w-md text-sm text-fg-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ title = 'Something went wrong', message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-10 text-center">
      <div className="mb-3 rounded-full border border-out-fail/30 bg-out-fail/10 p-3 text-out-fail">
        <AlertTriangle className="h-5 w-5" aria-hidden />
      </div>
      <h3 className="text-sm font-semibold text-fg">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-fg-muted">{message}</p>
      {onRetry && <Button variant="secondary" size="sm" className="mt-4" icon={<RefreshCw className="h-4 w-4" />} onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: 'info' | 'warn' | 'error' | 'success'; title?: string; children: ReactNode }) {
  const tones = {
    info: 'border-accent/30 bg-accent-soft',
    warn: 'border-out-inconclusive/30 bg-out-inconclusive/10',
    error: 'border-out-fail/30 bg-out-fail/10',
    success: 'border-out-pass/30 bg-out-pass/10',
  };
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-lg border px-3.5 py-3 text-sm text-fg ${tones[tone]}`}>
      {title && <p className="font-semibold">{title}</p>}
      <div className={title ? 'mt-0.5 text-fg-muted' : ''}>{children}</div>
    </div>
  );
}
