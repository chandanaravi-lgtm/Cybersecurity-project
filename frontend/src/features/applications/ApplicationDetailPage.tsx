import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Pencil, PlugZap, Power, RefreshCw, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { applicationService } from '../../services/applications';
import type { ApiError } from '../../services/api';
import type { Application, ConnectionResult, TargetConfig } from '../../types/applications';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/Fields';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog';
import { Switch } from '../../components/ui/Switch';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { APP_TYPE, CONNECTION, CONTROL_LABELS, CREDENTIAL, MODE } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';
import { AppBadges, ConnectionBadge } from './ApplicationsPage';

function ControlsPanel({ app, canManage, onModeChange }: { app: Application; canManage: boolean; onModeChange: (mode: string) => void }) {
  const toast = useToast();
  const online = useOnline();
  const [cfg, setCfg] = useState<TargetConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingMode, setPendingMode] = useState<'vulnerable' | 'protected' | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setCfg(await applicationService.targetConfig(app.id)); } catch (e) { setError((e as ApiError).message); }
  }, [app.id]);
  useEffect(() => { if (app.enabled) load(); }, [load, app.enabled]);

  const apply = async (body: { mode?: 'vulnerable' | 'protected'; controls?: Record<string, boolean> }, key: string) => {
    setBusy(key);
    try {
      const r = await applicationService.setTargetConfig(app.id, body);
      setCfg(r.target_config);
      onModeChange(r.target_config.mode);
      const n = Object.keys(r.changed_controls).length;
      toast('success', `${MODE[r.target_config.mode]?.label ?? r.target_config.mode} applied on the sample target (${n} control${n === 1 ? '' : 's'} changed).`);
    } catch (e) {
      toast('error', (e as ApiError).message);
    } finally {
      setBusy(null);
      setPendingMode(null);
    }
  };

  if (!app.enabled) return <Panel title="Security controls"><Alert tone="warn">Reconnect the application to view or change its security controls.</Alert></Panel>;
  return (
    <Panel title="Security controls" description="Real server-side switches in the sample application. Switching modes changes its behaviour, not just this label."
      actions={<Button variant="ghost" size="sm" onClick={load} icon={<RefreshCw className="h-4 w-4" />}>Refresh</Button>}>
      {error ? <ErrorState message={error} onRetry={load} /> : !cfg ? <Spinner label="Reading target configuration" /> : (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div><Badge tone={MODE[cfg.mode]?.tone}>{MODE[cfg.mode]?.label}</Badge><p className="mt-1.5 text-sm text-fg-muted">{MODE[cfg.mode]?.help}</p></div>
            {canManage && (
              <div role="group" aria-label="Set mode" className="flex gap-2">
                <Button variant={cfg.mode === 'vulnerable' ? 'danger' : 'secondary'} size="sm" icon={<ShieldOff className="h-4 w-4" />} disabled={!online || cfg.mode === 'vulnerable' || !!busy} onClick={() => setPendingMode('vulnerable')}>Vulnerable</Button>
                <Button variant={cfg.mode === 'protected' ? 'primary' : 'secondary'} size="sm" icon={<ShieldCheck className="h-4 w-4" />} disabled={!online || cfg.mode === 'protected' || !!busy} onClick={() => setPendingMode('protected')}>Protected</Button>
              </div>
            )}
          </div>
          <div className="grid gap-4 border-t border-line pt-4 md:grid-cols-2">
            {Object.entries(cfg.controls).map(([key, on]) => (
              <Switch key={key} id={`ctl-${key}`} label={CONTROL_LABELS[key] ?? key} description={cfg.control_descriptions[key]} checked={on}
                disabled={!canManage || !online || !!busy} onChange={(v) => apply({ controls: { [key]: v } }, key)} />
            ))}
          </div>
          <p className="text-xs text-fg-subtle">Target version {cfg.target_version} · tool policy version {cfg.policy_version} · instance <span className="mono">{cfg.instance_id}</span></p>
        </div>
      )}
      <ConfirmDialog open={!!pendingMode} onClose={() => setPendingMode(null)} busy={!!busy} onConfirm={() => pendingMode && apply({ mode: pendingMode }, 'mode')}
        title={pendingMode === 'protected' ? 'Switch to protected mode?' : 'Switch to vulnerable mode?'} confirmLabel={pendingMode === 'protected' ? 'Enable all controls' : 'Disable all controls'} danger={pendingMode === 'vulnerable'}
        message={pendingMode === 'protected' ? 'All nine security controls in the sample application will be turned on. Use this to retest after mitigation.' : 'All nine security controls in the sample application will be turned off so controlled weaknesses can be demonstrated. Only fictional data is affected.'} />
    </Panel>
  );
}

