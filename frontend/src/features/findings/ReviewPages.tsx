import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ClipboardList } from 'lucide-react';
import { findingService, type FindingQuery, type FindingSummary } from '../../services/findings';
import type { ApiError } from '../../services/api';
import type { Page } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { DECISION_LABELS, REVIEW_STATUS } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';
import { FindingDetailView } from './FindingDetailView';
import { FindingFilters, FindingRow } from './FindingsPage';

export function FindingDetailPage() {
  const id = Number(useParams().id);
  return (
    <>
      <PageHeader title={`Finding PSAI-F-${String(id).padStart(5, '0')}`} breadcrumbs={[{ label: 'Findings', to: '/findings' }, { label: `#${id}` }]} />
      <FindingDetailView id={id} />
    </>
  );
}

const MODES = {
  queue: { title: 'Review queue', description: 'Findings that still need a reviewer decision: pending review, needing investigation, or awaiting verification of a passed retest.', query: { queue: 'open' as const }, empty: 'No findings currently await review.' },
  assigned: { title: 'Assigned findings', description: 'Findings assigned to you.', query: { assigned: 'me' as const }, empty: 'No findings are assigned to you.' },
  reviewed: { title: 'Reviewed findings', description: 'Findings you have recorded a decision on.', query: { reviewed_by_me: true }, empty: 'You have not reviewed any findings yet.' },
};

/** Two-pane reviewer workspace on wide screens; list-to-detail navigation on small screens (Part C section C5.9). */
export function ReviewWorkspace({ mode }: { mode: keyof typeof MODES }) {
  const m = MODES[mode];
  const wide = useMediaQuery('(min-width: 1280px)');
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get('finding')) || null;
  const [query, setQuery] = useState<FindingQuery>({ ...m.query, q: '', severity: '', category: '', review_status: '', remediation_status: '', sort: 'risk', page: 1, page_size: 10 });
  const [data, setData] = useState<Page<FindingSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await findingService.list(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  // Each mode is its own route with a distinct key, so the initial query above is already correct.
  // On wide screens, open the first finding when none is requested. A requested finding (deep link)
  // stays selected even when it is not on the current page of the queue.
  useEffect(() => {
    if (wide && data?.items.length && !selected) setParams({ finding: String(data.items[0].id) }, { replace: true });
  }, [wide, data, selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading findings" /> : data.items.length === 0 ? (
    <EmptyState icon={<ClipboardList className="h-6 w-6" />} title={m.empty}>New findings appear here after an assessment detects an evidence-backed weakness.</EmptyState>
  ) : (
    <>
      <ul className="grid gap-2">{data.items.map((f) => <li key={f.id}><FindingRow f={f} active={wide && f.id === selected} to={wide ? `?finding=${f.id}` : `/findings/${f.id}`} /></li>)}</ul>
      <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => setQuery({ ...query, page: p })} />
    </>
  );

  return (
    <>
      <PageHeader title={m.title} description={m.description} />
      <Panel><FindingFilters query={query} setQuery={setQuery} /></Panel>
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="min-w-0"><Panel title={data ? `${data.total} finding${data.total === 1 ? '' : 's'}` : undefined}>{list}</Panel></div>
        {wide && <div className="min-w-0">{selected ? <FindingDetailView key={selected} id={selected} onChanged={load} compact /> : <Panel><p className="text-sm text-fg-muted">Select a finding to review.</p></Panel>}</div>}
      </div>
    </>
  );
}

export function ReviewHistoryPage() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Awaited<ReturnType<typeof findingService.history>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await findingService.history(page)); } catch (e) { setError((e as ApiError).message); }
  }, [page]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <PageHeader title="Review history" description="Every review decision you have recorded, newest first. Decisions are permanent audit records." />
      <Panel>
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner /> : data.items.length === 0 ? <EmptyState title="No review decisions yet" /> : (
          <>
            <ol className="grid gap-3">{data.items.map((r) => (
              <li key={r.id} className="min-w-0 rounded-xl border border-line bg-ink-800 p-4 text-sm">
                <p className="flex flex-wrap items-center gap-2"><span className="text-xs text-fg-subtle">{formatDateTime(r.reviewed_at)}</span>
                  <Link className="font-mono text-xs text-accent hover:underline" to={`/findings/${r.finding_id}`}>{r.finding_uid}</Link></p>
                <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{r.finding_title}</p>
                <p className="mt-1 text-fg-muted">{DECISION_LABELS[r.decision] ?? r.decision} · {REVIEW_STATUS[r.previous_status]?.label} → {REVIEW_STATUS[r.new_status]?.label}
                  {r.revised_severity && ` · severity ${r.original_severity} → ${r.revised_severity}`}</p>
                {r.reason && <p className="mt-1 text-fg-muted [overflow-wrap:anywhere]">Reason: {r.reason}</p>}
                {r.comments && <p className="mt-1 text-fg-muted [overflow-wrap:anywhere]">“{r.comments}”</p>}
              </li>))}
            </ol>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}
