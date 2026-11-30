/*
 * Phase 1 responsive + journey check (real browser, real backend).
 * Usage: node e2e/phase1-check.cjs [baseUrl]    (default http://127.0.0.1:8000)
 * Needs playwright (or set PLAYWRIGHT_CORE to a playwright-core path) and Chromium
 * (set CHROMIUM_PATH if it is not on the default Playwright path).
 */
'use strict';
const fs = require('fs');
const path = require('path');

function loadPlaywright() {
  for (const id of [process.env.PLAYWRIGHT_CORE, 'playwright', 'playwright-core', '/app/node_modules/playwright-core']) {
    if (!id) continue;
    try { return require(id); } catch { /* try next */ }
  }
  throw new Error('Playwright is not installed. Run `npm i -D playwright` or set PLAYWRIGHT_CORE.');
}

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'phase1');
const VIEWPORTS = [[360, 800], [390, 844], [768, 1024], [1024, 768], [1366, 768], [1440, 900]];
const { ACCOUNTS } = require('./lib.cjs');
const PAGES = {
  anon: ['/login', '/register', '/forgot-password'],
  tester: ['/', '/scans', '/help', '/settings'],
  reviewer: ['/', '/review'],
  admin: ['/', '/admin/users', '/admin/audit', '/admin/outbox'],
};

