# Screenshots

Captured by the browser verification scripts in `frontend/e2e/` against a running stack, at
mobile (360x800), tablet (768x1024) and desktop (1440x900) sizes. All data shown is synthetic.

| Folder | Produced by | Shows |
|---|---|---|
| `phase1/` | `phase1-check.cjs` | Sign in (no demo credentials), sign up, forgot password, role dashboards, help, settings, admin users and audit log |
| `phase2/` | `phase2-check.cjs` | Applications list, add-application wizard, application detail with security controls, providers, platform settings |
| `phase3/` | `phase3-check.cjs` | Test library, new-assessment wizard, scans list, live scan monitor, overview metrics |
| `phase5/` | `phase5-check.cjs` | Findings list and detail with evidence, reviewer workspace, review history, reports, benchmarks |
| `phase6/` | `phase6-check.cjs` | RAG security workspace (documents, access tests) and Agent safety workspace (permissions, scenarios, invocation log) |
| `accounts/` | `phase8-check.cjs` | Sign in, sign up / check your email, verify-email, forgot and reset password screens |
| `disclosure_check/` | `phase9-check.cjs` | Sample application in vulnerable and protected mode, "Use Built-in PromptShield Demo Target" option and auto-filled endpoint, disclosure test FAIL and PASS, finding detail, reviewer on mobile |
| `pwa/` | `phase7-check.cjs` | Offline start screen (desktop and 360 px phone) and the update prompt |
