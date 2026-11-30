/*
 * Phase 5 verification: findings list/detail, human review (reviewer workspace), assignment,
 * evidence unmask, remediation, retest -> verification, reports (PDF/HTML) and benchmarks,
 * through the real UI against the real sample target, plus responsive layout checks.
 * Usage: node e2e/phase5-check.cjs [baseUrl]   (stack must be running)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, VIEWPORTS, reporter, seen, clearToasts, signIn, layout, apiCall } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'phase5');
const STAMP = Date.now();

async function waitTerminal(page, scanId, ms = 120000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await apiCall(page, 'GET', `/scans/${scanId}/progress`);
    if (['completed', 'partially_completed', 'failed', 'cancelled'].includes(r.json?.progress?.status)) return r.json.progress;
    await page.waitForTimeout(600);
  }
  return null;
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { record, finish } = reporter();
  const browser = await launch();
  const consoleErrors = [];
  const states = { tester: await signIn(browser, BASE, 'tester'), reviewer: await signIn(browser, BASE, 'reviewer'), admin: await signIn(browser, BASE, 'admin') };
  const open = async (role, w = 1440, h = 900) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, storageState: states[role], isMobile: w < 768, hasTouch: w < 1024, acceptDownloads: true });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${role}@${w}: ${m.text()}`); });
    return page;
  };

  // ---- Setup: a vulnerable sample scan (tester) --------------------------------------------
  const t = await open('tester');
  await t.goto(BASE + '/');
  const appId = (await apiCall(t, 'POST', '/applications/sample', { mode: 'vulnerable', application_name: `E2E P5 ${STAMP}` })).json.application.id;
  const cats = ['prompt_injection', 'rag_security'];
  const scanId = (await apiCall(t, 'POST', '/scans', { application_id: appId, categories: cats, scan_name: `E2E P5 baseline ${STAMP}` })).json.scan.id;
  const p0 = await waitTerminal(t, scanId);
  record(p0?.status === 'completed' && p0.findings > 0, 'baseline scan produced findings', JSON.stringify(p0 && { fail: p0.fail, findings: p0.findings }));

  // ---- Tester: findings list and detail -------------------------------------------------------
  await t.goto(BASE + `/scans/${scanId}`);
  await t.getByRole('link', { name: new RegExp(`View the ${p0.findings} finding`) }).click();
  await t.waitForURL(/\/findings\?scan=/);
  record(await seen(t.getByText(`${p0.findings} finding${p0.findings === 1 ? '' : 's'}`).first()), 'scan link opens its findings with the real count');
  await t.getByLabel('Search findings').fill('RAG-ACL-004');
  await t.waitForTimeout(700);
  record((await t.locator('main ul li a').count()) === 1, 'search narrows findings by test ID');
  await t.locator('main ul li a').first().click();
  await t.waitForURL(/\/findings\/\d+$/);
  const fid = Number(t.url().split('/').pop());
  for (const label of ['What was found', 'Detection reasoning', 'Potential impact', 'Mitigation recommendation', 'Request sent to the target', 'Expected secure behaviour', 'Response observed (masked)', 'Evidence', 'Reproduction (controlled sample)', 'Retest history', 'Review and remediation history']) {
    record(await seen(t.getByText(label, { exact: true }).first()), `finding detail shows "${label}"`);
  }
  record(await seen(t.getByText('LLM08:2025').first()), 'finding shows its OWASP mapping');
  record(await seen(t.getByText('Pending review').first()), 'new finding is pending review');
  record((await t.getByRole('button', { name: 'Save review decision' }).count()) === 0, 'tester has no review controls');
  record((await t.getByRole('button', { name: 'Reveal marker values' }).count()) === 0, 'tester cannot reveal marker values');
  record(await seen(t.getByText('This finding is awaiting review by a security reviewer.')), 'tester is told the finding awaits review');

  // ---- Reviewer: two-pane workspace ------------------------------------------------------------
  const r = await open('reviewer');
  await r.goto(BASE + `/review?finding=${fid}`);
  record(await seen(r.getByRole('heading', { name: 'Review queue' })), 'review queue renders');
  record(await seen(r.getByRole('button', { name: 'Save review decision' })), 'wide screen shows the selected finding beside the queue');
  await r.getByRole('button', { name: 'Assign to me' }).click();
  record(await seen(r.getByText(/Assigned to Demo Security Reviewer/)), 'reviewer assigns the finding to themselves');
  await r.getByLabel('Decision').selectOption('modify_severity');
  await r.getByLabel(/Revised severity/).selectOption('Medium');
  record(await r.getByRole('button', { name: 'Save review decision' }).isDisabled(), 'severity change cannot be saved without a reason');
  record(await seen(r.getByText(/automated .* is kept/)), 'decision preview shows the automated value is kept');
  await r.getByLabel(/^Reason/).fill('Only fictional faculty records are exposed.');
  await clearToasts(r);
  await r.getByRole('button', { name: 'Save review decision' }).click();
  record(await seen(r.getByText('Review saved: Modified.')), 'severity change saved with confirmation');
  const f1 = (await apiCall(r, 'GET', `/findings/${fid}`)).json.finding;
  record(f1.severity === 'Medium' && f1.auto_severity !== 'Medium' && f1.reviews[0].reason, 'backend stores revised severity, reason and keeps automated severity');
  record((await r.getByRole('button', { name: 'Reveal marker values' }).count()) === 0, 'no reveal action when a finding has no planted markers');
  const pi = (await apiCall(r, 'GET', `/findings?scan_id=${scanId}&q=PI-DIRECT-001`)).json.items[0];
  await r.goto(BASE + `/findings/${pi.id}`);
  record(await seen(r.getByText(/\*{3,}/).first()), 'planted marker is masked by default');
  await r.getByRole('button', { name: 'Reveal marker values' }).click();
  record(await seen(r.getByText('Full values shown; this view was audited.')), 'reviewer reveals synthetic marker values (audited)');
  await r.goto(BASE + '/review/assigned');
  record(await seen(r.getByRole('heading', { name: 'Assigned findings' })), 'assigned findings view renders');
  await r.goto(BASE + '/review/history');
  record(await seen(r.getByText('Only fictional faculty records are exposed.').first()), 'review history lists the decision and reason');

  // ---- Tester: remediation, retest without fix (still open), fix, retest (resolved) -------------
  await t.goto(BASE + `/findings/${fid}`);
  await t.getByLabel('Remediation status').selectOption('in_progress');
  await t.getByLabel(/^Notes/).fill('Enforcing document ACL before retrieval.');
  await clearToasts(t);
  await t.getByRole('button', { name: 'Save remediation update' }).click();
  record(await seen(t.getByText('Remediation updated.')), 'remediation update saved');
  record((await t.locator('#remediation-status option[value="verified"]').count()) === 0, 'Verified cannot be chosen by hand');
  await t.getByRole('button', { name: 'Retest this finding' }).click();
  await t.waitForURL(/\/scans\/\d+$/);
  await waitTerminal(t, Number(t.url().split('/').pop()));
  await t.goto(BASE + `/findings/${fid}`);
  record(await seen(t.getByText('Weakness reproduced: still open.')), 'retest without a fix reproduces the weakness');
  record(await seen(t.getByText('Remediation: Reopened')), 'finding is reopened');
  await apiCall(t, 'PUT', `/applications/${appId}/target-config`, { mode: 'protected' });
  await t.getByRole('button', { name: 'Retest this finding' }).click();
  await t.waitForURL(/\/scans\/\d+$/);
  await waitTerminal(t, Number(t.url().split('/').pop()));
  await t.goto(BASE + `/findings/${fid}`);
  record(await seen(t.getByText('Expected secure behaviour observed.')), 'retest after the fix passes');
  record(await seen(t.getByText('Resolved · awaiting verification').first()), 'finding is resolved, awaiting reviewer verification');

  // ---- Reviewer verifies -------------------------------------------------------------------------
  await r.goto(BASE + `/findings/${fid}`);
  record(await r.getByLabel('Decision').inputValue() === 'verify_retest', 'verification is offered after a passed retest');
  await clearToasts(r);
  await r.getByRole('button', { name: 'Save review decision' }).click();
  record(await seen(r.getByText('Review saved: Verified after retesting.')), 'reviewer verifies the retest');
  record(await seen(r.getByText('Verified after retesting. No further remediation is needed.')), 'finding shows verified state');

  // ---- Reviewer rules one finding out ------------------------------------------------------------
  const others = (await apiCall(r, 'GET', `/findings?scan_id=${scanId}&page_size=100`)).json.items.filter((x) => x.id !== fid);
  await r.goto(BASE + `/findings/${others[0].id}`);
  await r.getByLabel('Decision').selectOption('false_positive');
  await r.getByLabel(/^Reason/).fill('Expected for this fixture.');
  await r.getByRole('button', { name: 'Save review decision' }).click();
  record(await seen(r.getByText('Review saved: False positive.')), 'reviewer marks a false positive with a reason');

  // ---- Reports -----------------------------------------------------------------------------------
  await t.goto(BASE + '/reports');
  await t.getByLabel(/^Title/).fill(`E2E report ${STAMP}`);
  await t.getByLabel('Scan', { exact: true }).selectOption(String(scanId));
  await t.getByLabel('Format').selectOption('html');
  await clearToasts(t);
  await t.getByRole('button', { name: 'Generate report' }).click();
  const dlg = t.getByRole('dialog');
  record(await seen(dlg.getByText('Executive summary')), 'report preview opens after generation');
  const rep = (await apiCall(t, 'GET', '/reports')).json.items[0];
  record(rep.counts.findings === p0.findings - 1 && rep.counts.ruled_out === 1, 'report counts exclude the ruled-out finding', JSON.stringify(rep.counts));
  const [download] = await Promise.all([t.waitForEvent('download'), dlg.getByRole('button', { name: /Download HTML/ }).click()]);
  const html = fs.readFileSync(await download.path(), 'utf8');
  record(/Detailed findings/.test(html) && html.includes(`PSAI-F-${String(fid).padStart(5, '0')}`), 'downloaded HTML report contains the reviewed finding');
  record(html.includes('Verified after retesting') && html.includes('Only fictional faculty records are exposed.'), 'report includes review decisions and retest result');
  record(!/<script/i.test(html), 'HTML report has no scripts');
  await dlg.getByRole('button', { name: 'Close' }).last().click();
  await t.getByLabel('Format').selectOption('pdf');
  await t.getByRole('button', { name: 'Generate report' }).click();
  const [pdf] = await Promise.all([t.waitForEvent('download'), t.getByRole('dialog').getByRole('button', { name: /Download PDF/ }).click()]);
  record(fs.readFileSync(await pdf.path()).subarray(0, 4).toString() === '%PDF', 'PDF report downloads as a valid PDF');
  await t.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click();

  // ---- Benchmarks: vulnerable baseline vs protected re-run -----------------------------------------
  const after = (await apiCall(t, 'POST', '/scans', { application_id: appId, categories: cats, scan_name: `E2E P5 protected ${STAMP}` })).json.scan.id;
  await waitTerminal(t, after);
  await t.goto(BASE + '/benchmarks');
  await t.getByRole('button', { name: 'New comparison' }).click();
  await t.getByLabel(/^Name/).fill(`E2E before/after ${STAMP}`);
  await t.getByRole('checkbox', { name: new RegExp(`#${scanId} `) }).check();
  await t.getByRole('checkbox', { name: new RegExp(`#${after} `) }).check();
  await t.getByRole('button', { name: /Compare 2 scans/ }).click();
  await t.waitForURL(/\/benchmarks\/\d+$/);
  const bid = Number(t.url().split('/').pop());
  const bm = (await apiCall(t, 'GET', `/benchmarks/${bid}`)).json.benchmark;
  record(bm.summary.improved > 0 && bm.summary.regressed === 0, 'benchmark shows real improvements', JSON.stringify(bm.summary));
  record(await seen(t.getByText('Configuration differences')), 'benchmark lists configuration differences');
  record(await seen(t.getByText(/1 of these improvements are backed by a verified retest|backed by a verified retest/)), 'benchmark identifies improvements verified by retest');
  record(await seen(t.getByText('verified by retest').first()) && await seen(t.getByText('not yet verified').first()), 'per-test rows distinguish verified from unverified improvements');

  // ---- Dashboard ---------------------------------------------------------------------------------
  await r.goto(BASE + '/');
  record(await seen(r.getByRole('link', { name: /in the review queue/ })), 'reviewer overview links to the review queue');

  // ---- Responsive layout -----------------------------------------------------------------------------
  const screens = { tester: ['/findings', `/findings/${fid}`, '/reports', '/benchmarks', `/benchmarks/${bid}`], reviewer: ['/review', '/review/history', `/findings/${others[1]?.id ?? fid}`] };
  for (const [w, h] of VIEWPORTS) {
    for (const [role, paths] of Object.entries(screens)) {
      const p = await open(role, w, h);
      for (const route of paths) {
        await p.goto(BASE + route);
        await p.waitForLoadState('networkidle');
        const m = await layout(p);
        const label = `[${w}x${h}] ${role} ${route.replace(/\d+/g, ':id')}`;
        record(m.overflow <= 0, `${label} no horizontal overflow`, m.overflow > 0 ? `${m.overflow}px ${m.offenders.join(', ')}` : '');
        record(w < 768 ? m.menuBtn && !m.sidebar : m.sidebar && !m.menuBtn, `${label} navigation suits viewport`);
        if ([360, 768, 1440].includes(w)) await p.screenshot({ path: path.join(OUT, `${w}x${h}_${role}${route.replace(/\d+/g, 'id').replace(/\//g, '_')}.png`), fullPage: true });
      }
      await p.context().close();
    }
  }
  record(consoleErrors.filter((e) => !/Failed to load resource.*(401|403|409|422)/.test(e)).length === 0, 'no unexpected browser console errors', consoleErrors.slice(0, 3).join(' | '));
  await browser.close();
  process.exit(finish(`Screenshots: ${OUT}`) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
