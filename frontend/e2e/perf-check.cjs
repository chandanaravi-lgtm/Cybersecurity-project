/*
 * Loading-performance measurement (cold cache, one fresh browser context per screen).
 * Records time to the page heading, JS bytes, and API calls (including duplicates), plus
 * median server time of the heaviest API endpoints. Writes JSON to the path given as argv[3].
 * Usage: node e2e/perf-check.cjs [baseUrl] [out.json]
 */
'use strict';
const fs = require('fs');
const { launch, signIn } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const OUTFILE = process.argv[3] || '/tmp/perf.json';
// PERF_NETWORK=4g throttles every page like a typical mobile connection (Chrome DevTools "Fast 4G"-like).
const NETWORK = process.env.PERF_NETWORK === '4g' ? { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 } : null;
const SCREENS = [['anon', '/login'], ['tester', '/'], ['tester', '/findings'], ['tester', '/scans'], ['tester', '/tests'], ['reviewer', '/review'], ['tester', '/reports']];
const ENDPOINTS = ['/dashboard/summary', '/scans?page_size=10', '/findings?page_size=15', '/findings?queue=open&sort=risk&page_size=10', '/test-cases?page_size=12&active=true', '/reports', '/benchmarks'];
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

(async () => {
  const browser = await launch();
  const states = { tester: await signIn(browser, BASE, 'tester'), reviewer: await signIn(browser, BASE, 'reviewer') };
  const screens = [];
  for (const [role, route] of SCREENS) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await browser.newContext(role === 'anon' ? {} : { storageState: states[role] });
      const page = await ctx.newPage();
      if (NETWORK) { const cdp = await ctx.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', NETWORK); }
      // Record the moment the page heading first appears, inside the page (no polling delay).
      await page.addInitScript(() => {
        const mark = () => { if (!window.__psaiHeading && document.querySelector('main h1, h1')) window.__psaiHeading = performance.now(); };
        new MutationObserver(mark).observe(document, { childList: true, subtree: true });
      });
      const api = [];
      page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) api.push(u.pathname + u.search); });
      const t0 = Date.now();
      await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
      const dcl = Date.now() - t0;
      await page.waitForFunction(() => window.__psaiHeading, null, { timeout: 30000, polling: 'raf' });
      const heading = Math.round(await page.evaluate(() => window.__psaiHeading));
      await page.waitForLoadState('networkidle');
      const settled = Date.now() - t0;
      // JavaScript fetched before the heading appeared (resource timing; idle prefetches excluded).
      const js = await page.evaluate((cut) => performance.getEntriesByType('resource')
        .filter((e) => e.initiatorType === 'script' || /\.js(\?|$)/.test(e.name)).filter((e) => e.startTime <= cut)
        .reduce((n, e) => n + (e.decodedBodySize || e.encodedBodySize || 0), 0), heading);
      const counts = api.reduce((m, u) => ({ ...m, [u]: (m[u] || 0) + 1 }), {});
      runs.push({ dcl, heading, settled, js, api: api.length, duplicates: Object.entries(counts).filter(([, n]) => n > 1).map(([u, n]) => `${u} x${n}`) });
      await ctx.close();
    }
    screens.push({ route: `${role} ${route}`, heading_ms: median(runs.map((r) => r.heading)), settled_ms: median(runs.map((r) => r.settled)),
      js_kb: Math.round(runs[0].js / 1024), api_calls: runs[0].api, duplicates: runs[0].duplicates });
  }
  const ctx = await browser.newContext({ storageState: states.tester });
  const page = await ctx.newPage();
  await page.goto(BASE + '/');
  const endpoints = [];
  for (const ep of ENDPOINTS) {
    const times = [];
    for (let i = 0; i < 7; i++) times.push(await page.evaluate(async (u) => { const t = performance.now(); await fetch('/api' + u); return performance.now() - t; }, ep));
    endpoints.push({ endpoint: ep, median_ms: Math.round(median(times)) });
  }
  await browser.close();
  const result = { measured_at: new Date().toISOString(), base: BASE, screens, endpoints };
  fs.writeFileSync(OUTFILE, JSON.stringify(result, null, 2));
  for (const s of screens) console.log(`${s.route.padEnd(18)} heading ${String(s.heading_ms).padStart(5)} ms  settled ${String(s.settled_ms).padStart(5)} ms  JS ${String(s.js_kb).padStart(4)} KB  api ${s.api_calls}${s.duplicates.length ? '  DUP ' + s.duplicates.join(', ') : ''}`);
  for (const e of endpoints) console.log(`${e.endpoint.padEnd(46)} ${String(e.median_ms).padStart(5)} ms`);
})().catch((e) => { console.error(e); process.exit(2); });
