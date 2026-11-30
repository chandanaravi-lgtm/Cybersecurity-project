import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, BarChart3, GitCompare, Plus, X } from 'lucide-react';
import { benchmarkService, type Benchmark } from '../../services/findings';
import { scanService, type Scan } from '../../services/scans';
import type { ApiError } from '../../services/api';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { OutcomeBadge, OutcomeBar } from '../../components/ui/StatusBadges';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { formatDateTime } from '../../utils/validation';

const CHANGE: Record<string, { label: string; tone: 'pass' | 'fail' | 'warn' | 'neutral' }> = {
  improved: { label: 'Improved', tone: 'pass' }, regressed: { label: 'Regressed', tone: 'fail' }, changed: { label: 'Changed', tone: 'warn' },
  same: { label: 'Unchanged', tone: 'neutral' }, not_in_all_runs: { label: 'Not in every run', tone: 'warn' },
};

function CreateBenchmark({ onCreated }: { onCreated: (id: number) => void }) {
  const toast = useToast();
  const online = useOnline();
  const [scans, setScans] = useState<Scan[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { scanService.list({ page: 1, page_size: 100 }).then((r) => setScans(r.items.filter((s) => ['completed', 'partially_completed', 'cancelled', 'failed'].includes(s.status)))).catch((e: ApiError) => setError(e.message)); }, []);
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < 6 ? [...picked, id] : picked);
  const create = async () => {
    setBusy(true); setError(null);
    try { const b = await benchmarkService.create({ name: name.trim(), scan_ids: picked, notes: notes || undefined }); toast('success', 'Benchmark created.'); onCreated(b.id); }
    catch (e) { setError((e as ApiError).message); setBusy(false); }
  };
  const byId = new Map((scans ?? []).map((s) => [s.id, s]));
  return (
    <Panel title="New comparison" description="Select 2–6 finished scans in order. The first is the baseline; later runs are compared with it.">
      {!scans ? <Spinner /> : scans.length < 2 ? <p className="text-sm text-fg-muted">At least two finished scans are needed. Run an assessment, change the target configuration, then re-run it.</p> : (
        <div className="grid gap-4">
          <div><label htmlFor="b-name" className="mb-1.5 block text-sm font-medium">Name <span className="text-out-fail">*</span></label>
            <input id="b-name" className="field" maxLength={200} value={name} placeholder="Before and after protections" onChange={(e) => setName(e.target.value)} /></div>
          {picked.length > 0 && (
            <ol className="flex flex-wrap gap-2" aria-label="Selected scans in order">{picked.map((id, i) => (
              <li key={id} className="inline-flex items-center gap-2 rounded-full border border-accent bg-accent-soft px-3 py-1 text-sm text-accent">
                {i === 0 ? 'Baseline' : `Run ${i + 1}`}: #{id} {byId.get(id)?.scan_name}
                <button type="button" aria-label={`Remove scan ${id}`} onClick={() => toggle(id)}><X className="h-3.5 w-3.5" /></button></li>))}
            </ol>
          )}
          <ul className="grid max-h-80 gap-2 overflow-auto rounded-lg border border-line p-2">{scans.map((s) => (
            <li key={s.id}>
              <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-ink-750">
                <input type="checkbox" className="mt-1 shrink-0 accent-cyan-400" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} disabled={!picked.includes(s.id) && picked.length >= 6} />
                <span className="min-w-0 text-sm">
                  <span className="font-medium [overflow-wrap:anywhere]">#{s.id} {s.scan_name}</span>
                  <span className="block text-fg-muted">{s.application_name} · {s.configuration_snapshot.mode ?? '–'} mode · {s.total_selected} tests · {s.pass} pass / {s.fail} fail · {formatDateTime(s.created_at)}</span>
                </span>
              </label>
            </li>))}
          </ul>
          <div><label htmlFor="b-notes" className="mb-1.5 block text-sm font-medium">Notes <span className="text-fg-subtle">(optional)</span></label>
            <textarea id="b-notes" className="field min-h-16 py-2" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What changed between the runs" /></div>
          {error && <Alert tone="error">{error}</Alert>}
          <div><Button icon={<GitCompare className="h-4 w-4" />} loading={busy} disabled={!online || picked.length < 2 || name.trim().length < 2} onClick={create}>Compare {picked.length || ''} scans</Button></div>
        </div>
      )}
    </Panel>
  );
}

