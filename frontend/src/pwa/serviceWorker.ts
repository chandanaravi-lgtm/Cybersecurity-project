/**
 * Service-worker registration, update detection and install prompt (Phase 7).
 *
 * A new version is never activated silently: it waits until the user chooses "Reload to update",
 * so a form being filled in is not lost by a surprise reload.
 */
import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  supported: boolean;
  updateReady: boolean;
  canInstall: boolean;
  installed: boolean;
}

let state: PwaState = { supported: false, updateReady: false, canInstall: false, installed: false };
let waiting: ServiceWorker | null = null;
let installEvent: BeforeInstallPromptEvent | null = null;
let reloading = false;
const listeners = new Set<() => void>();

function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function standalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function track(worker: ServiceWorker | null) {
  if (!worker) return;
  const check = () => {
    // "installed" while a controller exists means a newer version is waiting.
    if (worker.state === 'installed' && navigator.serviceWorker.controller) {
      waiting = worker;
      set({ updateReady: true });
    }
  };
  check();
  worker.addEventListener('statechange', check);
}

export function registerServiceWorker(): void {
  set({ installed: standalone() });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // show our own button instead of the browser's mini-bar
    installEvent = e as BeforeInstallPromptEvent;
    set({ canInstall: true });
  });
  window.addEventListener('appinstalled', () => { installEvent = null; set({ canInstall: false, installed: true }); });

  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  set({ supported: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) window.location.reload();
  });
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      track(reg.waiting);
      reg.addEventListener('updatefound', () => track(reg.installing));
      // Look for a new deployment when the app returns to the foreground, and every 30 minutes.
      const check = () => { if (navigator.onLine) reg.update().catch(() => undefined); };
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      window.setInterval(check, 30 * 60 * 1000);
    } catch {
      set({ supported: false }); // the app works normally without offline support
    }
  });
}

export function applyUpdate(): void {
  if (!waiting) return;
  reloading = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

export function dismissUpdate(): void {
  set({ updateReady: false });
}

export async function promptInstall(): Promise<boolean> {
  if (!installEvent) return false;
  await installEvent.prompt();
  const { outcome } = await installEvent.userChoice;
  installEvent = null;
  set({ canInstall: false });
  return outcome === 'accepted';
}

export function usePwa(): PwaState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}

/** Test hook: lets unit tests drive the store without a real service worker. */
export const __test = { set, setWaiting: (w: ServiceWorker | null) => { waiting = w; }, reset: () => { state = { supported: false, updateReady: false, canInstall: false, installed: false }; waiting = null; reloading = false; } };
