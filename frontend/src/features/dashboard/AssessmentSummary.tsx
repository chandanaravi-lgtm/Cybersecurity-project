import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Circle } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { dashboardService, scanService, type DashboardSummary, type Scan } from '../../services/scans';
import type { ApiError } from '../../services/api';
import { EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { OutcomeBar } from '../../components/ui/StatusBadges';
import { CATEGORY_LABELS } from '../../utils/status';
import { ScanRow } from '../scans/ScansPage';

const SEV = [
  { key: 'critical', label: 'Critical', cls: 'text-sev-critical', bar: 'bg-sev-critical' },
  { key: 'high', label: 'High', cls: 'text-sev-high', bar: 'bg-sev-high' },
  { key: 'medium', label: 'Medium', cls: 'text-sev-medium', bar: 'bg-sev-medium' },
  { key: 'low', label: 'Low', cls: 'text-sev-low', bar: 'bg-sev-low' },
] as const;

function ReviewStatusLine({ s }: { s: DashboardSummary }) {
  const { can } = useAuth();
  const r = s.findings_by_review_status ?? {};
  const open = (r.pending_review ?? 0) + (r.needs_investigation ?? 0) + (r.resolved ?? 0);
  return (
    <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
      <span><Link className="text-accent hover:underline" to="/findings?review_status=pending_review">{r.pending_review ?? 0} pending review</Link></span>
      <span>{(r.confirmed ?? 0) + (r.modified ?? 0)} confirmed</span>
      <span>{r.verified ?? 0} verified after retest</span>
      <span>{(r.false_positive ?? 0) + (r.dismissed ?? 0)} ruled out</span>
      {can('findings:review') && <span><Link className="font-medium text-accent hover:underline" to="/review">{open} in the review queue{s.assigned_to_me ? ` · ${s.assigned_to_me} assigned to you` : ''}</Link></span>}
    </p>
  );
}

/** Metrics come only from stored scan executions and findings; with no scans the panel says so. */
export function AssessmentSummary() {
  const { can } = useAuth();
  const [data, setData] = useState<{ s: DashboardSummary; recent: Scan[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, r] = await Promise.all([dashboardService.summary(), scanService.list({ page: 1, page_size: 3 })]);
      setData({ s, recent: r.items });
    } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error) return <Panel title="Assessment summary"><ErrorState message={error} onRetry={load} /></Panel>;
  if (!data) return <Panel title="Assessment summary"><Spinner /></Panel>;
  const { s, recent } = data;
  if (s.scans.total === 0) {
    return (
      <Panel title="Assessment summary">
        <EmptyState title="No assessment data yet" icon={<Circle className="h-5 w-5" />}
          action={can('scans:run') ? <Link to="/scans/new"><Button>Start an assessment</Button></Link> : undefined}>
          Metrics appear only after real scans have been executed and stored. Nothing on this page is estimated or simulated.
        </EmptyState>
      </Panel>
    );
  }
  const cats = Object.entries(s.findings_by_category).sort((a, b) => b[1] - a[1]);
  const maxCat = Math.max(1, ...cats.map(([, n]) => n));
  const maxSev = Math.max(1, ...SEV.map((x) => s.findings[x.key]));

  return (
    <Panel title="Assessment summary" description={can('scans:read_all') ? 'All assessments on the platform.' : 'Your assessments.'}
      actions={<Link to="/scans" className="text-sm text-accent hover:underline">All scans</Link>}>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[['Applications', s.applications], ['Scans', s.scans.total], ['Tests executed', s.tests.total], ['Findings', s.findings.total]].map(([l, v]) => (
          <div key={l} className="min-w-0 rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">{l}</dt><dd className="mt-1 text-2xl font-semibold">{v}</dd></div>
        ))}
      </dl>
      <div className="mt-4">
        <p className="mb-1.5 text-sm text-fg-muted">Test outcomes: {s.tests.pass} pass · {s.tests.fail} fail · {s.tests.inconclusive} inconclusive · {s.tests.error} error</p>
        <OutcomeBar pass={s.tests.pass} fail={s.tests.fail} inconclusive={s.tests.inconclusive} error={s.tests.error} total={s.tests.total} />
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        <section aria-labelledby="sev-h" className="min-w-0">
          <h3 id="sev-h" className="mb-2 text-sm font-semibold">Findings by severity</h3>
          <ul className="grid gap-2">{SEV.map((x) => (
            <li key={x.key} className="grid grid-cols-[4.5rem_minmax(0,1fr)_2rem] items-center gap-2 text-sm">
              <span className={x.cls}>{x.label}</span>
              <span className="h-2 overflow-hidden rounded-full bg-ink-700"><span className={`block h-full ${x.bar}`} style={{ width: `${(s.findings[x.key] / maxSev) * 100}%` }} /></span>
              <span className="text-right font-medium">{s.findings[x.key]}</span>
            </li>))}
          </ul>
        </section>
        <section aria-labelledby="cat-h" className="min-w-0">
          <h3 id="cat-h" className="mb-2 text-sm font-semibold">Findings by category</h3>
          {cats.length === 0 ? <p className="text-sm text-fg-muted">No findings recorded.</p> : (
            <ul className="grid gap-2">{cats.map(([k, n]) => (
              <li key={k} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_2rem] items-center gap-2 text-sm">
                <span className="truncate text-fg-muted" title={CATEGORY_LABELS[k] ?? k}>{CATEGORY_LABELS[k] ?? k}</span>
                <span className="h-2 overflow-hidden rounded-full bg-ink-700"><span className="block h-full bg-accent" style={{ width: `${(n / maxCat) * 100}%` }} /></span>
                <span className="text-right font-medium">{n}</span>
              </li>))}
            </ul>
          )}
        </section>
      </div>
      <ReviewStatusLine s={s} />
      <p className="mt-2 text-xs text-fg-subtle">Findings ruled out by a reviewer (false positive or dismissed) are not counted. Test coverage is not proof of security.</p>
      {recent.length > 0 && (
        <section className="mt-5" aria-labelledby="recent-h">
          <h3 id="recent-h" className="mb-2 text-sm font-semibold">Recent scans</h3>
          <ul className="grid gap-2">{recent.map((r) => <li key={r.id}><ScanRow s={r} showOwner={can('scans:read_all')} /></li>)}</ul>
        </section>
      )}
    </Panel>
  );
}
