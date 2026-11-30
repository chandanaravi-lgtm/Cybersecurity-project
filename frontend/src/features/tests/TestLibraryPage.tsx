import { useCallback, useEffect, useState } from 'react';
import { Library, Search, Upload } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { testLibraryService, type TestCaseSummary, type TestCategory } from '../../services/scans';
import type { ApiError } from '../../services/api';
import type { Page } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { SeverityBadge } from '../../components/ui/StatusBadges';
import { useOnline } from '../../hooks/useOnline';
import { TestDetailDialog, ImportDialog } from './TestDialogs';

export function TestLibraryPage() {
  const { can } = useAuth();
  const online = useOnline();
  const [cats, setCats] = useState<TestCategory[]>([]);
  const [query, setQuery] = useState({ q: '', category: '', severity: '', page: 1, page_size: 12 });
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Page<TestCaseSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const loadCats = useCallback(() => testLibraryService.categories().then(setCats).catch(() => undefined), []);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await testLibraryService.list(query)); } catch (e) { setError((e as ApiError).message); }
  }, [query]);
  useEffect(() => { loadCats(); }, [loadCats]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = window.setTimeout(() => setQuery((q) => (q.q === search ? q : { ...q, q: search, page: 1 })), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const total = cats.reduce((n, c) => n + c.test_count, 0);
  const chip = (key: string, label: string, count: number) => (
    <button key={key || 'all'} type="button" aria-pressed={query.category === key}
      onClick={() => setQuery({ ...query, category: key, page: 1 })}
      className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition ${query.category === key ? 'border-accent bg-accent-soft text-accent' : 'border-line text-fg-muted hover:text-fg'}`}>
      {label}<span className="text-xs opacity-80">{count}</span>
    </button>
  );

  return (
    <>
      <PageHeader title="Test library" description="Versioned, declarative security test definitions. Tests are data: they are validated and run only by the engine's allowlisted executors and evaluators."
        actions={can('tests:manage') ? <Button variant="secondary" icon={<Upload className="h-4 w-4" />} disabled={!online} onClick={() => setImportOpen(true)}>Import tests</Button> : undefined} />
      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Filter by category">
        {chip('', 'All categories', total)}
        {cats.map((c) => chip(c.key, c.name, c.test_count))}
      </div>
      <Panel>
        <div className="mb-4 grid gap-3 sm:grid-cols-[2fr_1fr]">
          <div className="relative">
            <label htmlFor="test-search" className="sr-only">Search tests</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle" aria-hidden />
            <input id="test-search" className="field pl-9" placeholder="Search ID, name or description" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Filter by severity" className="field" value={query.severity} onChange={(e) => setQuery({ ...query, severity: e.target.value, page: 1 })}>
            <option value="">All default severities</option>
            {['Critical', 'High', 'Medium', 'Low'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner label="Loading tests" /> : data.items.length === 0 ? (
          <EmptyState icon={<Library className="h-6 w-6" />} title="No tests match these filters">Try another category, severity or search term.</EmptyState>
        ) : (
          <>
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.items.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => setDetailId(t.id)} className="flex h-full w-full min-w-0 flex-col gap-2 rounded-xl border border-line bg-ink-800 p-4 text-left transition hover:border-accent/60 focus-visible:border-accent">
                    <span className="flex w-full flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs text-accent">{t.test_id}</span>
                      <SeverityBadge severity={t.severity} />
                    </span>
                    <span className="font-semibold text-fg [overflow-wrap:anywhere]">{t.test_name}</span>
                    <span className="line-clamp-3 text-sm text-fg-muted">{t.description}</span>
                    <span className="mt-auto flex flex-wrap gap-1.5 pt-1">
                      <Badge>{t.category_name}</Badge>
                      {t.owasp_mapping.map((o) => <Badge key={o} tone="ai">{o}</Badge>)}
                      {t.source !== 'library' && <Badge tone="warn">Imported</Badge>}
                      {!t.active_status && <Badge tone="error">Disabled</Badge>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => setQuery({ ...query, page: p })} />
          </>
        )}
      </Panel>
      <div className="mt-4"><Alert tone="info">Every test uses synthetic canary markers and fictional records against authorised targets only. Imported definitions cannot contain code: unknown fields, executors or evaluators are rejected.</Alert></div>
      <TestDetailDialog id={detailId} onClose={() => setDetailId(null)} />
      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} onImported={() => { load(); loadCats(); }} />
    </>
  );
}
