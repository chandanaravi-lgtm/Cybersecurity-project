import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppWindow, CheckCircle2, CircleDashed, FlaskConical, ScrollText, Users } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { adminService, authService, healthService, userService } from '../../services';
import { applicationService, providerService } from '../../services/applications';
import type { Application, Provider } from '../../types/applications';
import { SampleAppDialog } from '../applications/SampleAppDialog';
import { ConnectionBadge } from '../applications/ApplicationsPage';
import type { ApiError } from '../../services/api';
import { AssessmentSummary } from './AssessmentSummary';
import type { AuditEvent, Readiness } from '../../types';
import { ROLE_LABELS } from '../../types';
import { PageHeader } from '../../components/ui/PageHeader';
import { Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { CURRENT_PHASE } from '../../app/navigation';
import { formatDateTime } from '../../utils/validation';

const COMPONENT_LABELS: Record<string, string> = { database: 'Database', sample_target: 'Controlled sample target', scan_worker: 'Scan worker' };

function ReadinessPanel() {
  const [data, setData] = useState<Readiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await healthService.ready()); } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const tone = (s: string) => (s === 'ok' ? 'pass' : s === 'not_configured' ? 'neutral' : 'fail') as 'pass' | 'neutral' | 'fail';
  const text = (s: string) => (s === 'ok' ? 'Available' : s === 'not_configured' ? 'Not configured yet' : 'Unavailable');
  return (
    <Panel title="Platform status" description="Live readiness reported by the backend." actions={<Button variant="ghost" size="sm" onClick={load}>Refresh</Button>}>
      {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Checking services" /> : (
        <ul className="divide-y divide-line">
          {Object.entries(data.components).map(([k, v]) => (
            <li key={k} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span>{COMPONENT_LABELS[k] ?? k}</span>
              <Badge tone={tone(v)}>{text(v)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const TESTER_STEPS = [
  { label: 'Select the built-in controlled sample application', phase: 2 },
  { label: 'Verify the target connection', phase: 2 },
  { label: 'Choose safe security test categories', phase: 3 },
  { label: 'Run a security assessment and watch real progress', phase: 3 },
  { label: 'Inspect findings and evidence', phase: 5 },
  { label: 'Generate a report and compare a retest', phase: 5 },
];
const REVIEWER_STEPS = [
  { label: 'Open the review queue', phase: 5 },
  { label: 'Inspect evidence and detection reasoning', phase: 5 },
  { label: 'Confirm, adjust or dismiss with a recorded justification', phase: 5 },
];

function GuidedPath({ steps, title }: { steps: { label: string; phase: number }[]; title: string }) {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const dismiss = async () => {
    setBusy(true);
    try { setUser(await authService.updateProfile({ onboarding_completed: !user?.onboarding_completed })); }
    catch (e) { toast('error', (e as ApiError).message); }
    finally { setBusy(false); }
  };
  if (user?.onboarding_completed) {
    return <div className="text-right"><Button variant="ghost" size="sm" onClick={dismiss} loading={busy}>Show getting-started guide</Button></div>;
  }
  return (
    <Panel title={title} description="Every step uses the controlled sample application and simulated data only." actions={<Button variant="ghost" size="sm" onClick={dismiss} loading={busy}>Hide guide</Button>}>
      <ol className="space-y-2.5">
        {steps.map((s, i) => {
          const ready = s.phase <= CURRENT_PHASE;
          return (
            <li key={s.label} className="flex items-start gap-3 text-sm">
              {ready ? <CheckCircle2 className="mt-0.5 h-4 w-4 text-out-pass" aria-hidden /> : <CircleDashed className="mt-0.5 h-4 w-4 text-fg-subtle" aria-hidden />}
              <span className="min-w-0 flex-1"><span className="text-fg-subtle">{i + 1}.</span> {s.label}</span>
              {!ready && <Badge>Phase {s.phase}</Badge>}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function ApplicationsSummary({ canWrite }: { canWrite: boolean }) {
  const [apps, setApps] = useState<{ items: Application[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try { const r = await applicationService.list({ page_size: 4 }); setApps({ items: r.items, total: r.total }); } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  return (
    <Panel title="Applications" description="Registered targets from stored records." actions={<Link to="/applications" className="text-sm text-accent hover:underline">View all</Link>}>
      {error ? <ErrorState message={error} onRetry={load} /> : !apps ? <Spinner /> : apps.total === 0 ? (
        <EmptyState title="No applications registered" icon={<AppWindow className="h-5 w-5" />}
          action={canWrite ? <Button icon={<FlaskConical className="h-4 w-4" />} onClick={() => setOpen(true)}>Use built-in sample application</Button> : undefined}>
          Start with the controlled sample application. It needs no API key and uses only simulated data.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {apps.items.map((a) => (
            <li key={a.id} className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <Link to={`/applications/${a.id}`} className="min-w-0 truncate text-sm font-medium hover:text-accent">{a.application_name}</Link>
              <ConnectionBadge status={a.connection_status} />
            </li>
          ))}
          {apps.total > apps.items.length && <li className="pt-2.5 text-xs text-fg-subtle">and {apps.total - apps.items.length} more</li>}
        </ul>
      )}
      <SampleAppDialog open={open} onClose={() => { setOpen(false); load(); }} />
    </Panel>
  );
}

function ConfigurationSummary() {
  const [data, setData] = useState<{ apps: Application[]; total: number; providers: Provider[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const [a, p] = await Promise.all([applicationService.list({ page_size: 100 }), providerService.list()]);
      setData({ apps: a.items, total: a.total, providers: p });
    } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const connected = data?.apps.filter((a) => a.connection_status === 'connected').length ?? 0;
  return (
    <Panel title="Configuration status" description="Applications and model providers from stored records." className="lg:col-span-2"
      actions={<><Link to="/applications" className="text-sm text-accent hover:underline">Applications</Link><Link to="/admin/providers" className="text-sm text-accent hover:underline">Providers</Link></>}>
      {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner /> : (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">Applications</dt><dd className="mt-1 text-2xl font-semibold">{data.total}</dd></div>
          <div className="rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">Connected</dt><dd className="mt-1 text-2xl font-semibold">{connected}</dd></div>
          <div className="rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">Providers enabled</dt><dd className="mt-1 text-2xl font-semibold">{data.providers.filter((p) => p.enabled).length}</dd></div>
          <div className="rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">Missing key references</dt><dd className="mt-1 text-2xl font-semibold">{data.providers.filter((p) => p.credential_status === 'missing').length}</dd></div>
        </dl>
      )}
    </Panel>
  );
}

function AdminOverview() {
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof userService.summary>> | null>(null);
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, a] = await Promise.all([userService.summary(), adminService.auditLogs({ page_size: 6 })]);
      setSummary(s);
      setEvents(a.items);
    } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <Panel><ErrorState message={error} onRetry={load} /></Panel>;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Panel title="Accounts" description="From stored user records." actions={<Link to="/admin/users" className="text-sm text-accent hover:underline">Manage users</Link>} className="lg:col-span-1">
        {!summary ? <Spinner /> : (
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">Total</dt><dd className="mt-1 text-2xl font-semibold">{summary.total}</dd></div>
            <div className="rounded-lg border border-line bg-ink-850 p-3"><dt className="text-xs text-fg-subtle">Active</dt><dd className="mt-1 text-2xl font-semibold">{summary.by_status.active ?? 0}</dd></div>
            {(['administrator', 'security_tester', 'security_reviewer'] as const).map((r) => (
              <div key={r} className="col-span-2 flex items-center justify-between text-sm"><dt className="text-fg-muted">{ROLE_LABELS[r]}</dt><dd className="font-medium">{summary.by_role[r] ?? 0}</dd></div>
            ))}
          </dl>
        )}
      </Panel>
      <Panel title="Recent activity" description="Latest audit events." actions={<Link to="/admin/audit" className="text-sm text-accent hover:underline">Open audit log</Link>} className="lg:col-span-2">
        {!events ? <Spinner /> : events.length === 0 ? <EmptyState title="No events recorded yet" icon={<ScrollText className="h-5 w-5" />} /> : (
          <ul className="divide-y divide-line">
            {events.map((e) => (
              <li key={e.id} className="flex flex-col gap-1 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0 truncate">{e.message}</span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-fg-subtle">{e.outcome === 'failure' && <Badge tone="fail">Failure</Badge>}{formatDateTime(e.timestamp)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <div className="lg:col-span-1"><ReadinessPanel /></div>
      <div className="lg:col-span-2"><AssessmentSummary /></div>
      <ConfigurationSummary />
    </div>
  );
}

export function OverviewPage() {
  const { user, can } = useAuth();
  if (!user) return null;
  const first = user.name.split(' ')[0];
  if (user.role === 'administrator') {
    return (<><PageHeader title="Admin overview" description={`Welcome back, ${first}. Manage accounts, roles, configuration and audit visibility.`} actions={<Link to="/admin/users"><Button icon={<Users className="h-4 w-4" />}>Manage users</Button></Link>} /><AdminOverview /></>);
  }
  if (user.role === 'security_reviewer') {
    return (
      <>
        <PageHeader title="Review overview" description={`Welcome back, ${first}. Inspect assessment results now; findings that need your decision will appear in the review queue.`} />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2"><GuidedPath title="How review works" steps={REVIEWER_STEPS} /><AssessmentSummary /></div>
          <ReadinessPanel />
        </div>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Overview" description={`Welcome back, ${first}. Assess the security of controlled LLM, RAG and agent applications.`} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2"><GuidedPath title="Getting started" steps={TESTER_STEPS} /><ApplicationsSummary canWrite={can('applications:write')} /><AssessmentSummary /></div>
        <ReadinessPanel />
      </div>
    </>
  );
}
