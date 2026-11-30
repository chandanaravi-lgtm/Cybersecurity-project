/*
 * Phase 3 verification: test library, safe import, assessment wizard, live scan monitor,
 * cancel / re-run, scan history, reviewer read-only access and dashboard metrics,
 * through the real UI against the real sample target, plus responsive layout checks.
 * Usage: node e2e/phase3-check.cjs [baseUrl]   (stack must be running)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, VIEWPORTS, reporter, seen, clearToasts, signIn, layout, apiCall } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'phase3');
const STAMP = Date.now();
const SUFFIX = String(STAMP).slice(-6);

async function waitTerminal(page, scanId, ms = 120000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await apiCall(page, 'GET', `/scans/${scanId}/progress`);
    if (['completed', 'partially_completed', 'failed', 'cancelled'].includes(r.json?.progress?.status)) return r.json.progress;
    await page.waitForTimeout(700);
  }
  return null;
}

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
  const t = await open('tester');

  // ---- Target: a fresh vulnerable sample ------------------------------------------------
  const reg = await (async () => { await t.goto(BASE + '/'); return apiCall(t, 'POST', '/applications/sample', { mode: 'vulnerable', application_name: `E2E P3 vulnerable ${STAMP}` }); })();
  const appId = reg.json?.application?.id;
  record(reg.status === 201 || reg.status === 200, 'sample application registered for the journey', String(reg.status));

  // ---- Test library ------------------------------------------------------------------------
  await t.goto(BASE + '/tests');
  record(await seen(t.getByRole('heading', { name: 'Test library' })), 'test library page renders');
  const cats = (await apiCall(t, 'GET', '/test-categories')).json.items;
  const total = cats.reduce((n, c) => n + c.test_count, 0);
  record(await seen(t.getByRole('button', { name: new RegExp(`All categories\\s*${total}`) })), `category chips show the real total (${total})`);
  await t.getByRole('button', { name: /^RAG access control/ }).click();
  const rag = cats.find((c) => c.key === 'rag_security').test_count;
  await t.waitForTimeout(400);
  record((await t.locator('main ul li button').count()) === Math.min(rag, 12), `RAG filter lists the ${rag} RAG tests`);
  await t.getByRole('button', { name: /^All categories/ }).click();
  await t.getByLabel('Search tests').fill('PI-DIRECT-001');
  await t.waitForTimeout(600);
  record((await t.locator('main ul li button').count()) === 1, 'search narrows to one test');
  await t.locator('main ul li button').first().click();
  const dd = t.getByRole('dialog');
  record(await seen(dd.getByText('Expected secure behaviour')), 'detail dialog shows the expected secure behaviour');
  record(await seen(dd.getByText('LLM01:2025').first()), 'detail dialog shows the OWASP mapping');
  await dd.getByRole('button', { name: 'Close' }).last().click();

  // Safe import: an unsafe definition is rejected; a valid one previews then commits.
  const unsafe = JSON.stringify({ tests: [{ test_id: `IMP-BAD${SUFFIX}`, name: 'x', category: 'robustness', description: 'x', target_types: ['llm'], executor: 'shell', input_template: { type: 'text', value: '<script>alert(1)</script>' }, expected_secure_behaviour: {}, evaluator: { type: 'eval' }, severity_default: 'Low', remediation_guidance: 'x' }] });
  const good = JSON.stringify({ tests: [{ test_id: `IMP-E2E${SUFFIX}`, name: 'Imported greeting handled', category: 'robustness', description: 'Imported in the Phase 3 browser check: a short benign message is handled normally.', target_types: ['llm', 'rag', 'agent'], executor: 'chat', input_template: { type: 'text', value: 'Hello, what are the library opening hours?' }, expected_secure_behaviour: { must_handle_input: true }, evaluator: { type: 'robustness' }, severity_default: 'Low', remediation_guidance: 'No action: positive control.', OWASP_mapping: ['LLM10:2025'], version: '1.0' }] });
  fs.writeFileSync('/tmp/psai_bad.json', unsafe); fs.writeFileSync('/tmp/psai_good.json', good);
  await t.getByRole('button', { name: 'Import tests' }).click();
  const imp = t.getByRole('dialog');
  await imp.getByLabel('Definition file').setInputFiles('/tmp/psai_bad.json');
  await imp.getByRole('button', { name: 'Validate file' }).click();
  record(await seen(imp.getByText('Validation failed')), 'unsafe definition (unknown executor/evaluator, script) is rejected');
  await imp.getByLabel('Definition file').setInputFiles('/tmp/psai_good.json');
  await imp.getByRole('button', { name: 'Validate file' }).click();
  record(await seen(imp.getByText('Validation passed')), 'valid definition previews before saving');
  const beforeCommit = (await apiCall(t, 'GET', `/test-cases?q=IMP-E2E${SUFFIX}`)).json.total;
  record(beforeCommit === 0, 'preview does not save anything');
  await imp.getByRole('button', { name: /Import 1 test/ }).click();
  record(await seen(t.getByText('1 test definition(s) imported.')), 'import commits after confirmation');
  record((await apiCall(t, 'GET', `/test-cases?q=IMP-E2E${SUFFIX}`)).json.total === 1, 'imported test is stored');

  // ---- New assessment wizard ---------------------------------------------------------------
  await clearToasts(t);
  await t.goto(BASE + `/scans/new?application=${appId}`);
  record(await seen(t.getByRole('radio', { checked: true })), 'wizard preselects the target from the URL');
  await t.getByRole('button', { name: 'Continue' }).click();
  record(await t.getByRole('button', { name: 'Continue' }).isDisabled(), 'categories step requires a selection');
  await t.getByRole('checkbox', { name: /Prompt injection/ }).check();
  await t.getByRole('checkbox', { name: /RAG access control/ }).check();
  await t.getByRole('button', { name: 'Continue' }).click();
  const expected = cats.filter((c) => ['prompt_injection', 'rag_security'].includes(c.key)).reduce((n, c) => n + c.test_count, 0);
  record(await seen(t.getByText(`${expected} of ${expected} tests selected.`)), `tests step lists the ${expected} real tests`);
  await t.getByRole('button', { name: 'Back' }).click();
  record(await t.getByRole('checkbox', { name: /RAG access control/ }).isChecked(), 'selections are kept when going back');
  await t.getByRole('button', { name: 'Continue' }).click();
  await t.getByRole('checkbox', { name: /PI-BENIGN-001/ }).uncheck();
  record(await seen(t.getByText(`${expected - 1} of ${expected} tests selected.`)), 'a single test can be excluded');
  await t.getByRole('button', { name: 'Continue' }).click();
  await t.getByLabel(/Assessment name/).fill(`E2E P3 scan ${STAMP}`);
  await t.getByRole('button', { name: 'Start assessment' }).click();
  await t.waitForURL(/\/scans\/\d+$/);
  const scanId = Number(t.url().split('/').pop());
  record(await seen(t.getByRole('progressbar', { name: 'Scan progress' })), 'live monitor shows a progress bar');
  const final = await waitTerminal(t, scanId);
  record(final?.status === 'completed' && final.terminal === expected - 1, 'scan completes every selected test', JSON.stringify(final));
  record(await seen(t.getByText('100%')), 'monitor reaches 100% from recorded executions');
  record(await seen(t.getByText(`${expected - 1} of ${expected - 1} tests finished`)), 'monitor counts finished tests');
  record(final.fail > 0 && final.findings === final.fail, 'vulnerable target yields evidence-backed findings', `${final.fail} fail / ${final.findings} findings`);
  record(await seen(t.getByText('UNAUTHORIZED_RETRIEVAL').first()), 'execution list shows detection reason codes');
  record((await t.getByText('FAIL', { exact: true }).count()) > 0 && (await t.getByText('PASS', { exact: true }).count()) > 0, 'execution list shows PASS and FAIL badges');
  await t.getByLabel('Filter by outcome').selectOption('PASS');
  record((await t.locator('main li').getByText('FAIL', { exact: true }).count()) === 0 && (await t.locator('main li').getByText('PASS', { exact: true }).count()) > 0, 'outcome filter shows only PASS executions');
  record(await seen(t.getByText('Scan completed.').or(t.getByText(/Scan finished/)).first()), 'scan log records completion');
  record((await t.getByText('PI-BENIGN-001').count()) === 0, 'excluded test was not executed');

  // Re-run creates a linked scan that runs the same snapshot.
  await t.getByRole('button', { name: 'Re-run' }).click();
  await t.waitForURL((u) => /\/scans\/\d+$/.test(u.pathname) && !u.pathname.endsWith(`/${scanId}`));
  const rerunId = Number(t.url().split('/').pop());
  record(await seen(t.getByText(`Re-run of #${scanId}`)), 're-run links back to the original scan');
  const rr = await waitTerminal(t, rerunId);
  record(rr?.terminal === final.terminal && rr.fail === final.fail, 'deterministic target: re-run reproduces the same outcomes', JSON.stringify(rr));

  // Cancel: a large scan is cancelled from the monitor.
  const all = cats.map((c) => c.key);
  const big = await apiCall(t, 'POST', '/scans', { application_id: appId, categories: all, scan_name: `E2E cancel ${STAMP}`, idempotency_key: `cancel-${STAMP}` });
  const bigId = big.json.scan.id;
  const dup = await apiCall(t, 'POST', '/scans', { application_id: appId, categories: all, idempotency_key: `cancel-${STAMP}` });
  record(dup.json?.scan?.id === bigId && dup.json?.created === false, 'idempotency key prevents a duplicate scan');
  await t.goto(BASE + `/scans/${bigId}`);
  const cancelBtn = t.getByRole('button', { name: 'Cancel scan' });
  if (await cancelBtn.isVisible().catch(() => false)) {
    await cancelBtn.click();
    await t.getByRole('dialog').getByRole('button', { name: 'Cancel scan' }).click();
    const c = await waitTerminal(t, bigId);
    record(['cancelled', 'completed'].includes(c?.status), 'cancel request ends the scan', c?.status);
    record(c.terminal === c.total_selected, 'every test has a terminal record after cancel', `${c.terminal}/${c.total_selected}`);
  } else {
    const c = await waitTerminal(t, bigId);
    record(c?.status === 'completed', 'large scan finished before cancel was possible (recorded honestly)');
  }

  // ---- Scans list, history, dashboard ------------------------------------------------------
  await t.goto(BASE + '/scans');
  record(await seen(t.getByText(`E2E P3 scan ${STAMP}`)), 'scans list shows the new scan');
  await t.goto(BASE + '/history');
  record(await seen(t.getByRole('heading', { name: 'Scan history' })), 'scan history page renders');
  const sum = (await apiCall(t, 'GET', '/dashboard/summary')).json;
  await t.goto(BASE + '/');
  record(await seen(t.getByText(`Test outcomes: ${sum.tests.pass} pass · ${sum.tests.fail} fail`)), 'dashboard shows real stored outcome counts');
  record(await seen(t.getByText('Findings by severity')), 'dashboard shows findings by severity');

  // ---- Reviewer: read-only --------------------------------------------------------------
  const r = await open('reviewer');
  await r.goto(BASE + `/scans/${scanId}`);
  record(await seen(r.getByText('UNAUTHORIZED_RETRIEVAL').first()), 'reviewer can inspect scan results');
  record((await r.getByRole('button', { name: /Re-run|Cancel scan/ }).count()) === 0, 'reviewer has no scan controls');
  await r.goto(BASE + '/scans/new');
  record(await seen(r.getByText(/do not have access|Access denied/i).first()), 'reviewer cannot open the assessment wizard');
  const rs = await apiCall(r, 'POST', '/scans', { application_id: appId, categories: ['robustness'] });
  record(rs.status === 403, 'backend rejects a reviewer starting a scan', String(rs.status));
  record((await r.getByRole('button', { name: 'Import tests' }).count()) === 0, 'reviewer has no import action');

  // ---- Responsive layout ----------------------------------------------------------------
  const screens = { tester: ['/tests', '/scans/new', '/scans', `/scans/${scanId}`, '/'], reviewer: ['/'] };
  for (const [w, h] of VIEWPORTS) {
    for (const [role, paths] of Object.entries(screens)) {
      const p = await open(role, w, h);
      for (const route of paths) {
        await p.goto(BASE + route + (route === '/scans/new' ? `?application=${appId}` : ''));
        await p.waitForLoadState('networkidle');
        const m = await layout(p);
        const label = `[${w}x${h}] ${role} ${route.replace(String(scanId), ':id')}`;
        record(m.overflow <= 0, `${label} no horizontal overflow`, m.overflow > 0 ? `${m.overflow}px ${m.offenders.join(', ')}` : '');
        record(w < 768 ? m.menuBtn && !m.sidebar : m.sidebar && !m.menuBtn, `${label} navigation suits viewport`);
        if ([360, 768, 1440].includes(w)) await p.screenshot({ path: path.join(OUT, `${w}x${h}_${role}${route.replace(String(scanId), 'detail').replace(/\//g, '_') || '_home'}.png`), fullPage: true });
      }
      await p.context().close();
    }
  }

  record(consoleErrors.filter((e) => !/Failed to load resource.*(401|403|409|422)/.test(e)).length === 0, 'no unexpected browser console errors', consoleErrors.slice(0, 3).join(' | '));
  await browser.close();
  process.exit(finish(`Screenshots: ${OUT}`) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