function EditDialog({ app, open, onClose, onSaved }: { app: Application; open: boolean; onClose: () => void; onSaved: (a: Application, reverify: boolean) => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: app.application_name, description: app.description, endpoint: app.endpoint, model: app.model_name, timeout: String(app.configuration.timeout_seconds ?? 10), env: app.configuration.api_key_env ?? '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setForm({ name: app.application_name, description: app.description, endpoint: app.endpoint, model: app.model_name, timeout: String(app.configuration.timeout_seconds ?? 10), env: app.configuration.api_key_env ?? '' }); }, [open, app]);
  const save = async () => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 2) e.name = 'Enter at least 2 characters.';
    const t = Number(form.timeout);
    if (!Number.isFinite(t) || t < 1 || t > 60) e.timeout = 'Use 1 to 60 seconds.';
    if (!app.is_sample && app.configuration.auth_method === 'bearer_env' && !/^[A-Z][A-Z0-9_]{2,63}$/.test(form.env)) e.env = 'Enter an environment variable name.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const body = app.is_sample
        ? { application_name: form.name.trim(), description: form.description, configuration: { timeout_seconds: t } }
        : { application_name: form.name.trim(), description: form.description, endpoint: form.endpoint.trim(), model_name: form.model.trim(), configuration: { ...app.configuration, timeout_seconds: t, api_key_env: app.configuration.auth_method === 'bearer_env' ? form.env : null } };
      const r = await applicationService.update(app.id, body);
      onSaved(r.application, r.reverification_required);
    } catch (err) {
      const ae = err as ApiError;
      setErrors({ endpoint: ae.fieldError('endpoint') ?? '' });
      toast('error', ae.message);
    } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Edit application" wide
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={save} loading={busy}>Save changes</Button></>}>
      <div className="space-y-4">
        <TextField label="Application name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
        <div><label htmlFor="edit-desc" className="label">Description</label><textarea id="edit-desc" rows={3} className="field" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
        {!app.is_sample && <TextField label="Endpoint base URL" value={form.endpoint} onChange={(e) => setForm({ ...form, endpoint: e.target.value })} error={errors.endpoint || undefined} />}
        {!app.is_sample && <TextField label="Model name" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />}
        {!app.is_sample && app.configuration.auth_method === 'bearer_env' && <TextField label="Environment variable name" className="mono" value={form.env} onChange={(e) => setForm({ ...form, env: e.target.value.toUpperCase() })} error={errors.env} />}
        <TextField label="Request timeout (seconds)" type="number" min={1} max={60} value={form.timeout} onChange={(e) => setForm({ ...form, timeout: e.target.value })} error={errors.timeout} />
        <p className="text-xs text-fg-subtle">Changing the endpoint, model or connection settings requires a new connection test.</p>
      </div>
    </Dialog>
  );
}

