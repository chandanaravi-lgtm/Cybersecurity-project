/* Shared helpers for the browser verification scripts in this folder. */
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

async function launch() {
  const pw = loadPlaywright();
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  return pw.chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
}

const VIEWPORTS = [[360, 800], [390, 844], [768, 1024], [1024, 768], [1366, 768], [1440, 900]];
/**
 * Demo credentials are read from the private owner file (never from the repository).
 * Default location: ../PromptShield-AI-private/demo-accounts.md next to the repository;
 * override with PSAI_ACCOUNTS_FILE.
 */
function loadAccounts() {
  const file = process.env.PSAI_ACCOUNTS_FILE || path.resolve(__dirname, '..', '..', '..', 'PromptShield-AI-private', 'demo-accounts.md');
  if (!fs.existsSync(file)) throw new Error(`Private account file not found at ${file}. Run the backend seed, or set PSAI_ACCOUNTS_FILE.`);
  const text = fs.readFileSync(file, 'utf8');
  const pick = (email) => {
    const m = new RegExp(`\\| ${email.replace(/[.@]/g, '\\$&')} \\| \`([^\`]+)\` \\|`).exec(text);
    if (!m) throw new Error(`No entry for ${email} in ${file}`);
    return [email, m[1]];
  };
  return { tester: pick('tester@promptshield.example'), reviewer: pick('reviewer@promptshield.example'), admin: pick('admin@promptshield.example') };
}
const ACCOUNTS = loadAccounts();

function reporter() {
  const results = [];
  const record = (ok, name, detail = '') => {
    results.push({ ok, name, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  - ' + detail : ''}`);
  };
  const finish = (extra = '') => {
    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} checks passed.${extra ? ' ' + extra : ''}`);
    return failed.length;
  };
  return { record, finish, results };
}

/** Dismisses visible toasts so the next check cannot match a stale notification. */
async function clearToasts(page) {
  for (const b of await page.getByRole('button', { name: 'Dismiss notification' }).all()) await b.click().catch(() => {});
}

const seen = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true).catch(() => false);

/** Signs in through the real form and returns the browser storage state. */
async function signIn(browser, base, role) {
  const [email, password] = ACCOUNTS[role];
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/login`);
  await page.getByLabel('Email').fill(email);
  await page.locator('input[autocomplete="current-password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(`${base}/`);
  const state = await ctx.storageState();
  await ctx.close();
  return state;
}

async function layout(page) {
  return page.evaluate(() => {
    const visible = (sel) => { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
    const offenders = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > window.innerWidth + 1 && getComputedStyle(el).position !== 'fixed'; }).slice(0, 3).map((el) => el.tagName + '.' + String(el.className).slice(0, 50));
    return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, sidebar: visible('aside[aria-label="Primary navigation"]'), menuBtn: visible('button[aria-label="Open navigation"]'), h1: !!document.querySelector('h1'), offenders };
  });
}

/** Same-origin API call from inside the signed-in page (uses the real session cookie). */
function apiCall(page, method, path, body) {
  return page.evaluate(async ([m, p, b]) => {
    const r = await fetch('/api' + p, { method: m, credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-PSAI-Request': '1' }, body: b ? JSON.stringify(b) : undefined });
    let json = null;
    try { json = await r.json(); } catch { /* empty body */ }
    return { status: r.status, json };
  }, [method, path, body]);
}

module.exports = { loadPlaywright, launch, VIEWPORTS, ACCOUNTS, reporter, seen, clearToasts, signIn, layout, apiCall };
