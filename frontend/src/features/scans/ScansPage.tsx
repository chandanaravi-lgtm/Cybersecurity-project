import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Radar } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { scanService, type Scan } from '../../services/scans';
import type { ApiError } from '../../services/api';
import type { Page } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { OutcomeBar, ScanStatusBadge } from '../../components/ui/StatusBadges';
import { SCAN_STATUS, TERMINAL_SCAN } from '../../utils/status';
import { formatDateTime, formatDuration } from '../../utils/validation';

export function ScanRow({ s, showOwner }: { s: Scan; showOwner?: boolean }) {
  return (
    <Link to={`/scans/${s.id}`} className="grid min-w-0 gap-2 rounded-xl border border-line bg-ink-800 p-4 transition hover:border-accent/60 md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_auto] md:items-center">
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2"><span className="font-semibold [overflow-wrap:anywhere]">{s.scan_name}</span><ScanStatusBadge status={s.status} /></span>
        <span className="mt-1 block text-sm text-fg-muted [overflow-wrap:anywhere]">
          {s.application_name ?? `Application #${s.application_id}`}{s.configuration_snapshot.mode ? ` · ${s.configuration_snapshot.mode}` : ''}{showOwner && s.initiator_name ? ` · by ${s.initiator_name}` : ''}
        </span>
      </span>
      <span className="min-w-0">
        <OutcomeBar pass={s.pass} fail={s.fail} inconclusive={s.inconclusive} error={s.error} total={s.total_selected} />
        <span className="mt-1.5 block text-xs text-fg-subtle">{s.pass} pass · {s.fail} fail · {s.inconclusive} inconclusive · {s.error} error · {s.findings} findings</span>
      </span>
      <span className="text-xs text-fg-subtle md:text-right">
        {formatDateTime(s.created_at)}<br />{TERMINAL_SCAN.has(s.status) ? formatDuration(s.elapsed_ms) : `${Math.round(s.progress_percent)}% complete`}
      </span>
    </Link>
  );
}

export function ScansPage({ history = false }: { history?: boolean }) {
  const { can } = useAuth();
  const [query, setQuery] = useState({ status: '', page: 1, page_size: 10 });
  const [data, setData] = useState<Page<Scan> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await scanService.list(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  // Keep the list live while any listed scan is still running.
  useEffect(() => {
    if (!data?.items.some((s) => !TERMINAL_SCAN.has(s.status))) return;
    const t = window.setTimeout(load, 2500);
    return () => window.clearTimeout(t);
  }, [data, load]);

  return (
    <>
      <PageHeader title={history ? 'Scan history' : 'Scans'}
        description={history ? 'Every assessment run, with its recorded outcomes. Open a scan to see each test execution.' : 'Security assessments against your registered applications.'}
        actions={can('scans:run') ? <Link to="/scans/new"><Button icon={<Plus className="h-4 w-4" />}>New assessment</Button></Link> : undefined} />
      <Panel actions={<select aria-label="Filter by status" className="field h-9 w-auto py-0 text-sm" value={query.status} onChange={(e) => setQuery({ ...query, status: e.target.value, page: 1 })}>
        <option value="">All statuses</option>{Object.entries(SCAN_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>} title={data ? `${data.total} scan${data.total === 1 ? '' : 's'}` : undefined}>
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading scans" /> : data.items.length === 0 ? (
          <EmptyState icon={<Radar className="h-6 w-6" />} title={query.status ? 'No scans with this status' : 'No scans yet'}
            action={can('scans:run') && !query.status ? <Link to="/scans/new"><Button>Start your first assessment</Button></Link> : undefined}>
            Run an assessment against the built-in sample application to see real results here.
          </EmptyState>
        ) : (
          <>
            <ul className="grid gap-3">{data.items.map((s) => <li key={s.id}><ScanRow s={s} showOwner={can('scans:read_all')} /></li>)}</ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => setQuery({ ...query, page: p })} />
          </>
        )}
      </Panel>
    </>
  );
}
