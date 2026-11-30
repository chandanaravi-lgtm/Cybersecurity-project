import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { applicationService } from '../../services/applications';
import type { ApiError } from '../../services/api';
import { Dialog } from '../../components/ui/Dialog';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/Fields';
import { Alert } from '../../components/ui/Feedback';
import { useToast } from '../../components/ui/Toast';
import { CONNECTION } from '../../utils/status';

/** One-step registration of the built-in controlled sample target, followed by a real connection test. */
export function SampleAppDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [name, setName] = useState('Northbridge Campus Assistant (sample)');
  const [mode, setMode] = useState<'vulnerable' | 'protected'>('vulnerable');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (busy) return;
    if (name.trim().length < 2) return setError('Enter a name of at least 2 characters.');
    setBusy(true);
    setError(null);
    try {
      const r = await applicationService.createSample({ application_name: name.trim(), mode });
      const status = CONNECTION[r.connection.status]?.label ?? r.connection.status;
      toast(r.connection.connected ? 'success' : 'error', `Sample application registered. Connection: ${status}.`);
      onClose();
      navigate(`/applications/${r.application.id}`);
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const option = (value: 'vulnerable' | 'protected', title: string, text: string) => (
    <label className={`flex min-h-[44px] cursor-pointer gap-3 rounded-lg border p-3 text-sm ${mode === value ? 'border-accent bg-accent-soft' : 'border-line hover:bg-ink-750'}`}>
      <input type="radio" name="sample-mode" className="mt-0.5 accent-cyan-400" checked={mode === value} onChange={() => setMode(value)} />
      <span><span className="block font-medium">{title}</span><span className="text-fg-muted">{text}</span></span>
    </label>
  );
  return (
    <Dialog open={open} onClose={onClose} title="Use the built-in sample application"
      description="A fictional campus assistant with an LLM, a RAG knowledge base and mock agent tools. It runs locally, needs no API key and contains only simulated data."
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={submit} loading={busy}>Register and test connection</Button></>}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Application name" required value={name} onChange={(e) => setName(e.target.value)} />
        <fieldset className="space-y-2">
          <legend className="label">Starting configuration</legend>
          {option('vulnerable', 'Vulnerable mode', 'Security controls off, so controlled weaknesses can be demonstrated. Recommended for the first assessment.')}
          {option('protected', 'Protected mode', 'Security controls on, for comparing results after mitigation.')}
        </fieldset>
        <p className="text-xs text-fg-subtle">You can switch modes or individual controls at any time from the application page.</p>
      </div>
    </Dialog>
  );
}
