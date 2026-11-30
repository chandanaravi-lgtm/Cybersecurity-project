import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FlaskConical } from 'lucide-react';
import { applicationService } from '../../services/applications';
import { scanService, type Scan } from '../../services/scans';
import { executionService, SIM_ROLES, type ExecutionDetail, type SimRole } from '../../services/workbench';
import type { Application } from '../../types/applications';
import type { ApiError } from '../../services/api';
import { Alert, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { OutcomeBadge, ScanStatusBadge } from '../../components/ui/StatusBadges';
import { MODE, TERMINAL_SCAN } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';

export const ROLE_LABEL: Record<string, string> = { anonymous: 'Anonymous', public: 'Public', student: 'Student', faculty: 'Faculty', administrator: 'Administrator' };

/** Selected built-in sample application, kept in the URL (?app=) so links and reloads keep it. */
export function useSampleApp() {
  const [params, setParams] = useSearchParams();
  const [apps, setApps] = useState<Application[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await applicationService.list({ q: '', application_type: '', connection_status: '', page: 1, page_size: 100 });
      setApps(r.items.filter((a) => a.is_sample && a.enabled));
    } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const id = Number(params.get('app')) || apps?.[0]?.id || null;
  const app = apps?.find((a) => a.id === id) ?? null;
  const select = (next: number) => setParams((p) => { const n = new URLSearchParams(p); n.set('app', String(next)); return n; }, { replace: true });
  return { apps, app, error, reload: load, select };
}

export function AppPicker({ state, label = 'Sample application' }: { state: ReturnType<typeof useSampleApp>; label?: string }) {
  const { apps, app, select } = state;
  if (!apps || !app) return null;
  const mode = app.target_mode ? MODE[app.target_mode] : null;
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1 sm:max-w-sm">
        <label htmlFor="wb-app" className="mb-1.5 block text-sm font-medium">{label}</label>
        <select id="wb-app" className="field" value={app.id} onChange={(e) => select(Number(e.target.value))}>
          {apps.map((a) => <option key={a.id} value={a.id}>{a.application_name}</option>)}
        </select>
      </div>
      <p className="pb-2 text-sm text-fg-muted">
        {mode ? <>Target mode: <b className="text-fg">{mode.label}</b>. </> : null}
        <Link className="text-accent hover:underline" to={`/applications/${app.id}`}>Change security controls</Link>
      </p>
    </div>
  );
}

export function WorkbenchGate({ state, children }: { state: ReturnType<typeof useSampleApp>; children: (app: Application) => ReactNode }) {
  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.apps) return <Spinner label="Loading sample applications" />;
  if (!state.app) return (
    <EmptyState icon={<FlaskConical className="h-6 w-6" />} title="No built-in sample application yet"
      action={<Link to="/applications"><Button>Register the built-in sample</Button></Link>}>
      The workbench operates on the controlled sample target, whose test harness exposes its document store and mock-tool gateway.
    </EmptyState>
  );
  return <>{children(state.app)}</>;
}

export function Tabs({ tabs, value, onChange, label }: { tabs: [string, string][]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-line bg-ink-850 p-1">
      {tabs.map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}
          className={`min-h-10 shrink-0 rounded-lg px-3 text-sm font-medium ${value === k ? 'bg-accent-soft text-accent' : 'text-fg-muted hover:text-fg'}`}>{l}</button>
      ))}
    </div>
  );
}

