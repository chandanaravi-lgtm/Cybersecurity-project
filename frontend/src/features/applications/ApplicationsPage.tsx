import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppWindow, FlaskConical, Plus, Search } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { applicationService, type AppQuery } from '../../services/applications';
import type { ApiError } from '../../services/api';
import type { Page } from '../../types';
import type { Application } from '../../types/applications';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { useOnline } from '../../hooks/useOnline';
import { APP_TYPE, CONNECTION, MODE } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';
import { SampleAppDialog } from './SampleAppDialog';

export function AppBadges({ app }: { app: Application }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <Badge>{APP_TYPE[app.application_type]}</Badge>
      {app.is_sample ? <Badge tone="ai">Built-in sample</Badge> : <Badge>Custom target</Badge>}
      {app.is_sample && app.target_mode && <Badge tone={MODE[app.target_mode]?.tone}>{MODE[app.target_mode]?.label}</Badge>}
    </span>
  );
}

export function ConnectionBadge({ status }: { status: Application['connection_status'] }) {
  const c = CONNECTION[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={c.tone}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />{c.label}</Badge>;
}

export function ApplicationsPage() {
  const { can } = useAuth();
  const online = useOnline();
  const canWrite = can('applications:write');
  const showOwner = can('applications:manage_all') || can('applications:read_all');
  const [query, setQuery] = useState<AppQuery>({ q: '', application_type: '', connection_status: '', page: 1, page_size: 10 });
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Page<Application> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sampleOpen, setSampleOpen] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try { setData(await applicationService.list(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery((q) => (q.q === search ? q : { ...q, q: search, page: 1 })), 300);
    return () => window.clearTimeout(t);
  }, [search]);
  const filtered = !!(query.q || query.application_type || query.connection_status);

  const actions = canWrite ? (
    <>
      <Button variant="secondary" icon={<FlaskConical className="h-4 w-4" />} onClick={() => setSampleOpen(true)} disabled={!online}>Use built-in sample</Button>
      <Link to="/applications/new" aria-disabled={!online} tabIndex={online ? undefined : -1} className={online ? '' : 'pointer-events-none opacity-50'}>
        <Button icon={<Plus className="h-4 w-4" />} disabled={!online}>Add application</Button>
      </Link>
    </>
  ) : undefined;

  return (
    <>
      <PageHeader title="Applications" description="Controlled LLM, RAG and agent applications registered for security assessment." actions={actions} />
      <div className="mb-4"><Alert tone="info">Only the built-in sample application and targets an administrator has explicitly approved can be registered and tested.</Alert></div>
      <Panel>
        <div className="mb-4 grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <div className="relative">
            <label htmlFor="app-search" className="sr-only">Search applications</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <input id="app-search" className="field pl-9" placeholder="Search name or description" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Filter by type" className="field" value={query.application_type} onChange={(e) => setQuery({ ...query, application_type: e.target.value as AppQuery['application_type'], page: 1 })}>
            <option value="">All types</option><option value="llm">LLM</option><option value="rag">RAG</option><option value="agent">AI agent</option>
          </select>
          <select aria-label="Filter by connection status" className="field" value={query.connection_status} onChange={(e) => setQuery({ ...query, connection_status: e.target.value, page: 1 })}>
            <option value="">All connection states</option>
            {Object.entries(CONNECTION).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        {filtered && <Button variant="ghost" size="sm" className="mb-3" onClick={() => { setSearch(''); setQuery({ ...query, q: '', application_type: '', connection_status: '', page: 1 }); }}>Reset filters</Button>}

        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading applications" /> : data.items.length === 0 ? (
          filtered ? <EmptyState title="No applications match these filters">Change the search or filters.</EmptyState> : (
            <EmptyState title="No applications yet" icon={<AppWindow className="h-5 w-5" />}
              action={canWrite ? <div className="flex flex-wrap justify-center gap-2">{actions}</div> : undefined}>
              {canWrite ? 'Register the built-in sample application to run your first assessment, or add an authorised controlled target.' : 'No applications have been registered yet.'}
            </EmptyState>
          )
        ) : (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase tracking-wide text-fg-subtle">
                  <tr><th scope="col" className="py-2.5 pr-3 font-medium">Application</th><th scope="col" className="px-3 font-medium">Connection</th><th scope="col" className="px-3 font-medium">Last verified</th>
                    {showOwner && <th scope="col" className="px-3 font-medium">Owner</th>}<th scope="col" className="pl-3 text-right font-medium">Scans</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.items.map((a) => (
                    <tr key={a.id} className="hover:bg-ink-750/50">
                      <td className="py-3 pr-3"><Link to={`/applications/${a.id}`} className="font-medium text-fg hover:text-accent">{a.application_name}</Link><div className="mt-1"><AppBadges app={a} /></div></td>
                      <td className="px-3"><ConnectionBadge status={a.connection_status} /></td>
                      <td className="px-3 text-fg-muted">{formatDateTime(a.last_verified_at)}</td>
                      {showOwner && <td className="px-3 text-fg-muted">{a.owner.name}</td>}
                      <td className="pl-3 text-right tabular-nums text-fg-muted">{a.scan_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="space-y-3 lg:hidden">
              {data.items.map((a) => (
                <li key={a.id}>
                  <Link to={`/applications/${a.id}`} className="block rounded-lg border border-line bg-ink-850 p-3.5 hover:border-accent/40">
                    <div className="flex items-start justify-between gap-2"><p className="min-w-0 break-words font-medium">{a.application_name}</p><ConnectionBadge status={a.connection_status} /></div>
                    <div className="mt-2"><AppBadges app={a} /></div>
                    <p className="mt-2 text-xs text-fg-subtle">Verified {formatDateTime(a.last_verified_at)} · {a.scan_count} scan{a.scan_count === 1 ? '' : 's'}{showOwner ? ` · ${a.owner.name}` : ''}</p>
                  </Link>
                </li>
              ))}
            </ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(page) => setQuery({ ...query, page })} />
          </>
        )}
      </Panel>
      <SampleAppDialog open={sampleOpen} onClose={() => setSampleOpen(false)} />
    </>
  );
}
