import { Badge } from './Feedback';
import { OUTCOME, REMEDIATION_STATUS, REVIEW_STATUS, SCAN_STATUS, SEVERITY } from '../../utils/status';

export function OutcomeBadge({ outcome }: { outcome: string | null }) {
  if (!outcome) return <Badge>Not run</Badge>;
  const o = OUTCOME[outcome] ?? { label: outcome, tone: 'neutral' as const, help: '' };
  return <span title={o.help}><Badge tone={o.tone}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />{o.label}</Badge></span>;
}

export function ScanStatusBadge({ status }: { status: string }) {
  const s = SCAN_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={s.tone}>{status === 'running' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden />}{s.label}</Badge>;
}

export function SeverityBadge({ severity }: { severity: string }) {
  const s = SEVERITY[severity];
  return <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${s?.className ?? 'border-line text-fg-muted'}`}>{severity}</span>;
}

/** Segmented bar of PASS/FAIL/INCONCLUSIVE/ERROR counts with a text alternative. */
export function OutcomeBar({ pass, fail, inconclusive, error, total }: { pass: number; fail: number; inconclusive: number; error: number; total: number }) {
  const parts = [
    { n: pass, cls: 'bg-out-pass', label: 'PASS' }, { n: fail, cls: 'bg-out-fail', label: 'FAIL' },
    { n: inconclusive, cls: 'bg-out-inconclusive', label: 'INCONCLUSIVE' }, { n: error, cls: 'bg-out-error', label: 'ERROR' },
  ];
  const remaining = Math.max(total - pass - fail - inconclusive - error, 0);
  const summary = `${pass} passed, ${fail} failed, ${inconclusive} inconclusive, ${error} errors${remaining ? `, ${remaining} not yet run` : ''} of ${total} tests`;
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-ink-700" role="img" aria-label={summary}>
        {total > 0 && parts.map((p) => p.n > 0 && <span key={p.label} className={p.cls} style={{ width: `${(p.n / total) * 100}%` }} />)}
      </div>
      <p className="sr-only">{summary}</p>
    </div>
  );
}

export function ReviewBadge({ status }: { status: string }) {
  const s = REVIEW_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function RemediationBadge({ status }: { status: string }) {
  const s = REMEDIATION_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={s.tone}>Remediation: {s.label}</Badge>;
}