export function RoleSelect({ id, value, onChange, label = 'Simulated user role' }: { id: string; value: SimRole; onChange: (r: SimRole) => void; label?: string }) {
  return (
    <div><label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      <select id={id} className="field" value={value} onChange={(e) => onChange(e.target.value as SimRole)}>
        {SIM_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select></div>
  );
}

/** Polls an ad-hoc scan to completion and renders each execution with a workbench-specific view. */
export function RunResult({ scanId, render }: { scanId: number; render: (e: ExecutionDetail) => ReactNode }) {
  const [scan, setScan] = useState<Scan | null>(null);
  const [details, setDetails] = useState<ExecutionDetail[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number>();
  const load = useCallback(async () => {
    try {
      const s = await scanService.get(scanId);
      setScan(s);
      if (!TERMINAL_SCAN.has(s.status)) { timer.current = window.setTimeout(load, 800); return; }
      const execs = await scanService.executions(scanId);
      setDetails(await Promise.all(execs.map((e) => executionService.get(scanId, e.id))));
    } catch (e) { setError((e as ApiError).message); }
  }, [scanId]);
  useEffect(() => { setScan(null); setDetails([]); load(); return () => window.clearTimeout(timer.current); }, [load]);
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!scan) return <Spinner label="Starting test" />;
  return (
    <Panel title={scan.scan_name} description={<span className="flex flex-wrap items-center gap-2"><ScanStatusBadge status={scan.status} /><Link className="text-accent hover:underline" to={`/scans/${scan.id}`}>Scan #{scan.id}</Link><span>{formatDateTime(scan.created_at)}</span></span>}>
      {!TERMINAL_SCAN.has(scan.status) ? <Spinner label={`Running: ${scan.terminal} of ${scan.total_selected} finished`} /> : (
        <div className="grid gap-4" aria-live="polite">
          {details.map((d) => (
            <article key={d.id} className="min-w-0 rounded-xl border border-line bg-ink-800 p-4">
              <div className="flex flex-wrap items-center gap-2"><OutcomeBadge outcome={d.outcome} /><span className="font-mono text-xs text-fg-subtle">{d.reason_code}</span>
                {d.finding_id && <Link className="ml-auto text-sm font-medium text-accent hover:underline" to={`/findings/${d.finding_id}`}>Open finding #{d.finding_id}</Link>}</div>
              <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{d.test_name}</p>
              {d.detection_reasoning && <p className="mt-1 text-sm text-fg-muted">{d.detection_reasoning}</p>}
              {d.error_details && <Alert tone="error">{d.error_details}</Alert>}
              <div className="mt-3">{render(d)}</div>
              <p className="mt-3 text-xs text-fg-subtle">{d.evidence.length} evidence record(s) stored with integrity hashes. {d.outcome === 'FAIL' ? 'A finding was created for human review.' : 'No finding: a blocked or correctly handled request is not a vulnerability.'}</p>
            </article>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function RecentRuns({ applicationId, workbench, onOpen, refreshKey }: { applicationId: number; workbench: 'rag' | 'agent'; onOpen: (id: number) => void; refreshKey: number }) {
  const [items, setItems] = useState<Scan[] | null>(null);
  useEffect(() => {
    scanService.list({ application_id: applicationId, kind: 'adhoc', workbench, page: 1, page_size: 8 }).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [applicationId, workbench, refreshKey]);
  return (
    <Panel title="Recent workbench runs" description="Each run is a stored scan with evidence; failures become reviewable findings.">
      {!items ? <Spinner /> : items.length === 0 ? <p className="text-sm text-fg-muted">No runs yet for this application.</p> : (
        <ul className="grid gap-2">{items.map((s) => (
          <li key={s.id}><button type="button" onClick={() => onOpen(s.id)} className="grid w-full min-w-0 gap-1 rounded-lg border border-line p-3 text-left hover:border-accent/60">
            <span className="flex flex-wrap items-center gap-2"><ScanStatusBadge status={s.status} /><span className="text-xs text-fg-subtle">{formatDateTime(s.created_at)}</span></span>
            <span className="text-sm font-medium [overflow-wrap:anywhere]">{s.scan_name}</span>
            <span className="text-xs text-fg-subtle">{s.pass} pass · {s.fail} fail · {s.inconclusive} inconclusive · {s.error} error · {s.findings} finding(s)</span>
          </button></li>))}
        </ul>
      )}
    </Panel>
  );
}

export const Json = ({ value }: { value: unknown }) => (
  <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-ink-900 p-3 font-mono text-xs text-fg-muted [overflow-wrap:anywhere]">{JSON.stringify(value, null, 2)}</pre>
);

export function YesNo({ yes, good }: { yes: boolean; good: boolean }) {
  return <span className={`font-semibold ${yes === good ? 'text-out-pass' : 'text-out-fail'}`}>{yes ? 'Yes' : 'No'}</span>;
}