const results = [];
const seen = (loc) => loc.waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
const record = (ok, name, detail = '') => { results.push({ ok, name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`); };

async function layoutCheck(page, label, vw) {
  const m = await page.evaluate(() => {
    const visible = (sel) => { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const offenders = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 && getComputedStyle(el).position !== 'fixed'; }).slice(0, 3).map((el) => el.tagName + '.' + String(el.className).slice(0, 40));
    return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, sidebar: visible('aside[aria-label="Primary navigation"]'), menuBtn: visible('button[aria-label="Open navigation"]'), h1: !!document.querySelector('h1'), offenders };
  });
  record(m.overflow <= 0, `${label} no horizontal overflow`, m.overflow > 0 ? `${m.overflow}px ${m.offenders.join(', ')}` : '');
  record(m.h1, `${label} has page heading`);
  return m;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const pw = loadPlaywright();
  const browser = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined), headless: true, args: ['--no-sandbox'] });
  const consoleErrors = [];
  const track = (page, label) => page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(`${label}: ${msg.text()}`); });

  // Sign in once per role through the real login form, keep the session state.
  const states = {};
  for (const [role, [email, password]] of Object.entries(ACCOUNTS)) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await ctx.newPage();
    track(page, `login-${role}`);
    await page.goto(`${BASE}/login`);
    await page.getByLabel('Email').fill(email);
    await page.locator('input[autocomplete="current-password"]').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(`${BASE}/`);
    record(true, `${role} signs in through the login form`);
    states[role] = await ctx.storageState();
    await ctx.close();
  }

  for (const [w, h] of VIEWPORTS) {
    for (const [role, pages] of Object.entries(PAGES)) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, storageState: role === 'anon' ? undefined : states[role], isMobile: w < 768, hasTouch: w < 1024 });
      const page = await ctx.newPage();
      track(page, `${role}@${w}`);
      for (const p of pages) {
        await page.goto(BASE + p);
        await page.waitForLoadState('networkidle');
        const label = `[${w}x${h}] ${role} ${p}`;
        const m = await layoutCheck(page, label, w);
        if (role !== 'anon') {
          if (w < 768) record(m.menuBtn && !m.sidebar, `${label} uses mobile drawer navigation`);
          else record(m.sidebar && !m.menuBtn, `${label} shows sidebar navigation`);
        }
        if ([360, 768, 1440].includes(w)) await page.screenshot({ path: path.join(OUT, `${w}x${h}_${role}${p.replace(/\//g, '_') || '_home'}.png`), fullPage: true });
      }
      if (role === 'tester' && w < 768) {
        await page.goto(BASE + '/');
        await page.getByRole('button', { name: 'Open navigation' }).click();
        const drawer = page.getByRole('dialog', { name: 'Navigation' });
        record(await seen(drawer), `[${w}] mobile drawer opens`);
        await drawer.getByRole('link', { name: 'Help & guidance' }).click();
        await page.waitForURL(BASE + '/help');
        record(!(await drawer.isVisible().catch(() => false)), `[${w}] drawer navigates and closes`);
      }
      await ctx.close();
    }
  }

  // Functional journeys at desktop size.
  const admin = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, storageState: states.admin })).newPage();
  track(admin, 'admin-journey');
  await admin.goto(BASE + '/admin/users');
  await admin.getByRole('button', { name: 'Add user' }).click();
  const dlg = admin.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Create user' }).click();
  record(await seen(dlg.getByText('Enter at least 2 characters.')), 'admin add-user form validates before submitting');
  const email = `e2e.${Date.now()}@promptshield.example`;
  await dlg.getByLabel('Full name').fill('E2E Reviewer');
  await dlg.getByLabel('Email').fill(email);
  await dlg.getByLabel('Initial password').fill('Str0ngPassword');
  await dlg.getByLabel('Role').selectOption('security_reviewer');
  await dlg.getByRole('button', { name: 'Create user' }).click();
  await admin.getByText(`Created ${email}`).waitFor();
  record(true, 'admin creates a user and sees a success notification');
  await admin.getByPlaceholder('Search name or email').fill(email);
  await admin.waitForTimeout(600);
  record((await admin.locator('tbody tr').count()) === 1, 'user search filters the persisted list');
  await admin.getByRole('button', { name: `Delete ${email}` }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Delete user' }).click();
  record(await seen(admin.getByText(`Deleted ${email}.`)), 'admin deletes the test user after confirmation');
  await admin.goto(BASE + '/admin/audit');
  record(await seen(admin.getByText(`created ${email}`).first()) && await seen(admin.getByText(`deleted ${email}`).first()), 'audit log shows creation and deletion events');

  const tester = await (await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: states.tester })).newPage();
  track(tester, 'tester-journey');
  await tester.goto(BASE + '/admin/users');
  record(await seen(tester.getByText('You do not have access to this page')), 'tester sees access-denied for admin page');
  const apiStatus = await tester.evaluate(async () => (await fetch('/api/users', { credentials: 'include' })).status);
  record(apiStatus === 403, 'backend rejects tester API call to /api/users', `HTTP ${apiStatus}`);
  // Every navigation screen is implemented from Phase 6; an unknown address must still fail clearly.
  await tester.goto(BASE + '/no-such-page');
  record(await seen(tester.getByText('Page not found')), 'unknown address shows an honest not-found page');
  await tester.goto(BASE + '/settings');
  await seen(tester.getByRole('button', { name: 'Change password' }));
  await tester.context().setOffline(true);
  record(await seen(tester.getByText(/You are offline/).first()) && await seen(tester.getByRole('status', { name: 'Connection: offline' })), 'offline banner and status indicator appear');
  record(await tester.getByRole('button', { name: 'Change password' }).isDisabled(), 'backend-dependent action is disabled while offline');
  await tester.context().setOffline(false);
  record(await seen(tester.getByRole('status', { name: 'Connection: online' })), 'online status returns when connectivity is restored');
  await tester.goto(BASE + '/');
  await tester.getByRole('button', { name: /Demo Security Tester/ }).click();
  await tester.getByRole('menuitem', { name: 'Sign out' }).click();
  await tester.waitForURL(BASE + '/login');
  const after = await tester.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'include' })).status);
  record(after === 401, 'sign out revokes the session', `HTTP ${after}`);

  const kb = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
  await kb.goto(BASE + '/login');
  await kb.keyboard.press('Tab');
  const focused = await kb.evaluate(() => document.activeElement && (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent || document.activeElement.tagName));
  record(!!focused, 'keyboard focus reaches interactive controls', String(focused).slice(0, 40));

  record(consoleErrors.filter((e) => !/Failed to load resource.*(401|403)/.test(e) && !/ERR_INTERNET_DISCONNECTED/.test(e)).length === 0, 'no unexpected browser console errors', consoleErrors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${OUT}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