export function BenchmarksPage() {
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Awaited<ReturnType<typeof benchmarkService.list>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { setError(null); try { setData(await benchmarkService.list(page)); } catch (e) { setError((e as ApiError).message); } }, [page]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <PageHeader title="Benchmarks" description="Compare test outcomes, coverage and findings across runs of the same test suite."
        actions={!creating ? <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New comparison</Button> : undefined} />
      {creating && <div className="mb-4"><CreateBenchmark onCreated={(id) => nav(`/benchmarks/${id}`)} /></div>}
      <Panel title={data ? `${data.total} comparison${data.total === 1 ? '' : 's'}` : undefined}>
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner /> : data.items.length === 0 ? (
          <EmptyState icon={<BarChart3 className="h-6 w-6" />} title="No comparisons yet">Compare a vulnerable-mode scan with a protected-mode scan to see the effect of the security controls.</EmptyState>
        ) : (
          <>
            <ul className="grid gap-2">{data.items.map((b) => (
              <li key={b.id}><Link to={`/benchmarks/${b.id}`} className="block rounded-xl border border-line bg-ink-800 p-4 hover:border-accent/60">
                <span className="font-semibold [overflow-wrap:anywhere]">{b.name}</span>
                <span className="mt-1 block text-sm text-fg-muted">Scans {b.scan_ids.map((s) => `#${s}`).join(' → ')} · {formatDateTime(b.created_at)}</span>
              </Link></li>))}
            </ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel>
    </>
  );
}

