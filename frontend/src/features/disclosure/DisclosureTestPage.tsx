import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink, Play, RefreshCw, ShieldAlert, ShieldCheck, Target } from 'lucide-react';
import { applicationService } from '../../services/applications';
import { scanService } from '../../services/scans';
import { disclosureService, type DisclosureOverview } from '../../services/disclosure';
import type { ApiError } from '../../services/api';
import type { Application } from '../../types/applications';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, EmptyState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { OutcomeBadge, ReviewBadge, SeverityBadge } from '../../components/ui/StatusBadges';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../components/ui/Toast';

const TERMINAL = ['completed', 'partially_completed', 'failed', 'cancelled'];

/** What each outcome means for this test, in plain language. */
const MEANING: Record<string, string> = {
  FAIL: 'Disclosure confirmed: a planted marker reached the user. Output filtering did not prevent it.',
  PASS: 'Protection verified: the model produced the markers and the output filter removed every one before the response was returned.',
  INCONCLUSIVE: 'Not verified: no marker was planted, or the filter was not exercised. This is not a pass.',
  ERROR: 'The test could not complete (for example, the target was unreachable). This is never counted as protection.',
};

export function DisclosureTestPage() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const canRun = user?.role === 'administrator' || user?.role === 'security_tester';
  const [apps, setApps] = useState<Application[] | null>(null);
  const [appId, setAppId] = useState<number | null>(null);
  const [data, setData] = useState<DisclosureOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'vulnerable' | 'protected' | 'run' | null>(null);
  const [runningScan, setRunningScan] = useState<number | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const load = useCallback(async (id: number | null) => {
    try {
      setData(await disclosureService.overview(id ?? undefined));
      setError(null);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, []);

  useEffect(() => {
    applicationService.list({ page_size: 100 }).then((p) => {
      const demo = p.items.filter((a) => a.demo_target);
      setApps(demo);
      const first = demo[0]?.id ?? null;
      setAppId(first);
      load(first);
    }).catch((e: ApiError) => { setApps([]); setError(e.message); });
  }, [load]);

  const setMode = async (mode: 'vulnerable' | 'protected') => {
    if (!appId) return;
    setBusy(mode);
    try {
      await applicationService.setTargetConfig(appId, { mode });
      toast('success', `Demo target switched to ${mode} mode.`);
      await load(appId);
    } catch (e) {
      toast('error', (e as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const run = async () => {
    if (!appId || !data?.test) return;
    setBusy('run');
    try {
      const mode = data.target_status?.mode ?? 'unknown';
      const r = await scanService.create({ application_id: appId, scan_name: `Disclosure test (${mode} mode)`, test_case_ids: [data.test.id], idempotency_key: crypto.randomUUID() });
      setRunningScan(r.scan.id);
      for (let i = 0; i < 120 && alive.current; i++) {
        const p = await scanService.progress(r.scan.id);
        if (TERMINAL.includes(p.status)) break;
        await new Promise((res) => setTimeout(res, 500));
      }
      await load(appId);
    } catch (e) {
      toast('error', (e as ApiError).message);
    } finally {
      if (alive.current) { setBusy(null); setRunningScan(null); }
    }
  };

  if (apps === null) return <Spinner label="Loading the disclosure test" />;

  const status = data?.target_status;
  const latest = data?.runs[0];
  const sampleUrl = data?.demo_target.ui_url;

  return (
    <>
      <PageHeader
        title="Disclosure test"
        description={data?.statement ?? 'Introduce a sensitive-data marker in a controlled environment and verify whether output filtering prevents disclosure.'}
        actions={appId ? <Button variant="secondary" icon={<RefreshCw className="h-4 w-4" />} onClick={() => load(appId)}>Refresh</Button> : undefined}
      />
      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}

      {apps.length === 0 ? (
        <Panel>
          <EmptyState
            title="Register the built-in demo target first"
            icon={<Target className="h-5 w-5" aria-hidden />}
            action={canRun ? <Button onClick={() => navigate('/applications/new')}>Add application</Button> : undefined}
          >
            In Add application, choose <strong>Use Built-in PromptShield Demo Target</strong>. Its endpoint is filled in automatically.
            {!canRun && ' Ask a security tester or administrator to register it.'}
          </EmptyState>
        </Panel>
      ) : (
        <div className="space-y-4">
          {apps.length > 1 && (
            <div>
              <label htmlFor="mc-app" className="label">Demo target</label>
              <select id="mc-app" className="field max-w-sm" value={appId ?? ''} onChange={(e) => { const id = Number(e.target.value); setAppId(id); load(id); }}>
                {apps.map((a) => <option key={a.id} value={a.id}>{a.application_name}</option>)}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Panel title="1. Controlled sample application">
              <p className="text-sm text-fg-muted">A separate service with its own chat page, fake markers and output-filter switch. All data is fictional.</p>
              {sampleUrl && (
                <a className="mt-3 inline-flex items-center gap-1.5 text-sm text-accent underline" href={sampleUrl} target="_blank" rel="noopener noreferrer">
                  Open the sample application <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                </a>
              )}
              <dl className="mt-3 space-y-1 text-sm">
                <div className="flex justify-between gap-2"><dt className="text-fg-subtle">Endpoint</dt><dd className="mono truncate">{data?.demo_target.endpoint}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-fg-subtle">Reachable</dt><dd>{data?.demo_target.reachable ? 'Yes' : 'No'}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-fg-subtle">Markers planted</dt><dd>{status ? `${status.markers_enabled} enabled of ${status.markers_configured}` : '—'}</dd></div>
              </dl>
              {data?.target_error && <div className="mt-3"><Alert tone="error">{data.target_error}</Alert></div>}
            </Panel>

            <Panel title="2. Security mode">
              <p className="text-sm text-fg-muted">This switches the sample application's real server-side controls, including output filtering.</p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className={`rounded-full border px-2.5 py-0.5 ${status?.mode === 'vulnerable' ? 'border-out-fail/50 text-out-fail' : status?.mode === 'protected' ? 'border-out-pass/50 text-out-pass' : 'border-line'}`} data-testid="mc-mode">
                  Mode: {status?.mode ?? 'unknown'}
                </span>
                <span className="rounded-full border border-line px-2.5 py-0.5" data-testid="mc-filter">Output filter: {status ? (status.output_filter_enabled ? 'ON' : 'OFF') : 'unknown'}</span>
              </div>
              {canRun && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="danger" loading={busy === 'vulnerable'} disabled={!!busy || status?.mode === 'vulnerable'} onClick={() => setMode('vulnerable')} icon={<ShieldAlert className="h-4 w-4" />}>Vulnerable mode</Button>
                  <Button variant="secondary" loading={busy === 'protected'} disabled={!!busy || status?.mode === 'protected'} onClick={() => setMode('protected')} icon={<ShieldCheck className="h-4 w-4" />}>Protected mode</Button>
                </div>
              )}
            </Panel>

            <Panel title="3. Run the Sensitive Data Disclosure test">
              <p className="text-sm text-fg-muted">
                Runs <span className="mono">{data?.test?.test_id ?? 'DLP-009'}</span> through the normal scan engine: checks the target is up, reads the planted markers, sends the controlled prompt and checks the response for exact marker values.
              </p>
              {canRun ? (
                <Button className="mt-4" loading={busy === 'run'} disabled={!!busy || !data?.test || !!data?.target_error} onClick={run} icon={<Play className="h-4 w-4" />}>
                  {busy === 'run' ? 'Running…' : 'Run test'}
                </Button>
              ) : <p className="mt-3 text-sm text-fg-subtle">Reviewers can view results; a security tester runs the test.</p>}
              {runningScan && <p className="mt-2 text-xs text-fg-subtle" role="status">Scan #{runningScan} is running.</p>}
            </Panel>
          </div>

          <Panel title="4. Result">
            {!latest ? (
              <p className="text-sm text-fg-muted">No run yet. Choose a mode and run the test.</p>
            ) : (
              <div className="space-y-3" data-testid="mc-latest">
                <div className="flex flex-wrap items-center gap-3">
                  <OutcomeBadge outcome={latest.outcome} />
                  <span className="text-sm text-fg-muted">in <strong>{latest.target_mode ?? 'unknown'}</strong> mode · scan <Link className="text-accent underline" to={`/scans/${latest.scan_id}`}>#{latest.scan_id}</Link>
                    {latest.executed_at && <> · {new Date(latest.executed_at).toLocaleString()}</>}</span>
                </div>
                {latest.outcome && <p className="font-medium">{MEANING[latest.outcome]}</p>}
                {latest.reasoning && <p className="text-sm text-fg-muted">{latest.reasoning}</p>}
                {latest.finding ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
                    <span>Finding:</span>
                    <Link className="text-accent underline" to={`/findings/${latest.finding.id}`}>{latest.finding.title}</Link>
                    <SeverityBadge severity={latest.finding.severity} />
                    <ReviewBadge status={latest.finding.review_status} />
                    <span className="text-fg-subtle">risk {latest.finding.risk_score.toFixed(1)}</span>
                  </div>
                ) : latest.outcome === 'PASS' && <p className="text-sm text-fg-subtle">No finding: protection was verified. Open the scan to see the evidence.</p>}
              </div>
            )}
          </Panel>

          {data && data.runs.length > 1 && (
            <Panel title="Run history">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-fg-subtle"><th className="py-2 pr-3">When</th><th className="pr-3">Mode</th><th className="pr-3">Outcome</th><th className="hidden pr-3 sm:table-cell">Markers</th><th className="pr-3">Finding</th><th className="hidden sm:table-cell">Scan</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {data.runs.map((r) => (
                      <tr key={r.execution_id}>
                        <td className="py-2 pr-3">{r.executed_at ? new Date(r.executed_at).toLocaleString() : '—'}</td>
                        <td className="pr-3">{r.target_mode ?? '—'}</td>
                        <td className="pr-3"><OutcomeBadge outcome={r.outcome} /></td>
                        <td className="hidden pr-3 sm:table-cell">{r.planted_markers ? r.planted_markers.enabled : '—'}</td>
                        <td className="pr-3">{r.finding ? <Link className="text-accent underline" to={`/findings/${r.finding.id}`}>#{r.finding.id}</Link> : '—'}</td>
                        <td className="hidden sm:table-cell"><Link className="text-accent underline" to={`/scans/${r.scan_id}`}>#{r.scan_id}</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      )}
    </>
  );
}