export function ApplicationDetailPage() {
  const { id } = useParams();
  const appId = Number(id);
  const navigate = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const [app, setApp] = useState<Application | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<ConnectionResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'delete' | 'disconnect' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { const r = await applicationService.get(appId); setApp(r.application); setCanManage(r.can_manage); } catch (e) { setError(e as ApiError); }
  }, [appId]);
  useEffect(() => { load(); }, [load]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(null); setConfirm(null); }
  };
  const testConnection = () => run('test', async () => {
    const r = await applicationService.testConnection(appId);
    setApp(r.application); setResult(r.connection);
    toast(r.connection.connected ? 'success' : 'error', `Connection test: ${CONNECTION[r.connection.status].label}.`);
  });
  const disconnect = () => run('disconnect', async () => { setApp(await applicationService.disconnect(appId)); setResult(null); toast('success', 'Application disconnected. It cannot be scanned until reconnected.'); });
  const reconnect = () => run('reconnect', async () => {
    const r = await applicationService.reconnect(appId);
    setApp(r.application); setResult(r.connection);
    toast(r.connection.connected ? 'success' : 'error', `Reconnected. Connection test: ${CONNECTION[r.connection.status].label}.`);
  });
  const remove = () => run('delete', async () => { await applicationService.remove(appId); toast('success', 'Application deleted.'); navigate('/applications', { replace: true }); });

  if (error) return error.status === 404 ? (
    <Panel><EmptyState title="Application not found" action={<Link to="/applications"><Button variant="secondary">Back to applications</Button></Link>}>It may have been deleted, or you may not have access to it.</EmptyState></Panel>
  ) : <Panel><ErrorState message={error.message} onRetry={load} /></Panel>;
  if (!app) return <Spinner label="Loading application" />;

  const status = CONNECTION[app.connection_status];
  const detail = (label: string, value: React.ReactNode) => (
    <div className="py-2.5 sm:grid sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-4 xl:grid-cols-[104px_minmax(0,1fr)] xl:gap-3"><dt className="text-sm text-fg-subtle">{label}</dt><dd className="mt-0.5 min-w-0 break-words text-sm sm:mt-0">{value}</dd></div>
  );
  return (
    <>
      <PageHeader title={app.application_name} breadcrumbs={[{ label: 'Applications', to: '/applications' }, { label: app.application_name }]} description={<span className="mt-1 block"><AppBadges app={app} /></span>}
        actions={canManage ? (
          <>
            {app.enabled
              ? <Button icon={<PlugZap className="h-4 w-4" />} onClick={testConnection} loading={busy === 'test'} disabled={!online || !!busy}>Test connection</Button>
              : <Button icon={<Power className="h-4 w-4" />} onClick={reconnect} loading={busy === 'reconnect'} disabled={!online || !!busy}>Reconnect</Button>}
            <Button variant="secondary" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)} disabled={!online || !!busy}>Edit</Button>
            {app.enabled && <Button variant="secondary" icon={<Power className="h-4 w-4" />} onClick={() => setConfirm('disconnect')} disabled={!online || !!busy}>Disconnect</Button>}
            <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirm('delete')} disabled={!online || !!busy} aria-label="Delete application" />
          </>
        ) : undefined} />
      {!canManage && <div className="mb-4"><Alert tone="info">You have read-only access to this application.</Alert></div>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="min-w-0 space-y-4 xl:col-span-2">
          <Panel title="Connection" description="Verified by sending a safe health and configuration request. No security tests are run.">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <ConnectionBadge status={app.connection_status} />
                <p className="mt-2 text-sm text-fg-muted">{app.connection_status === 'connected' ? 'The target responded and accepted the configuration.' : app.connection_status === 'not_verified' ? 'Run a connection test before using this application in an assessment.' : app.last_connection_error ?? status.label}</p>
              </div>
              <p className="shrink-0 text-xs text-fg-subtle">Last verified {formatDateTime(app.last_verified_at)}</p>
            </div>
            {result && (
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-fg-subtle">Result</dt><dd className="mt-0.5">{CONNECTION[result.status].label}</dd></div>
                <div><dt className="text-xs text-fg-subtle">Latency</dt><dd className="mt-0.5 tabular-nums">{result.latency_ms} ms</dd></div>
                <div><dt className="text-xs text-fg-subtle">Adapter</dt><dd className="mono mt-0.5">{result.adapter.adapter ?? '-'}</dd></div>
                <div><dt className="text-xs text-fg-subtle">Target</dt><dd className="mt-0.5">{result.target.model ?? '-'}{result.target.version ? ` v${result.target.version}` : ''}</dd></div>
              </dl>
            )}
          </Panel>
          {app.is_sample && <ControlsPanel app={app} canManage={canManage} onModeChange={(mode) => setApp({ ...app, target_mode: mode as Application['target_mode'] })} />}
        </div>
        <div className="min-w-0 space-y-4">
          <Panel title="Configuration">
            <dl className="divide-y divide-line">
              {detail('Type', APP_TYPE[app.application_type])}
              {detail('Supports tests for', app.capabilities.map((c) => APP_TYPE[c] ?? c).join(', '))}
              {detail('Adapter', <span className="mono">{app.adapter === 'sample_target' ? 'sample_target_v1' : 'openai_chat_v1'}</span>)}
              {detail('Endpoint', app.is_sample ? 'Internal sample target' : <span className="mono">{app.endpoint}</span>)}
              {detail('Model', `${app.model_name} (${app.provider})`)}
              {detail('Authentication', app.configuration.auth_method === 'bearer_env' ? <>Bearer from <span className="mono">{app.configuration.api_key_env}</span></> : app.configuration.auth_method === 'none' ? 'None' : 'Harness token (server-side)')}
              {detail('Credential', <Badge tone={app.credential_status === 'missing' ? 'fail' : 'neutral'}>{CREDENTIAL[app.credential_status]}</Badge>)}
              {detail('Timeout', `${app.configuration.timeout_seconds ?? 10} s`)}
              {detail('Owner', app.owner.name ?? '-')}
              {detail('Registered', formatDateTime(app.created_at))}
            </dl>
          </Panel>
          <Panel title="Scan history">
            {app.scan_count === 0
              ? <EmptyState title="No scans yet">Security assessments are added in the next build phase. Results will be listed here once real scans have run.</EmptyState>
              : <p className="text-sm">{app.scan_count} scan{app.scan_count === 1 ? '' : 's'}; last {formatDateTime(app.last_scan_at)}.</p>}
          </Panel>
        </div>
      </div>

      <EditDialog app={app} open={editing} onClose={() => setEditing(false)} onSaved={(a, reverify) => { setApp(a); setEditing(false); setResult(null); toast('success', reverify ? 'Saved. Run a connection test to verify the new settings.' : 'Saved.'); }} />
      <ConfirmDialog open={confirm === 'disconnect'} onClose={() => setConfirm(null)} onConfirm={disconnect} busy={busy === 'disconnect'} title="Disconnect this application?" confirmLabel="Disconnect"
        message="It stays registered with its history, but cannot be tested or scanned until you reconnect it." />
      <ConfirmDialog open={confirm === 'delete'} onClose={() => setConfirm(null)} onConfirm={remove} busy={busy === 'delete'} danger title="Delete this application?" confirmLabel="Delete application"
        message={app.scan_count > 0 ? 'This application has scan history, so the server will refuse to delete it. Disconnect it instead.' : 'This removes the registration permanently. The sample target itself is not affected.'} />
    </>
  );
}
