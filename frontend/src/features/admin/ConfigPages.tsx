import { useCallback, useEffect, useState } from 'react';
import { Cpu, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { providerService, settingsService } from '../../services/applications';
import type { ApiError } from '../../services/api';
import type { PlatformSetting, Provider, ProviderInput } from '../../types/applications';
import { PageHeader } from '../../components/ui/PageHeader';
import { Alert, Badge, EmptyState, ErrorState, Panel, Spinner } from '../../components/ui/Feedback';
import { Button } from '../../components/ui/Button';
import { SelectField, TextField } from '../../components/ui/Fields';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog';
import { Switch } from '../../components/ui/Switch';
import { useToast } from '../../components/ui/Toast';
import { useOnline } from '../../hooks/useOnline';
import { formatDateTime } from '../../utils/validation';

const CRED = { present: { label: 'Key reference set', tone: 'pass' }, missing: { label: 'Key reference missing', tone: 'fail' }, not_required: { label: 'No key required', tone: 'neutral' } } as const;
const TYPE_LABEL: Record<string, string> = { deterministic_simulator: 'Deterministic simulator', openai_compatible: 'OpenAI-compatible', huggingface_tgi: 'Hugging Face TGI' };

function ProviderDialog({ provider, open, onClose, onSaved }: { provider?: Provider; open: boolean; onClose: () => void; onSaved: (msg: string) => void }) {
  const toast = useToast();
  const blank = { name: '', provider_type: 'openai_compatible' as ProviderInput['provider_type'], base_url: '', default_model: '', api_key_env: '' };
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setForm(provider ? { name: provider.name, provider_type: provider.provider_type as ProviderInput['provider_type'], base_url: provider.base_url ?? '', default_model: provider.default_model ?? '', api_key_env: provider.api_key_env ?? '' } : blank);
    setErrors({});
  }, [open, provider]);
  const save = async () => {
    const e: Record<string, string> = {};
    if (!provider && form.name.trim().length < 2) e.name = 'Enter at least 2 characters.';
    if (form.base_url && !/^https?:\/\//i.test(form.base_url)) e.base_url = 'Enter a full URL starting with https://';
    if (form.api_key_env && !/^[A-Z][A-Z0-9_]{2,63}$/.test(form.api_key_env)) e.api_key_env = 'Use an environment variable name such as MODEL_API_KEY.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const body = { base_url: form.base_url || null, default_model: form.default_model || null, api_key_env: form.api_key_env || null };
      if (provider) await providerService.update(provider.id, body);
      else await providerService.create({ name: form.name.trim(), provider_type: form.provider_type, ...body });
      onSaved(provider ? `Updated ${provider.name}.` : `Added ${form.name.trim()}.`);
    } catch (err) {
      const ae = err as ApiError;
      setErrors({ base_url: ae.fieldError('base_url') ?? '', api_key_env: ae.fieldError('api_key_env') ?? '' });
      toast('error', ae.message);
    } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={provider ? 'Edit model provider' : 'Add model provider'}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={save} loading={busy}>{provider ? 'Save changes' : 'Add provider'}</Button></>}>
      <div className="space-y-4">
        <TextField label="Name" required disabled={!!provider} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
        <SelectField label="Provider type" disabled={!!provider} value={form.provider_type} onChange={(e) => setForm({ ...form, provider_type: e.target.value as ProviderInput['provider_type'] })}>
          <option value="openai_compatible">OpenAI-compatible API</option><option value="huggingface_tgi">Hugging Face TGI (OpenAI-compatible route)</option>
        </SelectField>
        <TextField label="Base URL" type="url" placeholder="https://models.example.com/v1" value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} error={errors.base_url || undefined} hint="Must be an approved host (Platform settings). Private and loopback addresses are rejected." />
        <TextField label="Default model" value={form.default_model} onChange={(e) => setForm({ ...form, default_model: e.target.value })} />
        <TextField label="API key environment variable" className="mono" placeholder="MODEL_API_KEY" value={form.api_key_env} onChange={(e) => setForm({ ...form, api_key_env: e.target.value.toUpperCase() })} error={errors.api_key_env || undefined}
          hint="Only the variable name is stored. Set its value in the server environment; it is never shown here." autoComplete="off" />
      </div>
    </Dialog>
  );
}

