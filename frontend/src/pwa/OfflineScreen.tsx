import { WifiOff } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { useOnline } from '../hooks/useOnline';

/** Shown instead of the sign-in page when the session cannot be checked because the server is unreachable. */
export function OfflineScreen({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  const online = useOnline();
  return (
    <main className="grid min-h-dvh place-items-center bg-ink-900 p-6">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full border border-line bg-ink-800"><WifiOff className="h-5 w-5 text-out-inconclusive" aria-hidden /></div>
        <h1 className="text-xl font-semibold">{online ? 'Cannot reach PromptShield AI' : 'You are offline'}</h1>
        <p className="mt-2 text-sm text-fg-muted">
          {online
            ? 'The app opened from this device, but the server did not respond. Your connection may have no internet access, or the server may be down.'
            : 'The app opened from this device, but there is no network connection.'}
          {' '}Signing in and all security data need the server. Nothing is stored offline.
        </p>
        <p className="mt-1 text-xs text-fg-subtle">It will retry automatically when the connection returns.</p>
        <Button className="mt-5" loading={retrying} onClick={onRetry}>Try again</Button>
      </div>
    </main>
  );
}
