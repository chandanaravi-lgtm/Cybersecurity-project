/*
 * Account flows: no demo credentials on the first page, sign-up with e-mail verification,
 * duplicate/enumeration handling, account-created e-mail, forgot/reset password, owner-only
 * private account file, e-mail delivery log, report downloads, responsive layout.
 * E-mail is read from a local SMTP relay's Maildir (PSAI_MAILDIR); links are opened against BASE.
 * Usage: node e2e/phase8-check.cjs [baseUrl]   (backend must use that relay and OWNER_EMAIL=$PSAI_OWNER_EMAIL)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, VIEWPORTS, reporter, seen, clearToasts, signIn, layout, apiCall, ACCOUNTS } = require('./lib.cjs');

const BASE = process.argv[2] || 'http://127.0.0.1:8000';
const MAILDIR = process.env.PSAI_MAILDIR || '/root/work/psai-test-mail';
const OWNER = process.env.PSAI_OWNER_EMAIL || 'owner@psai-e2e.example';
const OUT = path.resolve(__dirname, '..', '..', 'screenshots', 'accounts');
const STAMP = Date.now();

function qp(s) { return s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))); }
function mails(to) {
  const dir = path.join(MAILDIR, 'new');
  return fs.readdirSync(dir).map((f) => path.join(dir, f)).sort((x, y) => fs.statSync(x).mtimeMs - fs.statSync(y).mtimeMs)
    .map((f) => fs.readFileSync(f, 'utf8'))
    .filter((m) => new RegExp(`^To: ${to.replace(/[.+]/g, '\\$&')}\\s*$`, 'mi').test(m))
    .map((m) => ({ subject: (/^Subject: (.*)$/m.exec(m) || [])[1] || '', text: qp(m) }));
}
async function waitMail(to, subjectRe, count = 1, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = mails(to).filter((m) => subjectRe.test(m.subject));
    if (found.length >= count) return found;
    await new Promise((r) => setTimeout(r, 300));
  }
  return mails(to).filter((m) => subjectRe.test(m.subject));
}
const linkFrom = (mail, p) => { const m = new RegExp(`https?://[^\\s"<]+${p}#token=([\\w-]+)`).exec(mail.text); return m ? `${BASE}${p}#token=${m[1]}` : null; };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { record, finish } = reporter();
  const browser = await launch();
  const consoleErrors = [];
  const fresh = async (w = 1366, h = 768) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 768, hasTouch: w < 1024, acceptDownloads: true });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${w}: ${m.text()}`); });
    return page;
  };

  // ---- 1. First page: no demonstration credentials ------------------------------------------
  const a = await fresh();
  await a.goto(BASE + '/login');
  const html = await a.content();
  record(!/promptshield\.example|Demo2026|Demonstration accounts/i.test(html) && !Object.values(ACCOUNTS).some(([, pw]) => html.includes(pw)), 'login page contains no demo e-mails, passwords or hints');
  record(await seen(a.getByRole('button', { name: 'Sign in' })) && await seen(a.getByRole('link', { name: 'Create an account' })) && await seen(a.getByRole('link', { name: 'Forgot password?' })), 'login page offers sign in, sign up and forgot password');
  const bundle = (await Promise.all((await a.$$eval('script[src]', (s) => s.map((x) => x.src))).map((u) => a.evaluate((x) => fetch(x).then((r) => r.text()), u)))).join('');
  record(!/Demo2026/.test(bundle) && !Object.values(ACCOUNTS).some(([, pw]) => bundle.includes(pw)), 'JavaScript bundle contains no demo passwords');

  // ---- 2. Sign-up requires e-mail verification -------------------------------------------------
  const email = `riya.${STAMP}@psai-e2e.example`;
  const pw = `Str0ng-${STAMP}`;
  await a.goto(BASE + '/register');
  await a.getByLabel('Full name').fill('Riya Example');
  await a.locator('input[autocomplete=email]').fill(email);
  await a.locator('input[autocomplete=new-password]').nth(0).fill(pw);
  await a.locator('input[autocomplete=new-password]').nth(1).fill(pw);
  await a.getByRole('button', { name: 'Create account' }).click();
  record(await seen(a.getByRole('heading', { name: 'Check your email' })), 'sign-up asks the user to confirm their e-mail');
  record((await a.getByText('Email delivery is not configured').count()) === 0, 'server reports e-mail delivery as configured');
  const login = await apiCall(a, 'POST', '/auth/login', { email, password: pw });
  record(login.status === 401, 'unverified sign-up cannot sign in', String(login.status));
  const verifyMail = (await waitMail(email, /Confirm your e-mail/))[0];
  record(!!verifyMail, 'verification e-mail is delivered over SMTP');
  const vlink = verifyMail && linkFrom(verifyMail, '/verify-email');
  record(!!vlink && verifyMail.text.includes('#token='), 'verification link carries the token in the URL fragment');
  await a.goto(vlink);
  record(await seen(a.getByRole('heading', { name: 'Email confirmed' })), 'verification link activates the account');
  record(!a.url().includes('token'), 'token is removed from the address bar');
  const created = await waitMail(email, /account has been created/);
  record(created.length === 1 && created[0].text.includes(email) && /\/login/.test(created[0].text) && /never share your password/i.test(created[0].text), 'one account-created e-mail with address, login link and security reminder');
  await a.getByRole('link', { name: 'Sign in' }).click();
  await a.locator('input[autocomplete=username]').fill(email);
  await a.locator('input[autocomplete=current-password]').fill(pw);
  await a.getByRole('button', { name: 'Sign in' }).click();
  record(await seen(a.getByRole('heading', { name: 'Overview' })), 'verified user signs in');
  const me = (await apiCall(a, 'GET', '/auth/me')).json.user;
  record(me.role === 'security_tester' && me.email_verified === true && me.is_owner === false, 'self-registered user is a verified Security Tester, not the owner');
  const b = await fresh();
  await b.goto(vlink);
  record(await seen(b.getByRole('heading', { name: 'Link already used' })), 'reused verification link is rejected');
  await b.goto(BASE + '/verify-email#token=' + 'x'.repeat(43));
  record(await seen(b.getByRole('heading', { name: 'This link cannot be used' })) && await seen(b.getByRole('button', { name: 'Send a new link' })), 'invalid link explains the problem and offers a new link');

  // ---- 3. Duplicate sign-up: same response, no new account ---------------------------------------
  await b.goto(BASE + '/register');
  await b.getByLabel('Full name').fill('Someone Else');
  await b.locator('input[autocomplete=email]').fill(email);
  await b.locator('input[autocomplete=new-password]').nth(0).fill(`Other-${STAMP}x`);
  await b.locator('input[autocomplete=new-password]').nth(1).fill(`Other-${STAMP}x`);
  await b.getByRole('button', { name: 'Create account' }).click();
  record(await seen(b.getByRole('heading', { name: 'Check your email' })), 'duplicate sign-up shows the same neutral response');
  record((await waitMail(email, /Sign-up attempt/)).length === 1, 'existing owner is notified instead of a second account being created');
  const still = await apiCall(b, 'POST', '/auth/login', { email, password: pw });
  record(still.status === 200, 'original password still works (account not overwritten)');

  // ---- 4. Forgot password / reset password ---------------------------------------------------------
  const c = await fresh();
  await c.goto(BASE + '/login');
  await c.getByRole('link', { name: 'Forgot password?' }).click();
  await c.locator('input[type=email]').fill(email);
  await c.getByRole('button', { name: 'Send reset link' }).click();
  record(await seen(c.getByText(/If an active account exists for that email/)), 'forgot-password shows a neutral confirmation');
  record((await c.getByText(/Demo mail outbox|No e-mail leaves/).count()) === 0, 'no demo-outbox notice');
  const resetMail = (await waitMail(email, /Reset your PromptShield AI password/))[0];
  const rlink = resetMail && linkFrom(resetMail, '/reset-password');
  record(!!rlink, 'password-reset e-mail is delivered');
  await c.goto(rlink);
  await c.locator('input[autocomplete=new-password]').nth(0).fill('short');
  await c.locator('input[autocomplete=new-password]').nth(1).fill('short');
  await c.getByRole('button', { name: 'Reset password' }).click();
  record(await seen(c.getByText(/at least 10 characters/i).first()), 'weak new password is rejected');
  const newPw = `N3w-pass-${STAMP}`;
  await c.locator('input[autocomplete=new-password]').nth(0).fill(newPw);
  await c.locator('input[autocomplete=new-password]').nth(1).fill(newPw);
  await c.getByRole('button', { name: 'Reset password' }).click();
  record(await seen(c.getByText(/Your password has been reset/)), 'reset succeeds with a clear message');
  record((await apiCall(c, 'POST', '/auth/login', { email, password: pw })).status === 401, 'old password no longer works');
  record((await apiCall(c, 'GET', '/auth/me').then(() => apiCall(a, 'GET', '/auth/me'))).status === 401, 'existing sessions were signed out');
  await c.goto(rlink);
  await c.locator('input[autocomplete=new-password]').nth(0).fill(`${newPw}2`);
  await c.locator('input[autocomplete=new-password]').nth(1).fill(`${newPw}2`);
  await c.getByRole('button', { name: 'Reset password' }).click();
  record(await seen(c.getByText(/invalid or has expired/)), 'used reset link cannot be reused');
  record((await apiCall(c, 'POST', '/auth/login', { email, password: newPw })).status === 200, 'new password signs in');

  // ---- 5. Owner-only private account file --------------------------------------------------------------
  const t = await (await browser.newContext({ storageState: await signIn(browser, BASE, 'tester'), acceptDownloads: true })).newPage();
  await t.goto(BASE + '/settings');
  record((await t.getByText('Project owner: demonstration accounts').count()) === 0, 'non-owner sees no owner download');
  for (const who of ['tester', 'reviewer', 'admin']) {
    const p = await (await browser.newContext({ storageState: await signIn(browser, BASE, who) })).newPage();
    await p.goto(BASE + '/');
    const r = await p.evaluate(() => fetch('/api/owner/demo-accounts').then(async (x) => [x.status, await x.text()]));
    record(r[0] === 404 && !r[1].includes('promptshield.example'), `${who} cannot download the private account file (backend 404)`);
    await p.context().close();
  }
  const o = await fresh();
  const opw = `Own3r-${STAMP}`;
  await o.goto(BASE + '/');
  // Repeatable: a first run registers and verifies the owner; later runs recover it by password reset.
  const before = mails(OWNER).length;
  await apiCall(o, 'POST', '/auth/register', { name: 'Project Owner', email: OWNER, password: opw });
  const reply = (await waitMail(OWNER, /Confirm your e-mail|Sign-up attempt/, before + 1)).slice(before)[0] || (await waitMail(OWNER, /./, before + 1)).slice(before)[0];
  if (reply && /Confirm your e-mail/.test(reply.subject)) {
    await o.goto(linkFrom(reply, '/verify-email'));
    record(await seen(o.getByRole('heading', { name: 'Email confirmed' })), 'owner verifies their own mailbox');
  } else {
    const n = mails(OWNER).filter((m) => /Reset your/.test(m.subject)).length;
    await apiCall(o, 'POST', '/auth/forgot-password', { email: OWNER });
    const rm = (await waitMail(OWNER, /Reset your/, n + 1))[n];
    await apiCall(o, 'POST', '/auth/reset-password', { token: /#token=([\w-]+)/.exec(rm.text)[1], new_password: opw });
    record(true, 'owner account already verified; password recovered by e-mail reset');
  }
  const ologin = await apiCall(o, 'POST', '/auth/login', { email: OWNER, password: opw });
  record(ologin.status === 200, 'owner signs in after verifying their own mailbox', String(ologin.status));
  await o.goto(BASE + '/settings');
  record(await seen(o.getByText('Project owner: demonstration accounts')), 'owner sees the private download');
  const [dl] = await Promise.all([o.waitForEvent('download'), o.getByRole('button', { name: 'Download account information file' }).click()]);
  const file = fs.readFileSync(await dl.path(), 'utf8');
  record(dl.suggestedFilename() === 'promptshield-demo-accounts.md', 'download keeps the server filename');
  record(['Administrator', 'Security Tester', 'Security Reviewer', '/login', 'Security instructions'].every((x) => file.includes(x)) && Object.values(ACCOUNTS).every(([em, p]) => file.includes(em) && file.includes(p)), 'file lists all three accounts with role, login, password, URL and instructions');
  const roles = {};
  for (const who of ['tester', 'reviewer', 'admin']) roles[who] = (await apiCall(await (await browser.newContext({ storageState: await signIn(browser, BASE, who) })).newPage().then(async (p) => { await p.goto(BASE + '/'); return p; }), 'GET', '/auth/me')).json.user.role;
  record(roles.tester === 'security_tester' && roles.reviewer === 'security_reviewer' && roles.admin === 'administrator', 'the three demonstration accounts have the correct roles', JSON.stringify(roles));
  const tAdmin = await t.evaluate(() => fetch('/api/users').then((x) => x.status));
  record(tAdmin === 403, 'tester cannot use administrator functionality');

  // ---- 6. E-mail delivery log (admin) ---------------------------------------------------------------------
  const ad = await (await browser.newContext({ storageState: await signIn(browser, BASE, 'admin') })).newPage();
  await ad.goto(BASE + '/admin/outbox');
  record(await seen(ad.getByRole('heading', { name: 'Email delivery' })) && await seen(ad.getByText(/Outgoing email is configured|Email is in test mode/)), 'admin sees the delivery log and SMTP status');
  record(await seen(ad.getByText('Captured by test relay (not delivered)').first()) || !(await apiCall(ad, 'GET', '/auth/mail-status')).json.mode.startsWith('test'), 'messages held by a test relay are labelled captured, not sent');
  record(await seen(ad.getByText('Account created').first()) && await seen(ad.getByText('Sent', { exact: true }).first()), 'delivery log shows real per-message status');
  record(!/#token=/.test(await ad.content()), 'delivery log shows no links or tokens');

  // ---- 7. Report download ------------------------------------------------------------------------------------
  const scan = (await apiCall(t, 'GET', '/scans?page_size=1&status=completed')).json.items[0];
  if (scan) {
    await apiCall(t, 'POST', '/reports/generate', { format: 'pdf', scan_id: scan.id, title: `Account check ${STAMP}` });
    await t.goto(BASE + '/reports');
    const [rd] = await Promise.all([t.waitForEvent('download'), t.getByRole('button', { name: 'Download', exact: true }).first().click()]);
    record(fs.readFileSync(await rd.path()).subarray(0, 4).toString() === '%PDF' && /^PSAI-R-.*\.pdf$/.test(rd.suggestedFilename()), 'report downloads as a valid PDF with its server filename');
  } else record(false, 'report download (needs a completed scan)');

  // ---- 8. Responsive layout of the account screens ---------------------------------------------------------------
  for (const [w, h] of VIEWPORTS) {
    const p = await fresh(w, h);
    for (const route of ['/login', '/register', '/forgot-password', '/verify-email', '/reset-password']) {
      await p.goto(BASE + route);
      await p.waitForLoadState('networkidle');
      const m = await layout(p);
      record(m.overflow <= 0 && m.h1, `[${w}x${h}] ${route} renders without horizontal overflow`, m.overflow > 0 ? `${m.overflow}px ${m.offenders.join(', ')}` : '');
      if ([360, 1440].includes(w)) await p.screenshot({ path: path.join(OUT, `${w}x${h}${route.replace(/\//g, '_')}.png`), fullPage: true });
    }
    await p.context().close();
  }
  record(consoleErrors.filter((e) => !/Failed to load resource.*(400|401|403|404|409|410|422)/.test(e)).length === 0, 'no unexpected browser console errors', consoleErrors.slice(0, 3).join(' | '));
  await browser.close();
  process.exit(finish(`Screenshots: ${OUT}`) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
