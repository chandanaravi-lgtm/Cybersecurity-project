/*
 * Phase 2 verification: application registration, connection testing, target controls,
 * providers and platform settings through the real UI, plus responsive layout checks.
 * Usage: node e2e/phase2-check.cjs [baseUrl]   (stack must be running; cleans up after itself)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, VIEWPORTS, reporter, seen, clearToasts, signIn, layout, apiCall } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'phase2');
const STAMP = Date.now();

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { record, finish } = reporter();
  const browser = await launch();
  const consoleErrors = [];
  const states = { tester: await signIn(browser, BASE, 'tester'), reviewer: await signIn(browser, BASE, 'reviewer'), admin: await signIn(browser, BASE, 'admin') };
  const open = async (role, w = 1366, h = 768) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, storageState: states[role], isMobile: w < 768, hasTouch: w < 1024 });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${role}@${w}: ${m.text()}`); });
    return page;
  };
  const created = [];

  // ---- Tester: register the built-in sample in one step -------------------------------
  const t = await open('tester');
  await t.goto(BASE + '/applications');
  await t.getByRole('button', { name: 'Use built-in sample' }).first().click();
  const dlg = t.getByRole('dialog');
  await dlg.getByLabel('Application name').fill(`E2E sample ${STAMP}`);
  await dlg.getByRole('button', { name: 'Register and test connection' }).click();
  await t.waitForURL(/\/applications\/\d+$/);
  const sampleId = Number(t.url().split('/').pop());
  created.push(sampleId);
  record(await seen(t.getByText(/Sample application registered\. Connection: Connected\./)), 'sample registers and reports a real connection result');
  record(await seen(t.locator('main').getByText('Connected', { exact: true }).first()), 'detail page shows Connected status');
  record(await seen(t.getByText('Vulnerable mode').first()), 'detail page shows the vulnerable starting mode');
  record(await seen(t.getByRole('switch', { name: 'Output filter' })), 'security controls are read from the target');
  record((await t.getByRole('switch', { checked: true }).count()) === 0, 'vulnerable mode has every control off');

  await clearToasts(t);
  await t.getByRole('button', { name: 'Test connection' }).click();
  record(await seen(t.getByText('Connection test: Connected.')), 'Test connection button runs a real check');
  record(await seen(t.getByText(/\d+(\.\d+)? ms/)), 'connection latency from the server is displayed');

  await t.getByRole('button', { name: 'Protected', exact: true }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Enable all controls' }).click();
  record(await seen(t.getByText(/Protected mode applied on the sample target \(9 controls changed\)/)), 'switching to protected mode changes 9 server-side controls');
  record((await t.getByRole('switch', { checked: true }).count()) === 9, 'all nine control switches now read as on');
  await clearToasts(t);
  await t.getByRole('switch', { name: 'Output filter' }).click();
  record(await seen(t.getByText(/Custom controls applied/)), 'toggling one control produces custom mode');
  const cfg = await apiCall(t, 'GET', `/applications/${sampleId}/target-config`);
  record(cfg.json?.target_config?.controls?.output_filter === false && cfg.json?.target_config?.mode === 'custom', 'target configuration persisted on the server', JSON.stringify(cfg.json?.target_config?.mode));
  await t.reload();
  record(await seen(t.getByText('Custom controls').first()), 'mode survives a page refresh');

  await t.getByRole('button', { name: 'Edit', exact: true }).click();
  await t.getByRole('dialog').getByLabel('Request timeout (seconds)').fill('7');
  await t.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  record(await seen(t.getByText('Saved. Run a connection test to verify the new settings.')), 'editing connection settings asks for re-verification');
  record(await seen(t.locator('main').getByText('Not verified').first()), 'status changes to Not verified after edit');

  await t.getByRole('button', { name: 'Disconnect' }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  record(await seen(t.locator('main').getByText('Disconnected').first()), 'disconnect sets Disconnected');
  record(await seen(t.getByText('Reconnect the application to view or change its security controls.')), 'controls are unavailable while disconnected');
  await clearToasts(t);
  await t.getByRole('button', { name: 'Reconnect' }).click();
  record(await seen(t.getByText('Reconnected. Connection test: Connected.')), 'reconnect runs a connection test');

  // ---- Tester: wizard rejects an unapproved custom host, then registers a sample ----------
  await t.goto(BASE + '/applications/new');
  await t.getByLabel('Application name').fill(`E2E custom ${STAMP}`);
  await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByLabel(/Approved custom target/).check();
  await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByLabel('Endpoint base URL').fill('https://unapproved.example.org/v1');
  await t.getByLabel('Model name').fill('demo-model');
  await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByRole('button', { name: /Continue/ }).click();
  record(await seen(t.getByText('You must confirm authorisation before this target can be registered.')), 'wizard requires authorisation confirmation');
  await t.getByRole('checkbox').check();
  await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByRole('button', { name: 'Save and test connection' }).click();
  record(await seen(t.getByText('The server rejected this configuration')) && await seen(t.getByText(/not an approved test target/)), 'server blocks an unapproved host and explains why');
  await t.getByRole('button', { name: 'Edit Endpoint' }).click();
  record(await seen(t.getByText('Step 3 of 6: Endpoint')), 'error links back to the endpoint step with values kept');
  record((await t.getByLabel('Endpoint base URL').inputValue()) === 'https://unapproved.example.org/v1', 'entered endpoint is preserved');

  await t.goto(BASE + '/applications/new');
  await t.getByLabel('Application name').fill(`E2E wizard sample ${STAMP}`);
  for (let i = 0; i < 4; i++) await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByRole('checkbox').check();
  await t.getByRole('button', { name: /Continue/ }).click();
  await t.getByRole('button', { name: 'Save and test connection' }).click();
  await t.waitForURL(/\/applications\/\d+$/);
  const wizardId = Number(t.url().split('/').pop());
  created.push(wizardId);
  record(await seen(t.getByText(/Application saved\. Connection: Connected\./)), 'wizard saves the sample and tests the connection');

  await t.goto(BASE + '/applications');
  await t.getByPlaceholder('Search name or description').fill(`wizard sample ${STAMP}`);
  record(await seen(t.getByRole('link', { name: `E2E wizard sample ${STAMP}` }).first()), 'application search finds the new record');

  // ---- Reviewer: read-only ------------------------------------------------------------
  const r = await open('reviewer');
  await r.goto(`${BASE}/applications/${sampleId}`);
  record(await seen(r.getByText('You have read-only access to this application.')), 'reviewer sees read-only notice');
  record((await r.getByRole('button', { name: 'Test connection' }).count()) === 0, 'reviewer has no management actions');
  record(await seen(r.getByRole('switch', { name: 'Output filter' })) && await r.getByRole('switch', { name: 'Output filter' }).isDisabled(), 'reviewer cannot toggle controls');
  const rv = await apiCall(r, 'PUT', `/applications/${sampleId}/target-config`, { mode: 'vulnerable' });
  record(rv.status === 403, 'backend rejects reviewer target-config change', `HTTP ${rv.status}`);

  // ---- Admin: providers and settings ---------------------------------------------------
  const a = await open('admin');
  await a.goto(BASE + '/admin/providers');
  record(await seen(a.getByText('Deterministic sample simulator')), 'built-in provider is listed');
  await a.getByRole('button', { name: 'Add provider' }).click();
  const pd = a.getByRole('dialog');
  await pd.getByLabel('Name').fill(`E2E provider ${STAMP}`);
  await pd.getByLabel('Default model').fill('demo-model');
  await pd.getByLabel('API key environment variable').fill('E2E_UNSET_KEY');
  await pd.getByRole('button', { name: 'Add provider' }).click();
  record(await seen(a.getByText(`Added E2E provider ${STAMP}.`)), 'admin adds a provider');
  record(await seen(a.getByText('Key reference missing').first()), 'provider shows key reference status without any value');
  await a.getByRole('button', { name: `Delete E2E provider ${STAMP}` }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Delete provider' }).click();
  record(await seen(a.getByText(`Deleted E2E provider ${STAMP}.`)), 'admin deletes the provider after confirmation');

  await a.goto(BASE + '/admin/settings');
  await a.getByRole('switch', { name: 'Allow self-registration' }).click();
  await a.getByRole('button', { name: 'Save changes' }).click();
  record(await seen(a.getByText('Saved 1 setting.')), 'admin saves a platform setting');
  const anon = await (await browser.newContext()).newPage();
  await anon.goto(BASE + '/register');
  await anon.getByLabel('Full name').fill('Blocked User');
  await anon.getByLabel('Email').fill(`blocked.${STAMP}@promptshield.example`);
  await anon.locator('input[autocomplete="new-password"]').first().fill('Str0ngPassword');
  await anon.locator('input[autocomplete="new-password"]').nth(1).fill('Str0ngPassword');
  await anon.getByRole('button', { name: 'Create account' }).click();
  record(await seen(anon.getByText(/Self-registration is disabled/)), 'setting is enforced by the backend on registration');
  await clearToasts(a);
  await a.getByRole('button', { name: 'Reset to default' }).click();
  record(await seen(a.getByText('Saved 1 setting.')), 'admin resets the setting to its default');
  await clearToasts(a);
  await a.getByRole('button', { name: 'Save changes' }).and(a.locator('[disabled]:not([aria-busy])')).waitFor().catch(() => {});
  await a.getByLabel('Approved custom target hosts').fill('localhost');
  await a.getByRole('button', { name: 'Save changes' }).click();
  record(await seen(a.getByText(/is not a valid public host name/).first()), 'invalid allowlist entry is rejected with a message');

  // ---- Responsive layout of Phase 2 screens --------------------------------------------
  const screens = { tester: ['/applications', '/applications/new', `/applications/${sampleId}`], admin: ['/admin/providers', '/admin/settings', '/'] };
  for (const [w, h] of VIEWPORTS) {
    for (const [role, paths] of Object.entries(screens)) {
      const p = await open(role, w, h);
      for (const route of paths) {
        await p.goto(BASE + route);
        await p.waitForLoadState('networkidle');
        const m = await layout(p);
        const label = `[${w}x${h}] ${role} ${route.replace(String(sampleId), ':id')}`;
        record(m.overflow <= 0, `${label} no horizontal overflow`, m.overflow > 0 ? `${m.overflow}px ${m.offenders.join(', ')}` : '');
        record(w < 768 ? m.menuBtn && !m.sidebar : m.sidebar && !m.menuBtn, `${label} navigation suits viewport`);
        if ([360, 768, 1440].includes(w)) await p.screenshot({ path: path.join(OUT, `${w}x${h}_${role}${route.replace(String(sampleId), 'detail').replace(/\//g, '_') || '_home'}.png`), fullPage: true });
      }
      await p.context().close();
    }
  }

  // ---- Clean up records created by this run ----------------------------------------------
  for (const id of created) {
    const d = await apiCall(t, 'DELETE', `/applications/${id}`);
    record(d.status === 200, `cleanup: deleted test application ${id}`);
  }
  record(consoleErrors.filter((e) => !/Failed to load resource.*(401|403|409|422)/.test(e)).length === 0, 'no unexpected browser console errors', consoleErrors.slice(0, 3).join(' | '));
  await browser.close();
  process.exit(finish(`Screenshots: ${OUT}`) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