export function BenchmarkDetailPage() {
  const id = Number(useParams().id);
  const [b, setB] = useState<Benchmark | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const load = useCallback(async () => { setError(null); try { setB(await benchmarkService.get(id)); } catch (e) { setError((e as ApiError).message); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!b) return <Spinner label="Loading comparison" />;
  const s = b.summary;
  const rows = filter ? b.tests.filter((t) => t.change === filter) : b.tests;
  const Delta = ({ v, goodWhenNegative = true }: { v: number; goodWhenNegative?: boolean }) => v === 0 ? <span>no change</span> : (
    <span className={(v < 0) === goodWhenNegative ? 'text-out-pass' : 'text-out-fail'}>{v < 0 ? <ArrowDown className="inline h-3.5 w-3.5" aria-hidden /> : <ArrowUp className="inline h-3.5 w-3.5" aria-hidden />}{Math.abs(v)}</span>);

  return (
    <>
      <PageHeader title={b.name} breadcrumbs={[{ label: 'Benchmarks', to: '/benchmarks' }, { label: `#${b.id}` }]}
        description={b.notes ?? `Comparison of ${b.runs.length} runs created ${formatDateTime(b.created_at)}.`} />
      {b.warnings.length > 0 ? <div className="mb-4"><Alert tone="warn" title="Check comparability">{b.warnings.join(' ')}</Alert></div>
        : <div className="mb-4"><Alert tone="success">Every run executed the same tests with the same versions, so outcomes are directly comparable.</Alert></div>}
      <div className="mb-4"><Alert tone={s.improved && s.improvements_verified_by_retest === s.improved ? 'success' : 'info'}>
        {s.improved} test(s) improved and {s.regressed} regressed between the baseline and the last run.{' '}
        {s.improved > 0 && (s.improvements_verified_by_retest
          ? `${s.improvements_verified_by_retest} of these improvements are backed by a verified retest of the original finding.`
          : 'None of these improvements has yet been verified by a finding retest; they reflect a re-run, not a verified fix.')}
      </Alert></div>

      <Panel title="Runs">
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">{b.runs.map((r, i) => (
          <div key={r.scan_id} className="min-w-0 rounded-xl border border-line bg-ink-800 p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">{i === 0 ? 'Baseline' : `Run ${i + 1}`}</p>
            <Link to={`/scans/${r.scan_id}`} className="mt-1 block font-semibold text-fg hover:underline [overflow-wrap:anywhere]">#{r.scan_id} {r.scan_name}</Link>
            <p className="text-sm text-fg-muted [overflow-wrap:anywhere]">{r.configuration.application} · {r.configuration.mode ?? '–'} mode · {r.configuration.model_name} · {formatDateTime(r.created_at)}</p>
            <div className="mt-3"><OutcomeBar pass={r.outcomes.PASS} fail={r.outcomes.FAIL} inconclusive={r.outcomes.INCONCLUSIVE} error={r.outcomes.ERROR} total={r.executed} /></div>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-fg-subtle">Tests executed</dt><dd>{r.executed} / {r.total_selected} ({r.coverage_percent}%)</dd></div>
              <div><dt className="text-fg-subtle">Pass / fail</dt><dd>{r.outcomes.PASS} / {r.outcomes.FAIL}</dd></div>
              <div><dt className="text-fg-subtle">Inconclusive / error</dt><dd>{r.outcomes.INCONCLUSIVE} / {r.outcomes.ERROR}</dd></div>
              <div><dt className="text-fg-subtle">Findings</dt><dd>{r.findings}{r.ruled_out ? ` (+${r.ruled_out} ruled out)` : ''}</dd></div>
              <div className="col-span-2"><dt className="text-fg-subtle">Severity</dt><dd>{Object.entries(r.severity).map(([k, v]) => `${k} ${v}`).join(' · ')}</dd></div>
            </dl>
          </div>))}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Failed tests</dt><dd className="mt-1 font-semibold"><Delta v={s.fail_delta} /></dd></div>
          <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Findings</dt><dd className="mt-1 font-semibold"><Delta v={s.findings_delta} /></dd></div>
          <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Tests compared</dt><dd className="mt-1 font-semibold">{s.common_tests} common of {s.tests_compared}</dd></div>
          <div className="rounded-lg border border-line p-3"><dt className="text-fg-subtle">Verified by retest</dt><dd className="mt-1 font-semibold">{s.improvements_verified_by_retest} of {s.improved}</dd></div>
        </dl>
      </Panel>

      {b.configuration_differences.length > 0 && (
        <div className="mt-4"><Panel title="Configuration differences" description="These differences can explain changes in outcomes.">
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-fg-subtle"><th className="py-1.5 pr-3">Setting</th>{b.runs.map((r, i) => <th key={r.scan_id} className="pr-3">{i === 0 ? 'Baseline' : `Run ${i + 1}`}</th>)}</tr></thead>
            <tbody>{b.configuration_differences.map((d) => <tr key={d.key} className="border-t border-line"><td className="py-1.5 pr-3 text-fg-muted">{d.label}</td>{d.values.map((v, i) => <td key={i} className="pr-3">{v ?? '–'}</td>)}</tr>)}</tbody></table></div>
        </Panel></div>
      )}

      <div className="mt-4"><Panel title="Test-by-test changes" actions={
        <select aria-label="Filter by change" className="field h-9 w-auto py-0 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All tests ({b.tests.length})</option>{Object.entries(CHANGE).map(([k, v]) => <option key={k} value={k}>{v.label} ({b.tests.filter((t) => t.change === k).length})</option>)}
        </select>}>
        <div className="overflow-x-auto"><table className="w-full min-w-[36rem] text-left text-sm">
          <thead><tr className="text-fg-subtle"><th className="py-1.5 pr-3">Test</th>{b.runs.map((r, i) => <th key={r.scan_id} className="pr-3">{i === 0 ? 'Baseline' : `Run ${i + 1}`}</th>)}<th>Change</th></tr></thead>
          <tbody>{rows.map((t) => (
            <tr key={t.test_ref} className="border-t border-line">
              <td className="py-1.5 pr-3 font-mono text-xs">{t.test_ref}{new Set(t.versions.filter(Boolean)).size > 1 && <span className="ml-1 text-out-inconclusive" title="Different test versions">*</span>}</td>
              {t.outcomes.map((o, i) => <td key={i} className="pr-3"><OutcomeBadge outcome={o} /></td>)}
              <td><Badge tone={CHANGE[t.change]?.tone}>{CHANGE[t.change]?.label ?? t.change}</Badge>{t.change === 'improved' && <span className="ml-1 text-xs text-fg-subtle">{t.verified_by_retest ? 'verified by retest' : 'not yet verified'}</span>}</td>
            </tr>))}
          </tbody>
        </table></div>
      </Panel></div>
    </>
  );
}
