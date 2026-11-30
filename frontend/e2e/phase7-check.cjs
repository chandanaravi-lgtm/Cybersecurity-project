/*
 * Phase 7 verification: installable PWA, service worker, offline behaviour and update prompt,
 * against the real production build (vite preview of dist/).
 * Usage: node e2e/phase7-check.cjs [baseUrl]   (stack must be running; dist/ must be a fresh build)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, reporter, seen, signIn, layout } = require('./lib.cjs');
const { chromium } = require('./lib.cjs').loadPlaywright();

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const DIST_SW = path.resolve(__dirname, '..', 'dist', 'sw.js');
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'pwa');

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { record, finish } = reporter();
  const browser = await launch();
  const consoleErrors = [];
  let expectNetworkErrors = false;
  const state = await signIn(browser, BASE, 'tester');
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, storageState: state });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !expectNetworkErrors) consoleErrors.push(m.text()); });
  const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const originalSw = fs.readFileSync(DIST_SW, 'utf8');

  try {
    // ---- Manifest and icons -----------------------------------------------------------------
    await page.goto(BASE + '/');
    await page.getByRole('heading').first().waitFor();
    const head = await page.evaluate(() => ({
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      theme: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      apple: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href'),
    }));
    record(head.manifest === '/manifest.webmanifest' && !!head.theme && !!head.apple, 'page links the manifest, theme colour and Apple touch icon');
    const m = await page.evaluate(async () => {
      const r = await fetch('/manifest.webmanifest');
      const j = await r.json();
      const icons = [];
      for (const i of j.icons) {
        const b = await (await fetch(i.src)).blob();
        const bmp = await createImageBitmap(b);
        icons.push({ ...i, actual: `${bmp.width}x${bmp.height}`, type_ok: b.type === 'image/png' });
      }
      return { j, icons };
    });
    record(m.j.name === 'PromptShield AI' && m.j.short_name && m.j.start_url === '/' && m.j.display === 'standalone' && m.j.id === '/', 'manifest has name, short name, id, start URL and standalone display');
    record(m.icons.every((i) => i.actual === i.sizes && i.type_ok), `icons load at their declared sizes (${m.icons.map((i) => `${i.sizes} ${i.purpose}`).join(', ')})`);
    record(m.icons.some((i) => i.purpose === 'maskable') && m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'), 'manifest includes 512 px "any" and maskable icons');

    // ---- Service worker ---------------------------------------------------------------------
    const sw = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return { scope: reg.scope, script: reg.active && reg.active.scriptURL };
    });
    record(sw.script === BASE + '/sw.js' && sw.scope === BASE + '/', 'service worker is registered for the whole app');
    await page.reload();
    await page.getByRole('heading').first().waitFor();
    record(await page.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page after reload');
    // Test contexts are incognito, where browsers never offer installation, so ask a real profile.
    const profile = fs.mkdtempSync(path.join(require('os').tmpdir(), 'psai-pwa-'));
    const real = await chromium.launchPersistentContext(profile, { executablePath: process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined), args: ['--no-sandbox'], headless: true });
    const rp = real.pages()[0] || await real.newPage();
    await rp.goto(BASE + '/login');
    await rp.evaluate(async () => { await navigator.serviceWorker.ready; });
    await rp.reload();
    const inst = await (await real.newCDPSession(rp)).send('Page.getInstallabilityErrors');
    record(inst.installabilityErrors.length === 0, `Chromium reports the app as installable${inst.installabilityErrors.length ? `: ${JSON.stringify(inst.installabilityErrors)}` : ''}`);
    await real.close();
    fs.rmSync(profile, { recursive: true, force: true });

    // Browse data screens, then confirm the cache holds the shell only.
    for (const p of ['/findings', '/scans', '/reports']) { await page.goto(BASE + p); await page.getByRole('heading').first().waitFor(); }
    const cache = await page.evaluate(async () => {
      const out = {};
      for (const k of await caches.keys()) out[k] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname);
      return out;
    });
    const all = Object.values(cache).flat();
    record(Object.keys(cache).length === 1 && Object.keys(cache)[0].startsWith('psai-shell-'), `one versioned shell cache (${Object.keys(cache).join(', ')})`);
    record(all.includes('/index.html') && all.includes('/offline.html') && all.some((p) => p.startsWith('/assets/')), `shell cached: HTML, offline page and ${all.filter((p) => p.startsWith('/assets/')).length} script/style files`);
    record(!all.some((p) => p.startsWith('/api/')), 'no API response is cached (findings, scans and evidence stay server-side)');
    const apiCache = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'include' })).headers.get('cache-control'));
    record(/no-store/.test(apiCache || ''), `API responses are sent with Cache-Control: ${apiCache}`);

    // ---- Offline ----------------------------------------------------------------------------
    expectNetworkErrors = true;
    await ctx.setOffline(true);
    const offlineHeading = page.getByRole('heading', { name: /^(You are offline|Cannot reach PromptShield AI)$/ });
    await page.goto(BASE + '/findings').catch(() => undefined);
    await offlineHeading.waitFor({ timeout: 10000 }).catch(() => undefined);
    record(await seen(offlineHeading), 'offline start: the app opens from cache and says it is offline');
    record(await seen(page.getByText(/Nothing is stored offline/)), 'offline screen says security data is not stored offline');
    record(!(await page.getByRole('heading', { name: 'Sign in' }).count()), 'offline start does not wrongly send the user to sign-in');
    await shot('offline-start');
    await page.goto(BASE + '/scans/12345').catch(() => undefined);
    await offlineHeading.waitFor({ timeout: 10000 }).catch(() => undefined);
    record(await seen(offlineHeading), 'deep links also open offline');
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByRole('heading', { name: 'Security scan', exact: false }).or(page.getByRole('heading', { name: /scan/i })).first().waitFor({ timeout: 15000 }).catch(() => undefined);
    record(!(await offlineHeading.count()), 'when the connection returns the session is re-checked and the app continues signed in');
    expectNetworkErrors = false;

    await page.goto(BASE + '/');
    await page.getByRole('heading').first().waitFor();
    expectNetworkErrors = true;
    await ctx.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    record(await seen(page.getByText(/You are offline\. Scans, target connections/)), 'going offline while signed in shows the offline banner; server actions are disabled');
    await ctx.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    expectNetworkErrors = false;

    // ---- Update prompt ----------------------------------------------------------------------
    const newVersion = `e2e${Date.now().toString(36)}`;
    fs.writeFileSync(DIST_SW, originalSw.replace(/const VERSION = "[^"]+";/, `const VERSION = "${newVersion}";`));
    await page.goto(BASE + '/');
    await page.getByRole('heading').first().waitFor();
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.getByText('A new version of PromptShield AI is available.').waitFor({ timeout: 20000 });
    record(true, 'a new deployment is detected and the update prompt appears');
    const before = await page.evaluate(() => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = (e) => res(e.data.version); navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' }, [c.port2]); }));
    record(before !== newVersion, 'the new version waits (the running version is unchanged until the user agrees)');
    await shot('update-prompt');
    await Promise.all([page.waitForEvent('load', { timeout: 20000 }), page.getByRole('button', { name: 'Reload to update' }).click()]);
    await page.getByRole('heading').first().waitFor();
    const after = await page.evaluate(() => new Promise((res) => { const c = new MessageChannel(); c.port1.onmessage = (e) => res(e.data.version); navigator.serviceWorker.controller.postMessage({ type: 'GET_VERSION' }, [c.port2]); }));
    record(after === newVersion, `after "Reload to update" the new version is active (${after})`);
    const keys = await page.evaluate(() => caches.keys());
    record(keys.length === 1 && keys[0] === `psai-shell-${newVersion}`, 'the old shell cache was removed');

    // ---- Install button ---------------------------------------------------------------------
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      window.__psaiPrompted = false;
      e.prompt = async () => { window.__psaiPrompted = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(e);
    });
    const btn = page.getByRole('button', { name: 'Install PromptShield AI as an app' });
    record(await seen(btn), 'when the browser offers installation, an "Install app" button appears');
    await btn.click();
    record(await page.evaluate(() => window.__psaiPrompted) && !(await btn.count()), 'the button opens the browser install dialog and then hides');

    // ---- Small screens ----------------------------------------------------------------------
    const mctx = await browser.newContext({ viewport: { width: 360, height: 800 }, storageState: state, isMobile: true, hasTouch: true });
    const mp = await mctx.newPage();
    await mp.goto(BASE + '/');
    await mp.getByRole('heading').first().waitFor();
    await mp.evaluate(async () => { await navigator.serviceWorker.ready; });
    await mp.reload();
    await mp.getByRole('heading').first().waitFor();
    await mctx.setOffline(true);
    await mp.goto(BASE + '/').catch(() => undefined);
    const mHeading = mp.getByRole('heading', { name: /^(You are offline|Cannot reach PromptShield AI)$/ });
    await mHeading.waitFor({ timeout: 10000 }).catch(() => undefined);
    const lay = await layout(mp);
    record(await seen(mHeading) && lay.overflow <= 0, 'offline screen fits a 360 px phone without horizontal scrolling');
    await mp.screenshot({ path: path.join(OUT, 'offline-mobile.png') });
    await mctx.close();
  } finally {
    fs.writeFileSync(DIST_SW, originalSw); // leave the real build in place
  }
  record(consoleErrors.length === 0, `no console errors while online${consoleErrors.length ? `: ${consoleErrors.join(' | ')}` : ''}`);
  await browser.close();
  finish();
})().catch((e) => { console.error(e); process.exit(1); });