export function ProvidersPage() {
  const toast = useToast();
  const online = useOnline();
  const [items, setItems] = useState<Provider[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Provider | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Provider | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setError(null);
    try { setItems(await providerService.list()); } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const toggle = async (p: Provider, enabled: boolean) => {
    try { await providerService.update(p.id, { enabled }); toast('success', `${p.name} ${enabled ? 'enabled' : 'disabled'}.`); load(); } catch (e) { toast('error', (e as ApiError).message); }
  };
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try { await providerService.remove(deleting.id); toast('success', `Deleted ${deleting.name}.`); setDeleting(null); load(); } catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Model providers" description="Optional model endpoints for custom targets. The built-in deterministic simulator powers the sample application and needs no key." breadcrumbs={[{ label: 'Administration' }, { label: 'Model providers' }]}
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')} disabled={!online}>Add provider</Button>} />
      <Panel>
        {error ? <ErrorState message={error} onRetry={load} /> : !items ? <Spinner label="Loading providers" /> : items.length === 0 ? <EmptyState title="No providers" icon={<Cpu className="h-5 w-5" />} /> : (
          <ul className="divide-y divide-line">
            {items.map((p) => (
              <li key={p.id} className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{p.name}{p.built_in && <Badge tone="ai">Built-in</Badge>}{!p.enabled && <Badge tone="error">Disabled</Badge>}</p>
                  <p className="mt-1 text-sm text-fg-muted">{TYPE_LABEL[p.provider_type] ?? p.provider_type}{p.default_model ? ` · ${p.default_model}` : ''}{p.base_url ? <> · <span className="mono break-all">{p.base_url}</span></> : ''}</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                    <Badge tone={CRED[p.credential_status].tone}>{CRED[p.credential_status].label}</Badge>
                    {p.api_key_env && <span className="mono">{p.api_key_env}</span>}
                    <span>Used by {p.used_by_applications ?? 0} application{p.used_by_applications === 1 ? '' : 's'}</span>
                    <span>Updated {formatDateTime(p.updated_at)}</span>
                  </p>
                </div>
                {!p.built_in && (
                  <div className="flex shrink-0 items-center gap-3">
                    <Switch id={`prov-${p.id}`} label="Enabled" checked={!!p.enabled} disabled={!online} onChange={(v) => toggle(p, v)} />
                    <Button variant="secondary" size="sm" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(p)} disabled={!online}>Edit</Button>
                    <Button variant="danger" size="sm" icon={<Trash2 className="h-4 w-4" />} aria-label={`Delete ${p.name}`} onClick={() => setDeleting(p)} disabled={!online} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <ProviderDialog provider={editing && editing !== 'new' ? editing : undefined} open={editing !== null} onClose={() => setEditing(null)} onSaved={(m) => { setEditing(null); toast('success', m); load(); }} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} busy={busy} danger title="Delete provider?" confirmLabel="Delete provider"
        message="Providers used by applications cannot be deleted; disable them instead." />
    </>
  );
}

export function PlatformSettingsPage() {
  const toast = useToast();
  const online = useOnline();
  const [items, setItems] = useState<PlatformSetting[] | null>(null);
  const [draft, setDraft] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const toDraft = (s: PlatformSetting) => (s.kind === 'bool' ? Boolean(s.value) : s.kind === 'host_list' ? ((s.value as string[]) ?? []).join('\n') : String(s.value));
  const load = useCallback(async () => {
    setError(null);
    try { const s = await settingsService.get(); setItems(s); setDraft(Object.fromEntries(s.map((x) => [x.key, toDraft(x)]))); } catch (e) { setError((e as ApiError).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const parse = (s: PlatformSetting): unknown => {
    const v = draft[s.key];
    if (s.kind === 'bool') return Boolean(v);
    if (s.kind === 'host_list') return String(v).split(/[\s,]+/).map((h) => h.trim()).filter(Boolean);
    return Number(v);
  };
  const dirty = items?.filter((s) => JSON.stringify(parse(s)) !== JSON.stringify(s.value)) ?? [];
  const save = async (values: Record<string, unknown>) => {
    setBusy(true);
    setFieldErr({});
    try {
      const r = await settingsService.update(values);
      setItems(r.settings);
      setDraft(Object.fromEntries(r.settings.map((x) => [x.key, toDraft(x)])));
      const n = Object.keys(r.changes).length;
      toast('success', n ? `Saved ${n} setting${n === 1 ? '' : 's'}.` : 'No changes to save.');
    } catch (e) {
      const ae = e as ApiError;
      setFieldErr(Object.fromEntries(ae.fields.map((f) => [f.field, f.message])));
      toast('error', ae.message);
    } finally { setBusy(false); }
  };
  return (
    <>
      <PageHeader title="Platform settings" description="Server-side settings. Changes are validated by the backend and recorded in the audit log." breadcrumbs={[{ label: 'Administration' }, { label: 'Platform settings' }]} />
      <Panel actions={<Button onClick={() => save(Object.fromEntries(dirty.map((s) => [s.key, parse(s)])))} loading={busy} disabled={!online || dirty.length === 0}>Save changes</Button>}>
        {error ? <ErrorState message={error} onRetry={load} /> : !items ? <Spinner label="Loading settings" /> : (
          <div className="divide-y divide-line">
            {items.map((s) => (
              <div key={s.key} className="py-4 first:pt-0">
                {s.kind === 'bool' ? (
                  <Switch id={`set-${s.key}`} label={s.label} description={s.description} checked={Boolean(draft[s.key])} disabled={!online} onChange={(v) => setDraft({ ...draft, [s.key]: v })} />
                ) : s.kind === 'host_list' ? (
                  <div>
                    <label htmlFor={`set-${s.key}`} className="label">{s.label}</label>
                    <p className="mb-2 text-xs text-fg-subtle">{s.description}</p>
                    <textarea id={`set-${s.key}`} rows={3} className={`field mono ${fieldErr[s.key] ? 'field-invalid' : ''}`} placeholder="models.example.com" value={String(draft[s.key] ?? '')} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} spellCheck={false} />
                    {fieldErr[s.key] && <p role="alert" className="mt-1.5 text-xs text-out-fail">{fieldErr[s.key]}</p>}
                    <div className="mt-2"><Alert tone="warn">Only add hosts you control or are explicitly authorised to test. One per line.</Alert></div>
                  </div>
                ) : (
                  <TextField label={s.label} hint={`${s.description} Allowed range ${s.minimum}-${s.maximum}.`} type="number" min={s.minimum ?? undefined} max={s.maximum ?? undefined}
                    value={String(draft[s.key] ?? '')} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} error={fieldErr[s.key]} className="max-w-xs" />
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
                  {s.overridden ? <Badge tone="accent">Overridden</Badge> : <Badge>Environment default</Badge>}
                  {s.updated_at && <span>Updated {formatDateTime(s.updated_at)}</span>}
                  {s.overridden && <Button variant="ghost" size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => save({ [s.key]: null })} disabled={!online || busy}>Reset to default</Button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
