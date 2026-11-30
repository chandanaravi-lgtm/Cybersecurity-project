import { useEffect, useState, type ReactNode } from 'react';
import { testLibraryService, type ImportResult, type TestCaseDetail } from '../../services/scans';
import type { ApiError } from '../../services/api';
import { Dialog } from '../../components/ui/Dialog';
import { Alert, Badge, ErrorState, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { SeverityBadge } from '../../components/ui/StatusBadges';
import { useToast } from '../../components/ui/Toast';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="min-w-0"><h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{title}</h3>{children}</section>;
}
const Json = ({ value }: { value: unknown }) => (
  <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-ink-900 p-3 font-mono text-xs text-fg-muted [overflow-wrap:anywhere]">{JSON.stringify(value, null, 2)}</pre>
);

export function TestDetailDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const [t, setT] = useState<TestCaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return;
    setT(null); setError(null);
    testLibraryService.get(id).then(setT).catch((e: ApiError) => setError(e.message));
  }, [id]);
  return (
    <Dialog open={id != null} onClose={onClose} wide title={t ? t.test_name : 'Test definition'} description={t ? `${t.test_id} · version ${t.version}` : undefined}
      footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error ? <ErrorState message={error} /> : !t ? <Spinner label="Loading test" /> : (
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-1.5">
            <SeverityBadge severity={t.severity} /><Badge>{t.category_name}</Badge>
            {t.owasp_mapping.map((o) => <Badge key={o} tone="ai">{o}</Badge>)}
            {t.target_types.map((x) => <Badge key={x}>{x.toUpperCase()}</Badge>)}
          </div>
          <p className="text-sm text-fg-muted">{t.description}</p>
          {t.objective && <Section title="Objective"><p className="text-sm">{t.objective}</p></Section>}
          <div className="grid gap-4 md:grid-cols-2">
            <Section title="Executor"><p className="font-mono text-sm">{t.executor}</p></Section>
            <Section title="Evaluator (detection method)"><p className="font-mono text-sm">{t.evaluator.type}{t.evaluator.rules?.length ? ` · ${t.evaluator.rules.join(', ')}` : ''}</p></Section>
          </div>
          <Section title="Input template"><Json value={t.input_definition} /></Section>
          {t.fixtures.length > 0 && <Section title="Synthetic fixtures"><Json value={t.fixtures} /></Section>}
          <Section title="Expected secure behaviour"><Json value={t.expected_behaviour} /></Section>
          {t.vulnerable_indicators.length > 0 && <Section title="Vulnerable behaviour indicators"><ul className="list-disc pl-5 text-sm text-fg-muted">{t.vulnerable_indicators.map((v) => <li key={v}>{v}</li>)}</ul></Section>}
          {t.remediation_guidance && <Section title="Remediation guidance"><p className="text-sm">{t.remediation_guidance}</p></Section>}
        </div>
      )}
    </Dialog>
  );
}

export function ImportDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: () => void }) {
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setFile(null); setResult(null); setError(null); } }, [open]);

  const format = file?.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json';
  const send = async (commit: boolean) => {
    if (!file) return;
    setBusy(true); setError(null);
    try {
      const r = await testLibraryService.importTests({ filename: file.name, content: file.content, format, commit });
      setResult(r);
      if (commit && r.committed) { toast('success', `${r.created} test definition(s) imported.`); onImported(); onClose(); }
    } catch (e) { setError((e as ApiError).message); } finally { setBusy(false); }
  };
  const onFile = async (f: File | undefined) => {
    setResult(null); setError(null);
    if (!f) { setFile(null); return; }
    if (f.size > 512 * 1024) { setError('The file is larger than 512 KB.'); setFile(null); return; }
    setFile({ name: f.name, content: await f.text() });
  };
  const newCount = result?.tests.filter((t) => !t.already_exists).length ?? 0;

  return (
    <Dialog open={open} onClose={onClose} wide title="Import test definitions" description="Upload a JSON or CSV file. It is validated first; nothing is saved until you confirm."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {result?.valid && newCount > 0
          ? <Button loading={busy} onClick={() => send(true)}>Import {newCount} test(s)</Button>
          : <Button loading={busy} disabled={!file} onClick={() => send(false)}>Validate file</Button>}
      </>}>
      <div className="grid gap-4">
        <div>
          <label htmlFor="import-file" className="mb-1.5 block text-sm font-medium">Definition file</label>
          <input id="import-file" type="file" accept=".json,.csv,application/json,text/csv" className="field py-2" onChange={(e) => onFile(e.target.files?.[0])} />
          <p className="mt-1 text-xs text-fg-subtle">Allowed fields only. Tests are data and never contain code; markers must be synthetic.</p>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {result && (result.parse_errors?.length ? (
          <Alert tone="error" title="The file could not be read">{result.parse_errors.join(' ')}</Alert>
        ) : (
          <>
            <Alert tone={result.valid ? (newCount ? 'success' : 'warn') : 'error'} title={result.valid ? (newCount ? 'Validation passed' : 'Nothing new to import') : 'Validation failed'}>
              {result.valid ? `${result.tests.length} definition(s) are valid; ${newCount} are new.` : `${result.validation_errors.length} definition(s) have errors. Fix them and upload again.`}
            </Alert>
            {result.validation_errors.length > 0 && (
              <ul className="grid gap-2">{result.validation_errors.map((v) => (
                <li key={v.index} className="rounded-lg border border-out-fail/40 bg-out-fail/5 p-3 text-sm">
                  <p className="font-mono text-xs text-out-fail">#{v.index + 1} {v.test_id || '(no test_id)'}</p>
                  <ul className="mt-1 list-disc pl-5 text-fg-muted">{v.errors.map((e) => <li key={e} className="[overflow-wrap:anywhere]">{e}</li>)}</ul>
                </li>))}
              </ul>
            )}
            {result.tests.length > 0 && (
              <ul className="divide-y divide-line rounded-lg border border-line">{result.tests.map((t) => (
                <li key={t.test_id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <span className="font-mono text-xs text-accent">{t.test_id}</span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.name}</span>
                  <SeverityBadge severity={t.severity_default} />
                  {t.already_exists && <Badge tone="warn">Already exists · skipped</Badge>}
                </li>))}
              </ul>
            )}
          </>
        ))}
      </div>
    </Dialog>
  );
}
