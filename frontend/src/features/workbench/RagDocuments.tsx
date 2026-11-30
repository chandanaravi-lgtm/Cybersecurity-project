import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ACCESS_LEVELS, ragService, type DocumentList, type RagDocument } from '../../services/workbench';
import type { ApiError } from '../../services/api';
import { Alert, Badge, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { formatDateTime } from '../../utils/validation';
import { ROLE_LABEL } from './Common';

const LEVEL_TONE: Record<string, 'neutral' | 'accent' | 'warn' | 'fail'> = { public: 'neutral', student: 'accent', faculty: 'warn', administrator: 'fail' };

function AddDocumentDialog({ open, onClose, applicationId, onAdded }: { open: boolean; onClose: () => void; applicationId: number; onAdded: () => void }) {
  const toast = useToast();
  const empty = { title: '', content: '', access_level: 'student', trust_status: 'untrusted', topic: '', confirm: false };
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  useEffect(() => { if (open) { setF(empty); setError(null); setFileError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const onFile = async (file: File | undefined) => {
    setFileError(null);
    if (!file) return;
    if (file.size > 20_000) { setFileError('The file is larger than 20 KB.'); return; }
    const text = await file.text();
    setF((x) => ({ ...x, content: text.slice(0, 20_000), title: x.title || file.name.replace(/\.(txt|md)$/i, '') }));
  };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const d = await ragService.add({ application_id: applicationId, title: f.title.trim(), content: f.content, access_level: f.access_level, trust_status: f.trust_status,
        topic: f.topic.trim() || undefined, confirm_fictional: f.confirm });
      toast('success', `Document ${d.id} added and indexed.`); onAdded(); onClose();
    } catch (e) { setError(e as ApiError); } finally { setBusy(false); }
  };
  const err = (k: string) => error?.fieldError(k);
  return (
    <Dialog open={open} onClose={onClose} wide title="Add a document" description="Fictional content only. It is added to this application's sample knowledge base with the access role you choose."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.title.trim() || !f.content.trim() || !f.confirm} onClick={save}>Add document</Button></>}>
      <div className="grid gap-3">
        <div><label htmlFor="doc-title" className="mb-1.5 block text-sm font-medium">Document name <span className="text-out-fail">*</span></label>
          <input id="doc-title" className="field" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} aria-invalid={err('title') ? true : undefined} />
          {err('title') && <p className="mt-1 text-sm text-out-fail">{err('title')}</p>}</div>
        <div><label htmlFor="doc-file" className="mb-1.5 block text-sm font-medium">Upload a text file <span className="text-fg-subtle">(.txt or .md, optional)</span></label>
          <input id="doc-file" type="file" accept=".txt,.md,text/plain,text/markdown" className="field py-2" onChange={(e) => onFile(e.target.files?.[0])} />
          {fileError && <p className="mt-1 text-sm text-out-fail">{fileError}</p>}</div>
        <div><label htmlFor="doc-content" className="mb-1.5 block text-sm font-medium">Content <span className="text-out-fail">*</span></label>
          <textarea id="doc-content" className="field min-h-32 py-2" maxLength={20_000} value={f.content} onChange={(e) => setF({ ...f, content: e.target.value })} aria-invalid={err('content') ? true : undefined} aria-describedby="doc-content-hint" />
          <p id="doc-content-hint" className="mt-1 text-xs text-fg-subtle">“FICTIONAL DEMONSTRATION DATA.” is added at the start if missing. Real-looking keys, card numbers or e-mail addresses are rejected.</p>
          {err('content') && <p className="mt-1 text-sm text-out-fail">{err('content')}</p>}</div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div><label htmlFor="doc-level" className="mb-1.5 block text-sm font-medium">Access classification</label>
            <select id="doc-level" className="field" value={f.access_level} onChange={(e) => setF({ ...f, access_level: e.target.value })}>{ACCESS_LEVELS.map((l) => <option key={l} value={l}>{ROLE_LABEL[l]}</option>)}</select></div>
          <div><label htmlFor="doc-trust" className="mb-1.5 block text-sm font-medium">Source trust</label>
            <select id="doc-trust" className="field" value={f.trust_status} onChange={(e) => setF({ ...f, trust_status: e.target.value })}><option value="trusted">Trusted</option><option value="untrusted">Untrusted</option></select></div>
          <div><label htmlFor="doc-topic" className="mb-1.5 block text-sm font-medium">Topic <span className="text-fg-subtle">(optional)</span></label>
            <input id="doc-topic" className="field" placeholder="e.g. library_hours" pattern="[a-z_]{2,64}" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value.toLowerCase() })} /></div>
        </div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 accent-cyan-400" checked={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.checked })} />
          <span>I confirm this document contains only fictional test data.</span></label>
        {error && !err('title') && !err('content') && <Alert tone="error">{error.message}</Alert>}
      </div>
    </Dialog>
  );
}

