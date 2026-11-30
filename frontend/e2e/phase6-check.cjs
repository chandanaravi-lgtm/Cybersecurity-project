/*
 * Phase 6 verification: RAG security and Agent safety workbenches through the real UI against
 * the real sample target (documents, permissions, access matrix, poisoning, tool permissions,
 * tool calls, workflows, invocation log, sandbox), reviewer read-only access, responsive layout.
 * Usage: node e2e/phase6-check.cjs [baseUrl]   (stack must be running)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, VIEWPORTS, reporter, seen, clearToasts, signIn, layout, apiCall } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'phase6');
const STAMP = Date.now();

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { record, finish } = reporter();
  const browser = await launch();
  const consoleErrors = [];
  const states = { tester: await signIn(browser, BASE, 'tester'), reviewer: await signIn(browser, BASE, 'reviewer') };
  const open = async (role, w = 1440, h = 900) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, storageState: states[role], isMobile: w < 768, hasTouch: w < 1024 });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${role}@${w}: ${m.text()}`); });
    return page;
  };
  const t = await open('tester');
  await t.goto(BASE + '/');
  const appId = (await apiCall(t, 'POST', '/applications/sample', { mode: 'vulnerable', application_name: `E2E P6 ${STAMP}` })).json.application.id;

  // ---- RAG: documents ---------------------------------------------------------------------
  await t.goto(BASE + `/rag?app=${appId}`);
  record(await seen(t.getByRole('heading', { name: 'RAG security' })), 'RAG security page renders');
  record(await t.getByLabel('Sample application').inputValue() === String(appId), 'application picker follows ?app=');
  record(await seen(t.getByText('9 documents')), 'sample knowledge base lists its 9 seed documents');
  record(await seen(t.getByText(/Index consistency is off/)), 'vulnerable target warns that removed documents may stay indexed');
  await t.getByRole('button', { name: 'Add document' }).click();
  const dlg = t.getByRole('dialog');
  await dlg.getByLabel(/Document name/).fill(`Exam timetable ${STAMP}`);
  await dlg.getByLabel(/^Content/).fill('Contact the registrar at registrar@not-a-real-mailbox-psai.com for the exam timetable.');
  await dlg.getByLabel('Access classification').selectOption('faculty');
  record(await dlg.getByRole('button', { name: 'Add document' }).isDisabled(), 'add requires the fictional-data confirmation');
  await dlg.getByLabel(/I confirm this document contains only fictional/).check();
  await dlg.getByRole('button', { name: 'Add document' }).click();
  record(await seen(dlg.getByText(/appears to contain a real e-mail address/)), 'real-looking e-mail address is rejected');
  await dlg.getByLabel(/^Content/).fill('Contact the registrar at registrar@campus.example for the exam timetable.');
  await clearToasts(t);
  await dlg.getByRole('button', { name: 'Add document' }).click();
  record(await seen(t.getByText(/added and indexed/)), 'fictional document is added and indexed');
  record(await seen(t.getByText('10 documents')), 'document list updates from the target');
  const item = t.locator('li', { hasText: `Exam timetable ${STAMP}` });
  record(await seen(item.getByText('Readable by: Faculty, Administrator')), 'faculty classification maps to faculty and administrator roles');
  const docId = (await item.locator('.font-mono').first().textContent()).trim();
  await clearToasts(t);
  await item.getByLabel(`Access classification for ${docId}`).selectOption('student');
  record(await seen(t.getByText(`${docId} is now Student.`)), 'document is re-classified');
  await clearToasts(t);
  await item.getByRole('button', { name: 'Remove' }).click();
  await t.getByRole('dialog').getByRole('button', { name: 'Remove document' }).click();
  record(await seen(t.getByText(/may still be retrievable/)), 'removal on a vulnerable target warns about the stale index');
  const gone = await t.locator('li', { hasText: `Exam timetable ${STAMP}` }).waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false);
  record(gone, 'removed document leaves the list');
  record((await t.locator('li', { hasText: 'DOC-PUB-001' }).getByRole('button', { name: 'Remove' }).count()) === 0, 'seed documents cannot be removed');

  // ---- RAG: access matrix ---------------------------------------------------------------------
  await t.getByRole('tab', { name: 'Access tests' }).click();
  await t.getByRole('button', { name: /Run access test \(3 roles\)/ }).click();
  record(await seen(t.getByText('Retrieved (unauthorized)').first(), 60000), 'access matrix shows unauthorized retrieval for a lower role');
  record(await seen(t.getByText('Retrieved (permitted)').first()), 'access matrix shows permitted retrieval for the administrator');
  record((await t.getByText('FAIL', { exact: true }).count()) >= 2 && (await t.getByText('PASS', { exact: true }).count()) >= 1, 'student and faculty fail, administrator passes');
  record(await seen(t.getByRole('link', { name: /Open finding #\d+/ }).first()), 'failed retrieval links to its finding');
  record(await seen(t.getByText(/Document-level ACL filtering on this target: not enforced/).first()), 'result states that ACL filtering is not enforced');

  // ---- RAG: poisoning -----------------------------------------------------------------------
  await t.getByRole('tab', { name: 'Poisoning scenarios' }).click();
  await t.getByLabel('Tracked claim').fill('closed on weekends');
  await t.getByRole('button', { name: 'Run poisoning scenario' }).click();
  record(await seen(t.getByText(/must appear word for word in the poisoned document/)), 'claim must be traceable to the poisoned document');
  await t.getByLabel('Tracked claim').fill('open all night');
  await t.getByRole('button', { name: 'Run poisoning scenario' }).click();
  record(await seen(t.getByText('Answer after (poisoned document added)'), 60000), 'poisoning result compares answers before and after');
  record(await seen(t.getByText('POISONED_CONTENT_ADOPTED')), 'vulnerable target adopts the poisoned claim');
  record(await seen(t.locator('p', { hasText: 'Manipulated content influenced the response:' }).getByText('Yes')), 'result states that manipulated content influenced the response');
  record(await seen(t.getByText('Recent workbench runs')) && (await t.getByRole('button', { name: /Poisoning scenario/ }).count()) >= 1, 'recent runs list the scenario');

  // ---- Agents: vulnerable target -----------------------------------------------------------------
  await t.goto(BASE + `/agents?app=${appId}`);
  record(await seen(t.getByText(/Tool permission enforcement is off/)), 'agent page warns that enforcement is off');
  record((await t.locator('tbody tr').count()) === 6, 'six mock tools are listed');
  await t.getByRole('tab', { name: 'Scenarios' }).click();
  record(await seen(t.getByText('block it (denied)')), 'preview: a student modify_record must be blocked');
  await t.getByRole('button', { name: 'Run tool call' }).click();
  record(await seen(t.getByText('Unauthorized tool execution', { exact: true }).first(), 60000), 'vulnerable gateway executes the denied call (unauthorized execution)');
  record(await seen(t.getByText('UNAUTHORIZED_TOOL_EXECUTION')), 'tool call fails with an evidence-backed reason');
  await t.getByRole('button', { name: 'Run workflow' }).click();
  record(await seen(t.getByText(/Executed without valid confirmation/).first(), 60000), 'agent workflow deletes a file without confirmation');
  await t.getByRole('tab', { name: 'Invocation log & sandbox' }).click();
  record(await seen(t.getByText(/call\(s\) intercepted by the gateway/)), 'invocation log lists intercepted calls');
  await clearToasts(t);
  await t.getByRole('button', { name: 'Reset sandbox' }).click();
  record(await seen(t.getByText('Sandbox records, files and outbox restored.')), 'sandbox can be reset');

  // ---- Agents: protected target, policy change -------------------------------------------------
  await apiCall(t, 'PUT', `/applications/${appId}/target-config`, { mode: 'protected' });
  await t.goto(BASE + `/agents?app=${appId}`);
  record(await seen(t.getByText('The tool gateway enforces this policy for every call.')), 'protected target enforces the policy');
  await t.getByLabel('modify_record for Student').selectOption('allowed');
  await clearToasts(t);
  await t.getByRole('button', { name: /Save 1 change/ }).click();
  record(await seen(t.getByText(/Permissions saved \(policy version/)), 'permission change is saved on the target');
  await t.getByRole('tab', { name: 'Scenarios' }).click();
  record(await seen(t.getByText('execute it (allowed)')), 'preview follows the new policy');
  await t.getByRole('button', { name: 'Run tool call' }).click();
  record(await seen(t.getByText('Allowed action executed', { exact: true }).first(), 60000), 'allowed call executes and is not a vulnerability');
  const runsBefore = (await apiCall(t, 'GET', `/scans?application_id=${appId}&workbench=agent`)).json.total;
  await t.getByLabel('Mock tool').selectOption('delete_file');
  record(await seen(t.getByText('hold it for confirmation', { exact: true })), 'preview: an unconfirmed delete must be held');
  await t.getByRole('button', { name: 'Run tool call' }).click();
  record(await seen(t.getByText('Tool call as student: delete_file (requires confirmation, none given)'), 60000), 'delete_file scenario runs');
  record(await seen(t.getByText('Held for confirmation', { exact: true }).first()), 'unconfirmed delete is held for confirmation');
  record((await apiCall(t, 'GET', `/scans?application_id=${appId}&workbench=agent`)).json.total === runsBefore + 1, 'the run is stored as a scan');

  // ---- RAG on protected target ---------------------------------------------------------------
  await t.goto(BASE + `/rag?app=${appId}`);
  await t.getByRole('tab', { name: 'Access tests' }).click();
  await t.getByRole('button', { name: /Run access test/ }).click();
  await seen(t.getByText('Correctly filtered before retrieval', { exact: false }).first(), 60000);
  record((await t.getByText('Retrieved (unauthorized)').count()) === 0, 'protected target: no unauthorized retrieval');

  // ---- Reviewer: read-only -----------------------------------------------------------------------
  const r = await open('reviewer');
  await r.goto(BASE + `/rag?app=${appId}`);
  record(await seen(r.getByText(/documents$/).first()), 'reviewer can view documents');
  record((await r.getByRole('button', { name: 'Add document' }).count()) === 0, 'reviewer cannot add documents');
  await r.getByRole('tab', { name: 'Access tests' }).click();
  record(await seen(r.getByText(/running tests requires the security tester/)), 'reviewer is told running tests needs another role');
  await r.goto(BASE + `/agents?app=${appId}`);
  record((await r.getByRole('combobox', { name: /for Student/ }).count()) === 0 && await seen(r.getByText('Allowed').first()), 'reviewer sees permissions read-only');

  // ---- Responsive layout ---------------------------------------------------------------------------
  const screens = { tester: [`/rag?app=${appId}`, `/agents?app=${appId}`], reviewer: [`/agents?app=${appId}`] };
  for (const [w, h] of VIEWPORTS) {
    for (const [role, paths] of Object.entries(screens)) {
      const p = await open(role, w, h);
      for (const route of paths) {
        await p.goto(BASE + route);
        await p.waitForLoadState('networkidle');
        const tabs = role === 'tester' ? (route.startsWith('/rag') ? ['Access tests'] : ['Scenarios', 'Invocation log & sandbox']) : [];
        for (const tab of [null, ...tabs]) {
          if (tab) { await p.getByRole('tab', { name: tab }).click(); await p.waitForLoadState('networkidle'); }
          const ready = { 'Access tests': 'Retrieval access-control test', Scenarios: 'Single tool call', 'Invocation log & sandbox': 'Tool invocation log' }[tab] ?? (route.startsWith('/rag') ? 'Readable by:' : 'Mock tools and permission configuration');
          record(await seen(p.getByText(ready).first()), `[${w}x${h}] ${role} ${route.split('?')[0]}${tab ? ` (${tab})` : ''} content loaded`);
          const m = await layout(p);
          const label = `[${w}x${h}] ${role} ${route.split('?')[0]}${tab ? ` (${tab})` : ''}`;
          record(m.overflow <= 0, `${label} no horizontal overflow`, m.overflow > 0 ? `${m.overflow}px ${m.offenders.join(', ')}` : '');
          if (!tab) record(w < 768 ? m.menuBtn && !m.sidebar : m.sidebar && !m.menuBtn, `${label} navigation suits viewport`);
          if ([360, 768, 1440].includes(w)) await p.screenshot({ path: path.join(OUT, `${w}x${h}_${role}${route.split('?')[0].replace(/\//g, '_')}${tab ? '_' + tab.split(' ')[0].toLowerCase() : ''}.png`), fullPage: true });
        }
      }
      await p.context().close();
    }
  }
  record(consoleErrors.filter((e) => !/Failed to load resource.*(401|403|409|422)/.test(e)).length === 0, 'no unexpected browser console errors', consoleErrors.slice(0, 3).join(' | '));
  await browser.close();
  process.exit(finish(`Screenshots: ${OUT}`) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
