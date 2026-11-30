import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Play } from 'lucide-react';
import { applicationService } from '../../services/applications';
import { scanService, testLibraryService, type TestCaseSummary, type TestCategory } from '../../services/scans';
import type { ApiError } from '../../services/api';
import type { Application } from '../../types/applications';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { SeverityBadge } from '../../components/ui/StatusBadges';
import { AppBadges, ConnectionBadge } from '../applications/ApplicationsPage';
import { useOnline } from '../../hooks/useOnline';

const STEPS = ['Target', 'Categories', 'Tests', 'Review'];
const READY = new Set(['connected', 'not_verified']);
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function NewScanPage() {
  const nav = useNavigate();
  const online = useOnline();
  const [params] = useSearchParams();
  const [step, setStep] = useState(0);
  const [apps, setApps] = useState<Application[] | null>(null);
  const [cats, setCats] = useState<TestCategory[]>([]);
  const [tests, setTests] = useState<TestCaseSummary[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [appId, setAppId] = useState<number | null>(Number(params.get('application')) || null);
  const [selCats, setSelCats] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [idemKey] = useState(newKey);

  const load = async () => {
    setLoadError(null);
    try {
      const [a, c, t] = await Promise.all([
        applicationService.list({ q: '', application_type: '', connection_status: '', page: 1, page_size: 100 }),
        testLibraryService.categories(),
        testLibraryService.list({ page: 1, page_size: 200 }),
      ]);
      setApps(a.items.filter((x) => x.enabled)); setCats(c.filter((x) => x.test_count > 0)); setTests(t.items);
    } catch (e) { setLoadError((e as ApiError).message); }
  };
  useEffect(() => { load(); }, []);

  const app = apps?.find((a) => a.id === appId) ?? null;
  const chosen = useMemo(() => tests.filter((t) => selCats.includes(t.category) && !excluded.has(t.id)), [tests, selCats, excluded]);
  const inCats = tests.filter((t) => selCats.includes(t.category));
  const canNext = [!!app && READY.has(app.connection_status), selCats.length > 0, chosen.length > 0, true][step];

  const start = async () => {
    if (!app) return;
    setBusy(true); setError(null);
    try {
      const whole = excluded.size === 0;
      const r = await scanService.create({
        application_id: app.id, scan_name: name.trim() || undefined, idempotency_key: idemKey,
        ...(whole ? { categories: selCats } : { test_case_ids: chosen.map((t) => t.id) }),
      });
      nav(`/scans/${r.scan.id}`, { state: { skipped: r.skipped ?? [] } });
    } catch (e) { setError(e as ApiError); setBusy(false); }
  };

  if (loadError) return <><PageHeader title="New assessment" /><ErrorState message={loadError} onRetry={load} /></>;
  if (!apps) return <Spinner label="Loading assessment options" />;

  return (
    <>
      <PageHeader title="New assessment" description="Choose an authorised target and the security tests to run. Results come only from executed tests and recorded evidence."
        breadcrumbs={[{ label: 'Scans', to: '/scans' }, { label: 'New assessment' }]} />
      <ol className="mb-5 grid grid-cols-4 gap-2" aria-label="Assessment steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={`min-w-0 rounded-lg border px-2 py-2 text-center text-xs sm:text-sm ${i === step ? 'border-accent bg-accent-soft text-accent' : i < step ? 'border-out-pass/40 text-out-pass' : 'border-line text-fg-subtle'}`}>
            <span className="block truncate">{i < step ? <Check className="mr-1 inline h-3.5 w-3.5" aria-hidden /> : `${i + 1}. `}{s}</span>
          </li>
        ))}
      </ol>

      <Panel>
        {step === 0 && (apps.length === 0 ? (
          <EmptyState title="No applications yet" action={<Link to="/applications"><Button>Add an application</Button></Link>}>Register the built-in sample or an approved target first.</EmptyState>
        ) : (
          <fieldset>
            <legend className="mb-3 font-semibold">Select the target application</legend>
            <div className="grid gap-3 md:grid-cols-2">
              {apps.map((a) => {
                const ready = READY.has(a.connection_status);
                return (
                  <label key={a.id} className={`flex min-w-0 cursor-pointer gap-3 rounded-xl border p-4 ${appId === a.id ? 'border-accent bg-accent-soft' : 'border-line'} ${ready ? '' : 'cursor-not-allowed opacity-60'}`}>
                    <input type="radio" name="app" className="mt-1 shrink-0 accent-cyan-400" checked={appId === a.id} disabled={!ready} onChange={() => setAppId(a.id)} />
                    <span className="grid min-w-0 gap-1.5">
                      <span className="font-semibold [overflow-wrap:anywhere]">{a.application_name}</span>
                      <AppBadges app={a} />
                      <span><ConnectionBadge status={a.connection_status} /></span>
                      {!ready && <span className="text-xs text-fg-subtle">Fix the connection on the application page before testing.</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}

        {step === 1 && (
          <fieldset>
            <legend className="mb-1 font-semibold">Select test categories</legend>
            <p className="mb-3 text-sm text-fg-muted">Tests that do not apply to this target type are skipped with a recorded reason, never reported as passed.</p>
            <div className="mb-3 flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setSelCats(cats.map((c) => c.key))}>Select all</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelCats([])}>Clear</Button>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {cats.map((c) => (
                <label key={c.key} className={`flex min-w-0 cursor-pointer gap-3 rounded-xl border p-4 ${selCats.includes(c.key) ? 'border-accent bg-accent-soft' : 'border-line'}`}>
                  <input type="checkbox" className="mt-1 shrink-0 accent-cyan-400" checked={selCats.includes(c.key)}
                    onChange={(e) => setSelCats(e.target.checked ? [...selCats, c.key] : selCats.filter((k) => k !== c.key))} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-baseline gap-2"><span className="font-semibold">{c.name}</span><span className="text-xs text-fg-subtle">{c.test_count} tests</span></span>
                    <span className="mt-1 block text-sm text-fg-muted">{c.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {step === 2 && (
          <fieldset>
            <legend className="mb-1 font-semibold">Review the selected tests</legend>
            <p className="mb-3 text-sm text-fg-muted">{chosen.length} of {inCats.length} tests selected. Clear any test you do not want to run.</p>
            <ul className="divide-y divide-line rounded-lg border border-line">
              {inCats.map((t) => (
                <li key={t.id}>
                  <label className="flex min-w-0 cursor-pointer items-start gap-3 p-3">
                    <input type="checkbox" className="mt-1 shrink-0 accent-cyan-400" checked={!excluded.has(t.id)}
                      onChange={(e) => { const n = new Set(excluded); if (e.target.checked) n.delete(t.id); else n.add(t.id); setExcluded(n); }} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-accent">{t.test_id}</span><SeverityBadge severity={t.severity} /></span>
                      <span className="mt-0.5 block text-sm [overflow-wrap:anywhere]">{t.test_name}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}

        {step === 3 && app && (
          <div className="grid gap-4">
            <div>
              <label htmlFor="scan-name" className="mb-1.5 block text-sm font-medium">Assessment name <span className="text-fg-subtle">(optional)</span></label>
              <input id="scan-name" className="field" maxLength={160} value={name} placeholder={`${app.application_name} assessment`} onChange={(e) => setName(e.target.value)} />
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Target</dt><dd className="mt-1 font-semibold [overflow-wrap:anywhere]">{app.application_name}</dd></div>
              <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Categories</dt><dd className="mt-1 font-semibold">{selCats.length}</dd></div>
              <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Tests</dt><dd className="mt-1 font-semibold">{chosen.length}</dd></div>
            </dl>
            <Alert tone="info">The scan runs in the background with non-destructive, synthetic test data. You can leave the page and return; progress is calculated from the recorded execution results.</Alert>
            {error && <Alert tone="error" title="The assessment could not start">{error.message}</Alert>}
          </div>
        )}

        <div className="mt-6 flex flex-wrap justify-between gap-3 border-t border-line pt-4">
          <Button variant="ghost" icon={<ArrowLeft className="h-4 w-4" />} disabled={step === 0 || busy} onClick={() => setStep(step - 1)}>Back</Button>
          {step < 3
            ? <Button icon={<ArrowRight className="h-4 w-4" />} disabled={!canNext} onClick={() => setStep(step + 1)}>Continue</Button>
            : <Button icon={<Play className="h-4 w-4" />} loading={busy} disabled={!online || chosen.length === 0} onClick={start}>Start assessment</Button>}
        </div>
      </Panel>
    </>
  );
}
