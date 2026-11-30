import { RefreshCw } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { applyUpdate, dismissUpdate, usePwa } from './serviceWorker';

/** Shown when a new version has been downloaded and is waiting to take over. */
export function UpdatePrompt() {
  const { updateReady } = usePwa();
  if (!updateReady) return null;
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-lg flex-col gap-3 rounded-xl border border-accent/40 bg-ink-800 p-4 shadow-lg sm:flex-row sm:items-center" style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
      <RefreshCw className="hidden h-5 w-5 shrink-0 text-accent sm:block" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">A new version of PromptShield AI is available.</p>
        <p className="text-fg-muted">Reload to use it. Unsaved input on this page will be lost.</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button variant="ghost" size="sm" onClick={dismissUpdate}>Later</Button>
        <Button size="sm" onClick={applyUpdate}>Reload to update</Button>
      </div>
    </div>
  );
}