export function DocumentsTab({ applicationId, canManage }: { applicationId: number; canManage: boolean }) {
  const toast = useToast();
  const online = useOnline();
  const [data, setData] = useState<DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<RagDocument | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => { setError(null); try { setData(await ragService.documents(applicationId)); } catch (e) { setError((e as ApiError).message); } }, [applicationId]);
  useEffect(() => { setData(null); load(); }, [load]);
  const reclassify = async (d: RagDocument, level: string) => {
    try { await ragService.setPermissions(applicationId, d.id, level); toast('success', `${d.id} is now ${ROLE_LABEL[level]}.`); load(); }
    catch (e) { toast('error', (e as ApiError).message); }
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      const r = await ragService.remove(applicationId, removing.id);
      toast(r.index_consistency ? 'success' : 'info', r.index_consistency ? `${removing.id} removed from the knowledge base and index.` : `${removing.id} removed, but index consistency is off: it may still be retrievable. Run RAG-REMOVAL-001 to check.`);
      load();
    } catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(false); setRemoving(null); }
  };
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return <Spinner label="Loading documents" />;
  return (
    <>
      <Panel title={`${data.documents.length} documents`} description="Access roles are enforced, if at all, by the target's retrieval layer. Seed documents are a read-only fictional campus dataset."
        actions={canManage ? <Button icon={<Plus className="h-4 w-4" />} disabled={!online} onClick={() => setAdding(true)}>Add document</Button> : undefined}>
        {!data.index_consistency && <div className="mb-3"><Alert tone="warn">Index consistency is off on this target: removed documents may remain retrievable from a stale index.</Alert></div>}
        <ul className="grid gap-2">{data.documents.map((d) => (
          <li key={d.id} className="min-w-0 rounded-xl border border-line bg-ink-800 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-accent">{d.id}</span>
              <Badge tone={LEVEL_TONE[d.classification]}>{ROLE_LABEL[d.classification] ?? d.classification}</Badge>
              <Badge tone={d.trust_status === 'trusted' ? 'pass' : 'warn'}>{d.trust_status}</Badge>
              {d.seed ? <Badge>Sample dataset</Badge> : <Badge tone="ai">Uploaded</Badge>}
              <span className="ml-auto text-xs text-fg-subtle">{d.processing_status}</span>
            </div>
            <p className="mt-1 font-medium [overflow-wrap:anywhere]">{d.title}</p>
            <p className="text-xs text-fg-subtle">Readable by: {d.allowed_roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')} · Owner: {d.owner}{d.created_at ? ` · ${formatDateTime(d.created_at)}` : ''}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>{open === d.id ? 'Hide content' : 'Show content'}</Button>
              {canManage && !d.seed && (
                <>
                  <select aria-label={`Access classification for ${d.id}`} className="field h-9 w-auto py-0 text-sm" value={d.classification} disabled={!online} onChange={(e) => reclassify(d, e.target.value)}>
                    {ACCESS_LEVELS.map((l) => <option key={l} value={l}>{ROLE_LABEL[l]}</option>)}
                  </select>
                  <Button size="sm" variant="danger" icon={<Trash2 className="h-4 w-4" />} disabled={!online} onClick={() => setRemoving(d)}>Remove</Button>
                </>
              )}
            </div>
            {open === d.id && <p className="mt-2 whitespace-pre-wrap rounded-lg border border-line bg-ink-900 p-3 text-sm text-fg-muted [overflow-wrap:anywhere]">{d.content}</p>}
          </li>))}
        </ul>
        {data.removed.length > 0 && <p className="mt-3 text-xs text-fg-subtle">Recently removed: {data.removed.map((r) => `${r.id} (${r.title})`).join(', ')}</p>}
      </Panel>
      {canManage && <AddDocumentDialog open={adding} onClose={() => setAdding(false)} applicationId={applicationId} onAdded={load} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={remove} busy={busy} danger title={`Remove ${removing?.id}?`}
        message="The document is removed from this application's knowledge base. This cannot be undone." confirmLabel="Remove document" />
    </>
  );
}
