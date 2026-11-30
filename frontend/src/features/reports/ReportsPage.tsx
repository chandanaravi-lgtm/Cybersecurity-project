import { useCallback, useEffect, useState } from 'react';
import { Eye, FileText } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { reportService, type ReportData, type ReportIn, type ReportSummary } from '../../services/findings';
import { scanService, type Scan } from '../../services/scans';
import { applicationService } from '../../services/applications';
import type { Application } from '../../types/applications';
import type { ApiError } from '../../services/api';
import type { Page } from '../../types';
import { PageHeader, Pagination } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { DownloadButton } from '../../components/ui/DownloadButton';
import { SeverityBadge } from '../../components/ui/StatusBadges';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { CATEGORY_LABELS, REVIEW_STATUS } from '../../utils/status';
import { formatDateTime } from '../../utils/validation';

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];

function Checks({ legend, options, value, onChange }: { legend: string; options: [string, string][]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium">{legend} <span className="text-fg-subtle">(none = all)</span></legend>
      <div className="flex flex-wrap gap-2">{options.map(([k, l]) => (
        <label key={k} className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border px-3 text-sm ${value.includes(k) ? 'border-accent bg-accent-soft text-accent' : 'border-line text-fg-muted'}`}>
          <input type="checkbox" className="sr-only" checked={value.includes(k)} onChange={(e) => onChange(e.target.checked ? [...value, k] : value.filter((x) => x !== k))} />{l}
        </label>))}
      </div>
    </fieldset>
  );
}

function GenerateForm({ onDone }: { onDone: (r: ReportSummary) => void }) {
  const toast = useToast();
  const online = useOnline();
  const [scans, setScans] = useState<Scan[]>([]);
  const [apps, setApps] = useState<Application[]>([]);
  const [f, setF] = useState<Required<Pick<ReportIn, 'format' | 'severities' | 'categories' | 'review_statuses'>> & { title: string; scan: string; app: string; from: string; to: string }>(
    { format: 'pdf', title: '', scan: '', app: '', from: '', to: '', severities: [], categories: [], review_statuses: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    scanService.list({ page: 1, page_size: 100 }).then((r) => setScans(r.items.filter((s) => !['queued', 'running', 'pending'].includes(s.status)))).catch(() => undefined);
    applicationService.list({ q: '', application_type: '', connection_status: '', page: 1, page_size: 100 }).then((r) => setApps(r.items)).catch(() => setApps([]));
  }, []);
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const r = await reportService.generate({
        format: f.format, title: f.title || undefined, scan_id: f.scan ? Number(f.scan) : undefined, application_id: f.app ? Number(f.app) : undefined,
        date_from: f.from || undefined, date_to: f.to || undefined, severities: f.severities, categories: f.categories, review_statuses: f.review_statuses,
      });
      toast('success', `${r.format.toUpperCase()} report ${r.report_uid} generated.`);
      onDone(r);
    } catch (e) { setError((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <Panel title="Generate a report" description="Reports are built only from stored scan results, findings and review decisions. Evidence is masked.">
      <div className="grid gap-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <div><label htmlFor="r-title" className="mb-1.5 block text-sm font-medium">Title <span className="text-fg-subtle">(optional)</span></label>
            <input id="r-title" className="field" maxLength={200} value={f.title} placeholder="Security assessment report" onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div><label htmlFor="r-format" className="mb-1.5 block text-sm font-medium">Format</label>
            <select id="r-format" className="field" value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as 'pdf' | 'html' })}><option value="pdf">PDF</option><option value="html">HTML</option></select></div>
          <div><label htmlFor="r-scan" className="mb-1.5 block text-sm font-medium">Scan</label>
            <select id="r-scan" className="field" value={f.scan} onChange={(e) => setF({ ...f, scan: e.target.value })}>
              <option value="">All finished scans in scope</option>{scans.map((s) => <option key={s.id} value={s.id}>#{s.id} {s.scan_name}</option>)}</select></div>
          <div><label htmlFor="r-app" className="mb-1.5 block text-sm font-medium">Application</label>
            <select id="r-app" className="field" value={f.app} onChange={(e) => setF({ ...f, app: e.target.value })}>
              <option value="">All applications</option>{apps.map((a) => <option key={a.id} value={a.id}>{a.application_name}</option>)}</select></div>
          <div><label htmlFor="r-from" className="mb-1.5 block text-sm font-medium">From date</label>
            <input id="r-from" type="date" className="field" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
          <div><label htmlFor="r-to" className="mb-1.5 block text-sm font-medium">To date</label>
            <input id="r-to" type="date" className="field" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
        </div>
        <Checks legend="Severity" options={SEVERITIES.map((s) => [s, s])} value={f.severities} onChange={(v) => setF({ ...f, severities: v })} />
        <Checks legend="Test category" options={Object.entries(CATEGORY_LABELS)} value={f.categories} onChange={(v) => setF({ ...f, categories: v })} />
        <Checks legend="Review status" options={Object.entries(REVIEW_STATUS).map(([k, v]) => [k, v.label])} value={f.review_statuses} onChange={(v) => setF({ ...f, review_statuses: v })} />
        {error && <Alert tone="error">{error}</Alert>}
        <div><Button icon={<FileText className="h-4 w-4" />} loading={busy} disabled={!online} onClick={submit}>Generate report</Button></div>
      </div>
    </Panel>
  );
}

function PreviewDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const [r, setR] = useState<(ReportSummary & { data: ReportData }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (id == null) return; setR(null); setError(null); reportService.get(id).then(setR).catch((e: ApiError) => setError(e.message)); }, [id]);
  return (
    <Dialog open={id != null} onClose={onClose} wide title={r ? r.title : 'Report preview'} description={r ? `${r.report_uid} · ${r.format.toUpperCase()} · ${formatDateTime(r.created_at)}` : undefined}
      footer={<>{r && r.status === 'completed' && <DownloadButton path={reportService.downloadPath(r.id)} filename={`${r.report_uid}.${r.format}`} label={`Download ${r.format.toUpperCase()}`} showOpen />}<Button variant="secondary" onClick={onClose}>Close</Button></>}>
      {error ? <ErrorState message={error} /> : !r ? <Spinner /> : (
        <div className="grid gap-4 text-sm">
          <section><h3 className="mb-1 font-semibold">Executive summary</h3><p className="text-fg-muted">{r.data.executive_summary}</p></section>
          <section><h3 className="mb-1 font-semibold">Scope</h3><ul className="text-fg-muted">{r.data.scans.map((s) => <li key={s.id}>Scan #{s.id} {s.name} · {s.application} · {s.mode ?? '–'} mode · {s.tests} tests</li>)}</ul></section>
          <section><h3 className="mb-1 font-semibold">Coverage</h3><div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="text-fg-subtle"><th className="py-1 pr-2">Category</th><th className="pr-2">Tests</th><th className="pr-2">PASS</th><th className="pr-2">FAIL</th><th className="pr-2">INCONCL.</th><th>ERROR</th></tr></thead>
            <tbody>{r.data.coverage.map((c) => <tr key={c.category} className="border-t border-line"><td className="py-1 pr-2">{c.category}</td><td>{c.total}</td><td>{c.PASS}</td><td>{c.FAIL}</td><td>{c.INCONCLUSIVE}</td><td>{c.ERROR}</td></tr>)}</tbody></table></div></section>
          <section><h3 className="mb-1 font-semibold">Findings ({r.data.findings.length})</h3>
            <ul className="grid gap-1.5">{r.data.findings.slice(0, 50).map((x) => <li key={x.id} className="flex flex-wrap items-center gap-2"><SeverityBadge severity={x.severity} /><span className="font-mono text-xs text-fg-subtle">{x.id}</span><span className="[overflow-wrap:anywhere]">{x.title}</span><span className="text-xs text-fg-subtle">{x.review_status}</span></li>)}</ul>
            {r.data.ruled_out.length > 0 && <p className="mt-2 text-xs text-fg-subtle">{r.data.ruled_out.length} finding(s) ruled out by review are listed separately and not counted.</p>}</section>
        </div>
      )}
    </Dialog>
  );
}

export function ReportsPage() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<ReportSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await reportService.list(page)); } catch (e) { setError((e as ApiError).message); }
  }, [page]);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <PageHeader title="Reports" description="Downloadable PDF and HTML security reports generated from actual assessment data." />
      {can('reports:generate') && <GenerateForm onDone={(r) => { setPage(1); load(); setPreview(r.id); }} />}
      <div className="mt-4"><Panel title={data ? `${data.total} report${data.total === 1 ? '' : 's'}` : 'Reports'}>
        {error ? <ErrorState message={error} onRetry={load} /> : !data ? <Spinner /> : data.items.length === 0 ? (
          <EmptyState icon={<FileText className="h-6 w-6" />} title="No reports yet">Generate a report after at least one scan has finished.</EmptyState>
        ) : (
          <>
            <ul className="grid gap-3">{data.items.map((r) => (
              <li key={r.id} className="grid min-w-0 gap-2 rounded-xl border border-line bg-ink-800 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2"><span className="font-semibold [overflow-wrap:anywhere]">{r.title}</span><Badge>{r.format.toUpperCase()}</Badge>
                    {r.status !== 'completed' && <Badge tone="fail">{r.status}</Badge>}</p>
                  <p className="mt-1 text-sm text-fg-muted">{r.report_uid} · {formatDateTime(r.created_at)}{r.generated_by_name ? ` · ${r.generated_by_name}` : ''}</p>
                  <p className="mt-1 text-xs text-fg-subtle">{r.counts.scans} scan(s) · {r.counts.tests} tests · {r.counts.findings} findings
                    {SEVERITIES.filter((s) => r.counts.severity[s]).map((s) => ` · ${r.counts.severity[s]} ${s}`).join('')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" icon={<Eye className="h-4 w-4" />} onClick={() => setPreview(r.id)}>Preview</Button>
                  {r.status === 'completed' && <DownloadButton size="sm" path={reportService.downloadPath(r.id)} filename={`${r.report_uid}.${r.format}`} />}
                </div>
              </li>))}
            </ul>
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />
          </>
        )}
      </Panel></div>
      <PreviewDialog id={preview} onClose={() => setPreview(null)} />
    </>
  );
}
