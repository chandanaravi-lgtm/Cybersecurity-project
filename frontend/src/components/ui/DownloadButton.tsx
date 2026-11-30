import { useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { downloadFile } from '../../services/download';
import type { ApiError } from '../../services/api';
import { Button, type ButtonProps } from './Button';
import { useToast } from './Toast';
import { useOnline } from '../../hooks/useOnline';

/** Authenticated download with a real error message, plus a new-tab fallback for embedded views that block downloads. */
export function DownloadButton({ path, filename, label = 'Download', size = 'md', variant = 'primary', showOpen = false }:
  { path: string; filename: string; label?: string; size?: ButtonProps['size']; variant?: ButtonProps['variant']; showOpen?: boolean }) {
  const toast = useToast();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await downloadFile(path, filename);
      toast('success', `Downloaded ${r.filename} (${Math.max(1, Math.round(r.size / 1024))} KB).`);
    } catch (e) { toast('error', (e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size={size} variant={variant} icon={<Download className="h-4 w-4" />} loading={busy} disabled={!online} onClick={go}>{label}</Button>
      {showOpen && (
        <a href={`/api${path}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-accent hover:underline">
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />Open in new tab
        </a>
      )}
    </span>
  );
}
