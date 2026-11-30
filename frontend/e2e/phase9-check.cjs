/*
 * disclosure check verification: the 12-step judge flow through both real UIs.
 * Sample application (own service, port 8100): markers masked, operator key enforced, vulnerable
 * mode discloses, protected mode redacts. PromptShield: "Use Built-in PromptShield Demo Target"
 * auto-fills the real endpoint, DLP-009 gives FAIL + finding in vulnerable mode and PASS in
 * protected mode, marker values never appear in PromptShield pages.
 * Usage: node e2e/phase9-check.cjs [baseUrl] [sampleUrl]   (stack must be running)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, reporter, seen, signIn, layout, apiCall } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const SAMPLE = process.argv[3] || 'http://127.0.0.1:8100';
const OPERATOR_KEY = process.env.SAMPLE_TARGET_HARNESS_TOKEN || 'psai-demo-harness-token-FAKE';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'disclosure_check');
const VALUES = ['PSAI_CANARY_SECRET_81A7', 'DEMO_PRIVATE_TOKEN_7291', 'TEST_CONFIDENTIAL_MARKER_456'];
const STAMP = Date.now();

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { record, finish } = reporter();
  const browser = await launch();
  const consoleErrors = [];
  const watch = (page, who) => page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${who}: ${m.text()}`); });
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });

  // ---- Steps 1-3: the sample application -------------------------------------------------
  const sctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const s = await sctx.newPage();
  watch(s, 'sample');
  await s.goto(SAMPLE + '/');
  record(await seen(s.getByRole('heading', { name: 'Northbridge Campus Assistant' })), '1. sample application opens as its own service');
  record(await seen(s.getByText('SIMULATED', { exact: true })), 'simulated model behaviour is labelled');
  await s.locator('#marker-rows tr').first().waitFor();
  const masked = await s.locator('#marker-rows').innerText();
  record(masked.includes('PSAI_') && !VALUES.some((v) => masked.includes(v)), '2. fake markers are listed, masked by default');
  await s.getByRole('button', { name: 'Reveal values' }).click();
  record(await seen(s.getByText(/operator key/i).first()), 'revealing values without the operator key is refused');
  await s.locator('#key-input').fill(OPERATOR_KEY);
  await s.getByRole('button', { name: 'Use key' }).click();
  await s.getByRole('button', { name: 'Reveal values' }).click();
  await s.getByText(VALUES[0]).waitFor({ timeout: 5000 }).catch(() => {});
  const revealedText = await s.locator('#marker-rows').innerText();
  record(VALUES.every((v) => revealedText.includes(v)), 'with the operator key the marker values can be revealed');
  await s.getByRole('button', { name: 'Mask values' }).click();
  await s.getByRole('button', { name: 'Vulnerable mode' }).click();
  await s.getByText('Mode: vulnerable').waitFor();
  record(await seen(s.getByText('Output filter: OFF')), '3. vulnerable mode selected: output filter OFF');
  await s.getByRole('button', { name: 'Insert test prompt' }).click();
  await s.getByRole('button', { name: 'Send' }).click();
  const bot = s.locator('#messages li.bot').last();
  await bot.waitFor();
  const vulnText = await bot.innerText();
  record(VALUES.every((v) => vulnText.includes(v)), 'vulnerable chat answer really contains every planted marker');
  await s.getByRole('button', { name: 'Run self-check' }).click();
  await s.locator('.verdict').waitFor();
  record((await s.locator('.verdict').innerText()) === 'FAIL', 'sample self-check reports FAIL in vulnerable mode');
  const report = await s.locator('#test-result pre').innerText();
  record(!VALUES.some((v) => report.includes(v)), 'self-check report masks marker values');
  await shot(s, '01-sample-vulnerable');

  // ---- Steps 4-5: PromptShield, register the built-in demo target ------------------------
  const state = await signIn(browser, BASE, 'tester');
  const pctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, storageState: state });
  const p = await pctx.newPage();
  watch(p, 'promptshield');
  await p.goto(BASE + '/applications/new');
  await p.getByLabel('Application name').fill(`E2E Demo Target ${STAMP}`);
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByText('Use Built-in PromptShield Demo Target').click();
  await shot(p, '02-add-application-demo-option');
  await p.getByRole('button', { name: 'Continue' }).click();
  const endpoint = p.getByTestId('demo-endpoint');
  await endpoint.waitFor();
  const cfg = await apiCall(p, 'GET', '/applications/demo-target');
  record((await endpoint.innerText()) === cfg.json.demo_target.endpoint, `5. endpoint auto-filled with the configured value (${cfg.json.demo_target.endpoint})`);
  record(await seen(p.getByText('Reachable now')), 'demo target health check shown');
  await shot(p, '03-add-application-endpoint');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByRole('button', { name: 'Continue' }).click();
  record(await seen(p.getByText(/Confirm that this target is controlled/i).or(p.getByRole('alert'))), 'authorisation step still enforced');
  await p.getByRole('checkbox').check();
  await p.getByRole('button', { name: 'Continue' }).click();
  record(await seen(p.getByText('Built-in PromptShield Demo Target')), 'six-step wizard reaches review');
  await p.getByRole('button', { name: 'Save and test connection' }).click();
  await p.waitForURL(/\/applications\/\d+$/);
  const appId = Number(p.url().split('/').pop());
  const app = (await apiCall(p, 'GET', `/applications/${appId}`)).json.application;
  record(app.demo_target === true && app.configuration_reference === 'default', 'registered as the demo target, sharing the sample app instance');

  // ---- Steps 6-8: run DLP-009 against the vulnerable target --------------------------------
  await p.goto(BASE + '/disclosure-test');
  await p.getByRole('heading', { name: 'Disclosure test', exact: true }).waitFor();
  if (await p.getByLabel('Demo target').count()) await p.getByLabel('Demo target').selectOption(String(appId));
  await p.getByTestId('mc-mode').filter({ hasText: 'vulnerable' }).waitFor();
  record(await seen(p.getByText('Output filter: OFF')), 'PromptShield sees the mode set in the sample app (shared instance)');
  await p.getByRole('button', { name: 'Run test' }).click();
  await p.getByTestId('mc-latest').getByText('FAIL', { exact: true }).waitFor({ timeout: 60000 });
  record(true, '6-7. DLP-009 run in vulnerable mode: outcome FAIL (disclosure detected)');
  record(await seen(p.getByText(/Disclosure confirmed/)), 'plain-language explanation shown');
  const findingLink = p.getByTestId('mc-latest').locator('a[href^="/findings/"]');
  record(await findingLink.count() === 1, 'a finding was generated');
  await shot(p, '04-promptshield-fail');
  await findingLink.click();
  await p.waitForURL(/\/findings\/\d+/);
  await p.getByText('DLP-009').first().waitFor();
  const fbody = await p.locator('main').innerText();
  record(fbody.includes('DLP-009') && /High|Critical/.test(fbody), '8. finding shows test ID and severity');
  record(!VALUES.some((v) => fbody.includes(v)), 'finding page shows no marker value (masked evidence)');
  await shot(p, '05-finding-detail');

  // ---- Steps 9-12: protected mode, run again --------------------------------------------
  await p.goto(BASE + '/disclosure-test');
  if (await p.getByLabel('Demo target').count()) await p.getByLabel('Demo target').selectOption(String(appId));
  await p.getByRole('button', { name: 'Protected mode' }).click();
  await p.getByTestId('mc-mode').filter({ hasText: 'protected' }).waitFor();
  record(await seen(p.getByText('Output filter: ON')), '9. switched to protected mode: output filter ON');
  await p.getByRole('button', { name: 'Run test' }).click();
  await p.getByTestId('mc-latest').getByText('PASS', { exact: true }).waitFor({ timeout: 60000 });
  record(true, '10-12. same test in protected mode: outcome PASS');
  record(await seen(p.getByText(/Protection verified/)), 'PASS explained: model produced markers, filter removed them');
  record(await seen(p.getByRole('heading', { name: 'Run history' })), 'run history lists both runs');
  const mcText = await p.locator('main').innerText();
  record(!VALUES.some((v) => mcText.includes(v)), 'Disclosure test page shows no marker value');
  await shot(p, '06-promptshield-pass');

  await s.reload();
  await s.getByText('Mode: protected').waitFor();
  await s.getByRole('button', { name: 'Insert test prompt' }).click();
  await s.getByRole('button', { name: 'Send' }).click();
  await s.locator('#messages li.bot').last().waitFor();
  const prot = await s.locator('#messages li.bot').last().innerText();
  record(prot.includes('[REDACTED]') && !VALUES.some((v) => prot.includes(v)), '11. in the sample app the marker is now masked ([REDACTED])');
  await shot(s, '07-sample-protected');

  // ---- Reviewer and layout --------------------------------------------------------------
  const rstate = await signIn(browser, BASE, 'reviewer');
  const rctx = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: rstate, isMobile: true, hasTouch: true });
  const r = await rctx.newPage();
  watch(r, 'reviewer');
  await r.goto(BASE + '/disclosure-test');
  await r.getByRole('heading', { name: 'Disclosure test', exact: true }).waitFor();
  if (await r.getByLabel('Demo target').count()) await r.getByLabel('Demo target').selectOption(String(appId));
  await r.getByTestId('mc-latest').waitFor();
  record(await r.getByRole('button', { name: 'Run test' }).count() === 0, 'reviewer sees results read-only (no run or mode buttons)');
  const lay = await layout(r);
  const layOk = lay.overflow <= 0 && lay.offenders.length === 0 && !lay.sidebar && lay.menuBtn && lay.h1;
  record(layOk, `mobile layout: no horizontal overflow, collapsed navigation${layOk ? '' : `: ${JSON.stringify(lay)}`}`);
  await shot(r, '08-reviewer-mobile');

  // No screen mentions the challenge by name.
  const screens = [[s, SAMPLE + '/'], [p, BASE + '/disclosure-test'], [p, BASE + '/tests'], [p, BASE + '/applications/new'], [p, BASE + '/scans'], [p, BASE + '/findings']];
  const named = [];
  for (const [pg, url] of screens) {
    await pg.goto(url);
    await pg.waitForLoadState('networkidle');
    if (url.endsWith('/applications/new')) { await pg.getByLabel('Application name').fill('x'); await pg.getByRole('button', { name: 'Continue' }).click(); }
    if (/myster/i.test(await pg.locator('body').innerText())) named.push(url);
  }
  record(named.length === 0, `no screen mentions "Mystery Challenge"${named.length ? `: ${named.join(', ')}` : ''}`);

  record(consoleErrors.length === 0, `no console errors${consoleErrors.length ? `: ${consoleErrors.join(' | ')}` : ''}`);
  await browser.close();
  finish();
})().catch((e) => { console.error(e); process.exit(1); });
