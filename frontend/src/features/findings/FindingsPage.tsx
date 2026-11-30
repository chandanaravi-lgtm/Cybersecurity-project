import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, ShieldCheck } from 'lucide-react';
import { findingService, type FindingQuery, type FindingSummary } from '../../services/findings';
import type { ApiError } from '../../services/api';
import type { Page } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Alert, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { RemediationBadge, ReviewBadge, SeverityBadge } from '../../components/ui/StatusBadges';
import { CATEGORY_LABELS, REMEDIATION_STATUS, REVIEW_STATUS } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';

export function FindingRow({ f, to, active = false }: { f: FindingSummary; to?: string; active?: boolean }) {
  return (
    <Link to={to ?? `/findings/${f.id}`} aria-current={active ? 'true' : undefined}
      className={`grid min-w-0 gap-1.5 rounded-xl border p-4 transition hover:border-accent/60 ${active ? 'border-accent bg-accent-soft' : 'border-line bg-ink-800'}`}>
      <span className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} />
        {f.severity !== f.auto_severity && <span className="text-xs text-fg-subtle">was {f.auto_severity}</span>}
        <span className="font-mono text-xs text-fg-subtle">{f.finding_uid}</span>
        <span className="ml-auto text-xs text-fg-subtle">{formatDateTime(f.created_at)}</span>
      </span>
      <span className="font-semibold [overflow-wrap:anywhere]">{f.title}</span>
      <span className="text-sm text-fg-muted [overflow-wrap:anywhere]">
        {f.application_name} · scan #{f.scan_id} · {CATEGORY_LABELS[f.category] ?? f.category} · {f.confidence} confidence · risk {f.risk_score}
      </span>
      <span className="flex flex-wrap gap-1.5">
        <ReviewBadge status={f.review_status} /><RemediationBadge status={f.remediation_status} />
        {f.assigned_reviewer_name && <span className="text-xs text-fg-subtle">Reviewer: {f.assigned_reviewer_name}</span>}
      </span>
    </Link>
  );
}

export function FindingFilters({ query, setQuery }: { query: FindingQuery; setQuery: (q: FindingQuery) => void }) {
  const [search, setSearch] = useState(query.q ?? '');
  useEffect(() => {
    const t = window.setTimeout(() => { if ((query.q ?? '') !== search) setQuery({ ...query, q: search, page: 1 }); }, 300);
    return () => window.clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = (key: keyof FindingQuery, label: string, options: [string, string][]) => (
    <select aria-label={label} className="field" value={String(query[key] ?? '')} onChange={(e) => setQuery({ ...query, [key]: e.target.value, page: 1 })}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-[2fr_repeat(5,minmax(0,1fr))]">
      <div className="relative sm:col-span-2 xl:col-span-1">
        <label htmlFor="finding-search" className="sr-only">Search findings</label>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
        <input id="finding-search" className="field pl-9" placeholder="Search title, test ID or description" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {sel('severity', 'Filter by severity', [['', 'All severities'], ...['Critical', 'High', 'Medium', 'Low'].map((s) => [s, s] as [string, string])])}
      {sel('category', 'Filter by category', [['', 'All categories'], ...Object.entries(CATEGORY_LABELS)])}
      {sel('review_status', 'Filter by review status', [['', 'All review states'], ...Object.entries(REVIEW_STATUS).map(([k, v]) => [k, v.label] as [string, string])])}
      {sel('remediation_status', 'Filter by remediation status', [['', 'All remediation states'], ...Object.entries(REMEDIATION_STATUS).map(([k, v]) => [k, v.label] as [string, string])])}
      {sel('sort', 'Sort findings', [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['risk', 'Highest risk'], ['title', 'Title A–Z']])}
    </div>
  );
}

export function FindingsPage() {
  const [params] = useSearchParams();
  const [query, setQuery] = useState<FindingQuery>({
    q: '', severity: params.get('severity') ?? '', category: params.get('category') ?? '', review_status: params.get('review_status') ?? '',
    remediation_status: '', scan_id: Number(params.get('scan')) || undefined, sort: 'newest', page: 1, page_size: 15,
  });
  const [data, setData] = useState<Page<FindingSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await findingService.list(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { load(); }, [load]);

  return (
    <>
      <PageHeader title="Findings" description="Evidence-backed weaknesses detected by executed tests. Each keeps its original automated classification alongside any human review." />
      {query.scan_id && <div className="mb-4"><Alert tone="info">Showing findings from scan #{query.scan_id}. <button type="button" className="text-accent underline" onClick={() => setQuery({ ...query, scan_id: undefined, page: 1 })}>Show all findings</button></Alert></div>}
      <Panel title={data ? `${data.total} finding${data.total === 1 ? '' : 's'}` : undefined}>
        <FindingFilters query={query} setQuery={setQuery} />
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading findings" /> : data.items.length === 0 ? (
          <EmptyState icon={<ShieldCheck className="h-6 w-6" />} title="No findings match">
            Findings appear only when an executed test fails with supporting evidence. Change the filters, or run an assessment.
          </EmptyState>
        ) : (
          <>
            <ul className="grid gap-3">{data.items.map((f) => <li key={f.id}><FindingRow f={f} /></li>)}</ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => setQuery({ ...query, page: p })} />
          </>
        )}
      </Panel>
    </>
  );
}
