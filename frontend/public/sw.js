/*
 * PromptShield AI service worker.
 *
 * Caches only the application shell (HTML, scripts, styles, icons) so the app opens and explains
 * its state when the network is down. API responses (/api/*) are never cached: scan results,
 * findings and evidence must always be current, and must not linger on a shared device.
 * The build step (vite.config.ts, psaiServiceWorker) replaces the two placeholders below.
 */
/* global self, caches */
'use strict';

const VERSION = '__PSAI_VERSION__';
const PRECACHE = __PSAI_PRECACHE__;
const CACHE = `psai-shell-${VERSION}`;
const SHELL = '/index.html';
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  // No skipWaiting here: a new version waits until the user accepts the update prompt.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('psai-shell-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'GET_VERSION' && event.ports[0]) event.ports[0].postMessage({ version: VERSION });
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // always the network, never cached

  if (req.mode === 'navigate') {
    // Network first so a deployed update is seen immediately; fall back to the cached shell offline.
    event.respondWith((async () => {
      try {
        return await fetch(req);
      } catch {
        const cache = await caches.open(CACHE);
        return (await cache.match(SHELL)) || (await cache.match(OFFLINE)) || Response.error();
      }
    })());
    return;
  }

  if (PRECACHE.includes(url.pathname)) {
    // Versioned build files: cache first.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(url.pathname)) || fetch(req);
    })());
  }
});
