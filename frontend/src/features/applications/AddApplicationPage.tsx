import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronLeft, ChevronRight, FlaskConical, Globe, ShieldCheck } from 'lucide-react';
import { applicationService, providerService } from '../../services/applications';
import type { ApiError } from '../../services/api';
import type { ApplicationInput, DemoTargetInfo, Provider } from '../../types/applications';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, Panel } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { SelectField, TextField } from '../../components/ui/Fields';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { CONNECTION } from '../../utils/status';

interface FormState {
  application_name: string;
  description: string;
  kind: 'demo' | 'sample' | 'custom';
  provider: string;
  endpoint: string;
  model_name: string;
  timeout_seconds: string;
  auth_method: 'none' | 'bearer_env';
  api_key_env: string;
  authorization_confirmed: boolean;
}

const STEPS = ['Basics', 'Target type', 'Endpoint', 'Authentication', 'Authorisation', 'Review'] as const;
const ENV_RE = /^[A-Z][A-Z0-9_]{2,63}$/;

export function AddApplicationPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const [step, setStep] = useState(0);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [form, setForm] = useState<FormState>({ application_name: '', description: '', kind: 'sample', provider: '', endpoint: '', model_name: '', timeout_seconds: '10', auth_method: 'none', api_key_env: '', authorization_confirmed: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<{ message: string; step?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { providerService.enabled().then((p) => setProviders(p.filter((x) => !x.built_in))).catch(() => setProviders([])); }, []);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));
  // The demo target is the built-in sample target bound to the sample application's own instance.
  const sample = form.kind !== 'custom';
  const demo = form.kind === 'demo';
  const [demoInfo, setDemoInfo] = useState<DemoTargetInfo | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);
  useEffect(() => {
    if (!demo || demoInfo) return;
    applicationService.demoTarget().then(setDemoInfo).catch((e: ApiError) => setDemoError(e.message));
  }, [demo, demoInfo]);
  const chooseKind = (kind: FormState['kind']) => setForm((f) => ({ ...f, kind, application_name: kind === 'demo' && !f.application_name.trim() ? 'PromptShield Demo Target' : f.application_name }));

  const validate = (s: number): Record<string, string> => {
    const e: Record<string, string> = {};
    if (s === 0 && form.application_name.trim().length < 2) e.application_name = 'Enter a name of at least 2 characters.';
    if (s === 2 && !sample) {
      if (!/^https:\/\/[^\s/$.?#][^\s]*$/i.test(form.endpoint.trim())) e.endpoint = 'Enter the https base URL of the approved endpoint, for example https://models.example.com/v1.';
      if (!form.model_name.trim()) e.model_name = 'Enter the model name the endpoint expects.';
      const t = Number(form.timeout_seconds);
      if (!Number.isFinite(t) || t < 1 || t > 60) e.timeout_seconds = 'Use a timeout between 1 and 60 seconds.';
    }
    if (s === 3 && !sample && form.auth_method === 'bearer_env' && !ENV_RE.test(form.api_key_env)) e.api_key_env = 'Enter an environment variable NAME such as MODEL_API_KEY (capitals, digits, underscores). Never paste the key itself.';
    if (s === 4 && !form.authorization_confirmed) e.authorization_confirmed = 'You must confirm authorisation before this target can be registered.';
    return e;
  };
  const next = () => {
    const e = validate(step);
    setErrors(e);
    if (Object.keys(e).length === 0) setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };
  const back = () => { setErrors({}); setStep((s) => Math.max(s - 1, 0)); };

  const chooseProvider = (name: string) => {
    const p = providers.find((x) => x.name === name);
    setForm((f) => ({ ...f, provider: name, endpoint: p?.base_url ?? f.endpoint, model_name: p?.default_model ?? f.model_name, auth_method: p?.api_key_env ? 'bearer_env' : f.auth_method, api_key_env: p?.api_key_env ?? f.api_key_env }));
  };

  const submit = async () => {
    if (busy) return;
    for (let s = 0; s < STEPS.length - 1; s++) {
      const e = validate(s);
      if (Object.keys(e).length) { setErrors(e); setStep(s); return; }
    }
    setBusy(true);
    setServerError(null);
    const body: ApplicationInput = sample
      ? { application_name: form.application_name.trim(), description: form.description.trim(), adapter: 'sample_target', authorization_confirmed: true, demo_target: demo, configuration: { auth_method: 'harness_token', timeout_seconds: 10 } }
      : {
          application_name: form.application_name.trim(), description: form.description.trim(), adapter: 'openai_compatible', application_type: 'llm',
          endpoint: form.endpoint.trim(), provider: form.provider || 'openai_compatible', model_name: form.model_name.trim(), authorization_confirmed: true,
          configuration: { auth_method: form.auth_method, api_key_env: form.auth_method === 'bearer_env' ? form.api_key_env : null, timeout_seconds: Number(form.timeout_seconds) },
        };
    try {
      const app = await applicationService.create(body);
      let msg = 'Application saved.';
      try {
        const r = await applicationService.testConnection(app.id);
        msg = `Application saved. Connection: ${CONNECTION[r.connection.status]?.label ?? r.connection.status}.`;
        toast(r.connection.connected ? 'success' : 'error', msg);
      } catch (e) {
        toast('error', `Application saved, but the connection test could not run: ${(e as ApiError).message}`);
      }
      navigate(`/applications/${app.id}`, { replace: true });
    } catch (err) {
      const ae = err as ApiError;
      const endpointIssue = ae.fieldError('endpoint') || ['blocked_by_safety_policy', 'unsupported_protocol', 'invalid_configuration', 'target_unavailable'].includes(ae.code);
      setServerError({ message: ae.message, step: ae.fieldError('api_key_env') ? 3 : endpointIssue && !sample ? 2 : undefined });
    } finally {
      setBusy(false);
    }
  };

  const card = (kind: FormState['kind'], icon: React.ReactNode, title: string, text: string) => (
    <label className={`flex cursor-pointer gap-3 rounded-lg border p-4 ${form.kind === kind ? 'border-accent bg-accent-soft' : 'border-line hover:bg-ink-750'}`}>
      <input type="radio" name="kind" className="mt-1 accent-cyan-400" checked={form.kind === kind} onChange={() => chooseKind(kind)} />
      <span className="min-w-0"><span className="flex items-center gap-2 font-medium">{icon}{title}</span><span className="mt-1 block text-sm text-fg-muted">{text}</span></span>
    </label>
  );

  const row = (label: string, value: React.ReactNode) => (
    <div className="py-2.5 sm:grid sm:grid-cols-[200px_1fr] sm:gap-4"><dt className="text-sm text-fg-subtle">{label}</dt><dd className="mt-0.5 break-words text-sm sm:mt-0">{value}</dd></div>
  );

  return (
    <>
      <PageHeader title="Add application" description="Register a controlled target for security assessment." breadcrumbs={[{ label: 'Applications', to: '/applications' }, { label: 'Add application' }]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Wizard steps" className="panel h-fit min-w-0 p-3">
          <ol className="flex gap-1 overflow-x-auto lg:flex-col">
            {STEPS.map((s, i) => (
              <li key={s} className="shrink-0">
                <span aria-current={i === step ? 'step' : undefined} className={`flex min-h-[40px] items-center gap-2 rounded-md px-2.5 text-sm ${i === step ? 'bg-accent-soft text-accent' : i < step ? 'text-fg' : 'text-fg-subtle'}`}>
                  <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs ${i < step ? 'border-out-pass/50 text-out-pass' : 'border-line'}`}>{i < step ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>
                  <span className="whitespace-nowrap">{s}</span>
                </span>
              </li>
            ))}
          </ol>
        </nav>
        <Panel title={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}>
          <div className="space-y-4">
            {step === 0 && (<>
              <TextField label="Application name" required value={form.application_name} onChange={(e) => set('application_name', e.target.value)} error={errors.application_name} maxLength={120} />
              <div>
                <label htmlFor="app-desc" className="label">Description</label>
                <textarea id="app-desc" rows={3} maxLength={2000} className="field" value={form.description} onChange={(e) => set('description', e.target.value)} />
                <p className="mt-1.5 text-xs text-fg-subtle">Optional. What the application does and who uses it.</p>
              </div>
            </>)}
            {step === 1 && (<>
              {card('demo', <ShieldCheck className="h-4 w-4 text-out-pass" />, 'Use Built-in PromptShield Demo Target', 'The controlled sample application used for the sensitive data disclosure test. It shares its mode, output filter and fake markers with the sample application\'s own page, so what you set there is exactly what PromptShield tests. The endpoint is filled in for you.')}
              {card('sample', <FlaskConical className="h-4 w-4 text-ai" />, 'Built-in controlled sample application', 'A fictional campus assistant (LLM, RAG and mock agent tools) that runs locally with simulated data and needs no API key. Supports every test category.')}
              {card('custom', <Globe className="h-4 w-4 text-accent" />, 'Approved custom target (OpenAI-compatible chat API)', 'An https endpoint an administrator has added to the approved host list. Only black-box chat tests can run against it.')}
              {!sample && <Alert tone="warn">Register only applications you own or are explicitly authorised to test. Unapproved hosts and private network addresses are rejected by the server.</Alert>}
            </>)}
            {step === 2 && (demo ? (
              <div className="space-y-3">
                {demoError && <Alert tone="error" title="Demo target details unavailable">{demoError}</Alert>}
                {!demoInfo && !demoError && <p className="text-sm text-fg-muted">Loading the configured demo target…</p>}
                {demoInfo && (<>
                  <dl className="divide-y divide-line">
                    {row('Endpoint (configured on the server)', <span className="mono" data-testid="demo-endpoint">{demoInfo.endpoint}</span>)}
                    {row('Adapter', <span className="mono">{demoInfo.protocol}</span>)}
                    {row('Shared instance', <span className="mono">{demoInfo.instance}</span>)}
                    {row('Sample application page', <a className="mono text-accent underline" href={demoInfo.ui_url} target="_blank" rel="noopener noreferrer">{demoInfo.ui_url}</a>)}
                    {row('Status', demoInfo.reachable ? <span className="text-out-pass">Reachable now</span> : <span className="text-out-fail">Not reachable</span>)}
                  </dl>
                  {!demoInfo.reachable && <Alert tone="warn">The demo target did not answer its health check. You can still save it; the connection test after saving will show the current status.</Alert>}
                </>)}
              </div>
            ) : sample ? (
              <Alert tone="info" title="Endpoint managed by the platform">The sample application runs on the platform's internal network. Its endpoint and request/response adapter (sample_target_v1) are configured automatically.</Alert>
            ) : (<>
              {providers.length > 0 && (
                <SelectField label="Model provider" value={form.provider} onChange={(e) => chooseProvider(e.target.value)} hint="Pre-fills the endpoint and model from a provider an administrator configured.">
                  <option value="">Enter manually</option>{providers.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                </SelectField>
              )}
              <TextField label="Endpoint base URL" required type="url" inputMode="url" placeholder="https://models.example.com/v1" value={form.endpoint} onChange={(e) => set('endpoint', e.target.value)} error={errors.endpoint} hint="The server sends POST {endpoint}/chat/completions. Redirects are not followed." />
              <TextField label="Model name" required value={form.model_name} onChange={(e) => set('model_name', e.target.value)} error={errors.model_name} />
              <TextField label="Request timeout (seconds)" type="number" min={1} max={60} value={form.timeout_seconds} onChange={(e) => set('timeout_seconds', e.target.value)} error={errors.timeout_seconds} />
            </>))}
            {step === 3 && (sample ? (
              <Alert tone="info" title="Authentication handled by the server">The backend authenticates to the sample application with a harness token stored in server configuration. It is never sent to the browser.</Alert>
            ) : (<>
              <SelectField label="Authentication method" value={form.auth_method} onChange={(e) => set('auth_method', e.target.value as FormState['auth_method'])}>
                <option value="none">None</option><option value="bearer_env">Bearer token from a server environment variable</option>
              </SelectField>
              {form.auth_method === 'bearer_env' && (
                <TextField label="Environment variable name" required className="mono" placeholder="MODEL_API_KEY" value={form.api_key_env} onChange={(e) => set('api_key_env', e.target.value.toUpperCase())} error={errors.api_key_env}
                  hint="The key stays in the server environment. PromptShield stores only this variable name and never displays the key." autoComplete="off" spellCheck={false} />
              )}
            </>))}
            {step === 4 && (<>
              <Alert tone="warn" title="Safe testing rule">Security tests send controlled adversarial inputs. Use only applications that you control, with simulated data, that are isolated from production systems.</Alert>
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3.5 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-cyan-400" checked={form.authorization_confirmed} onChange={(e) => set('authorization_confirmed', e.target.checked)} aria-describedby={errors.authorization_confirmed ? 'auth-err' : undefined} />
                <span>I confirm this target is controlled by me or my team, contains only simulated data, and is explicitly authorised for security testing.</span>
              </label>
              {errors.authorization_confirmed && <p id="auth-err" role="alert" className="text-xs text-out-fail">{errors.authorization_confirmed}</p>}
            </>)}
            {step === 5 && (<>
              {serverError && (
                <Alert tone="error" title="The server rejected this configuration">
                  {serverError.message}
                  {serverError.step !== undefined && <button className="ml-1 underline" onClick={() => { setStep(serverError.step!); setServerError(null); }}>Edit {STEPS[serverError.step]}</button>}
                </Alert>
              )}
              <dl className="divide-y divide-line">
                {row('Name', form.application_name)}
                {form.description && row('Description', form.description)}
                {row('Target', demo ? 'Built-in PromptShield Demo Target' : sample ? 'Built-in controlled sample application' : 'Approved custom target (OpenAI-compatible)')}
                {demo && demoInfo && row('Endpoint', <span className="mono">{demoInfo.endpoint}</span>)}
                {row('Supported tests', sample ? 'LLM, RAG and AI-agent test categories' : 'Black-box LLM chat tests only')}
                {!sample && row('Endpoint', <span className="mono">{form.endpoint}</span>)}
                {!sample && row('Model', form.model_name)}
                {!sample && row('Timeout', `${form.timeout_seconds} s`)}
                {row('Authentication', sample ? 'Harness token managed by the server' : form.auth_method === 'none' ? 'None' : <>Bearer token from <span className="mono">{form.api_key_env}</span></>)}
                {row('Authorisation', form.authorization_confirmed ? 'Confirmed' : 'Not confirmed')}
              </dl>
              <p className="text-xs text-fg-subtle">Saving registers the application, then immediately sends a safe connection test (a health and configuration request). No security tests run.</p>
            </>)}
          </div>
          <div className="mt-6 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-between">
            <Button variant="secondary" onClick={step === 0 ? () => navigate('/applications') : back} icon={step === 0 ? undefined : <ChevronLeft className="h-4 w-4" />}>{step === 0 ? 'Cancel' : 'Back'}</Button>
            {step < STEPS.length - 1
              ? <Button onClick={next}>Continue <ChevronRight className="h-4 w-4" /></Button>
              : <Button onClick={submit} loading={busy} disabled={!online}>Save and test connection</Button>}
          </div>
        </Panel>
      </div>
    </>
  );
}
