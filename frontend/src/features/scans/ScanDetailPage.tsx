import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { RotateCcw, Square } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { scanService, type Execution, type Scan, type ScanLogEntry } from '../../services/scans';
import type { ApiError } from '../../services/api';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, Badge, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Dialog';
import { OutcomeBadge, OutcomeBar, ScanStatusBadge } from '../../components/ui/StatusBadges';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { CATEGORY_LABELS, OUTCOME, TERMINAL_SCAN } from '../../utils/status';
import { formatDateTime, formatDuration } from '../../utils/validation';

const POLL_MS = 1500;

function Stat({ label, value, tone = '' }: { label: string; value: number | string; tone?: string }) {
  return <div className="min-w-0 rounded-lg border border-line bg-ink-800 p-3"><p className="text-xs text-fg-subtle">{label}</p><p className={`mt-1 text-xl font-semibold ${tone}`}>{value}</p></div>;
}

export function ScanDetailPage() {
  const id = Number(useParams().id);
  const nav = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const { can, user } = useAuth();
  const skipped = (useLocation().state as { skipped?: { test_id: string; reason: string }[] } | null)?.skipped ?? [];
  const [scan, setScan] = useState<Scan | null>(null);
  const [execs, setExecs] = useState<Execution[]>([]);
  const [logs, setLogs] = useState<ScanLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number>();

  const load = useCallback(async () => {
    try {
      const [s, e, l] = await Promise.all([scanService.get(id), scanService.executions(id), scanService.logs(id)]);
      setScan(s); setExecs(e); setLogs(l); setError(null);
      if (!TERMINAL_SCAN.has(s.status)) timer.current = window.setTimeout(load, POLL_MS);
    } catch (e) {
      const err = e as ApiError;
      setError(err.message);
      if (err.status === 0 || err.status >= 500) timer.current = window.setTimeout(load, POLL_MS * 3); // transient: keep trying
    }
  }, [id]);
  useEffect(() => { load(); return () => window.clearTimeout(timer.current); }, [load]);

  if (!scan) return error ? <ErrorState message={error} onRetry={load} /> : <Spinner label="Loading scan" />;

  const live = !TERMINAL_SCAN.has(scan.status);
  const canControl = can('scans:run') && (scan.initiated_by === user?.id || can('scans:read_all'));
  const lastStarted = [...logs].reverse().find((l) => l.event_type === 'test_started');
  const shown = filter ? execs.filter((e) => e.outcome === filter) : execs;

  const doCancel = async () => {
    setBusy(true);
    try { await scanService.cancel(id); toast('info', 'Cancellation requested. Tests already running will finish first.'); load(); }
    catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(false); setConfirmCancel(false); }
  };
  const doRerun = async () => {
    setBusy(true);
    try { const r = await scanService.rerun(id); nav(`/scans/${r.scan.id}`); }
    catch (e) { toast('error', (e as ApiError).message); setBusy(false); }
  };

  return (
    <>
      <PageHeader title={scan.scan_name} breadcrumbs={[{ label: 'Scans', to: '/scans' }, { label: `Scan #${scan.id}` }]}
        description={<span className="flex flex-wrap items-center gap-2"><ScanStatusBadge status={scan.status} />
          <span>Target <Link className="text-accent hover:underline" to={`/applications/${scan.application_id}`}>{scan.application_name ?? `#${scan.application_id}`}</Link></span>
          {scan.configuration_snapshot.mode && <Badge>{scan.configuration_snapshot.mode} mode</Badge>}
          {scan.rerun_of_id && <Link className="text-accent hover:underline" to={`/scans/${scan.rerun_of_id}`}>Re-run of #{scan.rerun_of_id}</Link>}</span>}
        actions={canControl ? (live
          ? <Button variant="danger" icon={<Square className="h-4 w-4" />} disabled={!online || busy} onClick={() => setConfirmCancel(true)}>Cancel scan</Button>
          : <Button variant="secondary" icon={<RotateCcw className="h-4 w-4" />} loading={busy} disabled={!online} onClick={doRerun}>Re-run</Button>) : undefined} />

      {error && <div className="mb-4"><Alert tone="warn">Live updates paused: {error} Retrying automatically.</Alert></div>}
      {scan.error_message && <div className="mb-4"><Alert tone="error">{scan.error_message}</Alert></div>}
      {skipped.length > 0 && <div className="mb-4"><Alert tone="warn" title={`${skipped.length} test(s) were not applicable and were skipped`}>{skipped.map((s) => `${s.test_id}: ${s.reason}`).join(' · ')}</Alert></div>}

      <Panel title="Progress" description={live ? (lastStarted ? lastStarted.message : 'Waiting for a worker…') : `Finished ${formatDateTime(scan.end_time)}`}>
        <div className="mb-2 flex items-baseline justify-between gap-2 text-sm">
          <span>{scan.terminal} of {scan.total_selected} tests finished</span>
          <span className="font-semibold">{Math.round(scan.progress_percent)}%</span>
        </div>
        <div className="mb-3 h-2 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-label="Scan progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(scan.progress_percent)}>
          <div className="h-full bg-accent transition-all" style={{ width: `${scan.progress_percent}%` }} />
        </div>
        <OutcomeBar pass={scan.pass} fail={scan.fail} inconclusive={scan.inconclusive} error={scan.error} total={scan.total_selected} />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Passed" value={scan.pass} tone="text-out-pass" />
          <Stat label="Failed" value={scan.fail} tone="text-out-fail" />
          <Stat label="Inconclusive" value={scan.inconclusive} tone="text-out-inconclusive" />
          <Stat label="Errors" value={scan.error} tone="text-out-error" />
          <Stat label="Findings" value={scan.findings} />
          <Stat label="Elapsed" value={formatDuration(scan.elapsed_ms)} />
        </div>
        {!live && scan.findings > 0 && <p className="mt-4"><Link to={`/findings?scan=${scan.id}`} className="text-sm font-medium text-accent hover:underline">View the {scan.findings} finding{scan.findings === 1 ? '' : 's'} from this scan</Link></p>}
        {scan.scan_kind === 'retest' && <p className="mt-4 text-sm text-fg-muted">This is a finding retest: its result is recorded on the original finding instead of creating a new one.</p>}
        {!live && <p className="mt-4 text-xs text-fg-subtle">Test coverage is not proof of security: a passed test shows only that this target resisted this specific test case.</p>}
      </Panel>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title="Test executions" description={`${execs.length} recorded`}
          actions={<select aria-label="Filter by outcome" className="field h-9 w-auto py-0 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">All outcomes</option>{Object.keys(OUTCOME).map((o) => <option key={o}>{o}</option>)}
          </select>}>
          {shown.length === 0 ? <p className="text-sm text-fg-muted">{live ? 'Results appear here as each test finishes.' : 'No executions match this filter.'}</p> : (
            <ul className="divide-y divide-line">
              {shown.map((e) => (
                <li key={e.id} className="grid min-w-0 gap-1.5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-accent">{e.test_ref}</span>
                    <OutcomeBadge outcome={e.outcome} />
                    <span className="text-xs text-fg-subtle">{CATEGORY_LABELS[e.category] ?? e.category}</span>
                    {e.confidence && <span className="text-xs text-fg-subtle">· {e.confidence} confidence</span>}
                    {e.duration != null && <span className="ml-auto text-xs text-fg-subtle">{formatDuration(e.duration)}</span>}
                  </div>
                  {e.reason_code && <p className="font-mono text-xs text-fg-muted [overflow-wrap:anywhere]">{e.reason_code}</p>}
                  {e.detection_reasoning && <p className="text-sm text-fg-muted">{e.detection_reasoning}</p>}
                  {e.error_details && <p className="text-sm text-out-error">{e.error_details}</p>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Scan log" description={live ? 'Updating live' : undefined}>
          <ol className="grid max-h-[32rem] gap-2 overflow-auto text-sm" aria-live={live ? 'polite' : undefined}>
            {logs.map((l) => (
              <li key={l.id} className="min-w-0 border-l-2 pl-3" style={{ borderColor: l.level === 'error' ? '#F87171' : l.level === 'warn' ? '#FBBF24' : '#243056' }}>
                <p className="text-xs text-fg-subtle">{formatDateTime(l.timestamp)}</p>
                <p className="[overflow-wrap:anywhere]">{l.message}</p>
              </li>
            ))}
          </ol>
        </Panel>
      </div>

      <ConfirmDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={doCancel} busy={busy} danger
        title="Cancel this scan?" message="Tests not yet started will be marked as cancelled. Results already recorded are kept." confirmLabel="Cancel scan" />
    </>
  );
}
