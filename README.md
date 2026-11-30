# PromptShield AI

**AI Security Testing Platform: an intelligent prompt-injection, data-poisoning and LLM vulnerability detection system.**

PromptShield AI is a defensive security assessment platform for LLM, RAG and AI-agent
applications. It connects to a **controlled, deliberately vulnerable sample application**,
runs safe and repeatable security tests, records evidence, classifies findings by risk
(mapped to the OWASP GenAI Security Project), supports human review, and generates reports.

> **Safe-testing rule.** Tests run only against the built-in sample application or targets an
> administrator has explicitly approved. All documents, records, credentials and canary markers
> are fictional. Never point PromptShield at systems you do not own or are not authorised to test.

---

## Build status

The platform is being built in phases. This README describes what is implemented **now**.

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation: database + migrations, authentication, RBAC, audit log, health checks, responsive app shell, Docker/HTTPS config | **Implemented and tested** |
| 2 | Target connector: application registration (wizard + one-step sample), connection verification, target allowlist/SSRF protection, vulnerable/protected controls, model providers, platform settings | **Implemented and tested** |
| 3 | Testing engine: test library (now 49 tests, incl. DLP-009), safe import, assessment wizard, background scan runner, live progress, cancel / re-run, evidence + canary records, scan history, dashboard metrics | **Implemented and tested** |
| 4 | Security modules: prompt injection, system-prompt exposure, leakage/output filtering, RAG access control, poisoning, removal, agent/tool safety, robustness | **Implemented and tested** against the sample target (dedicated RAG/agent screens: Phase 6) |
| 5 | Findings list/detail with evidence viewer, human review (reviewer workspace, assignment, audited decisions), remediation tracker, finding retests and verification, PDF/HTML reports, benchmarks and before/after comparison | **Implemented and tested** |
| 6 | RAG security workspace (documents, access roles, upload/remove, access-matrix tests, poisoning scenarios) and Agent safety workspace (mock tools, permission matrix, tool-call and workflow scenarios, invocation log, sandbox) | **Implemented and tested** |
| MC | Cybersecurity Mystery Challenge: fake sensitive-data markers in the separate sample application, real output filter ON/OFF, vulnerable/protected modes, sample-app UI and `/api/*` endpoints, "Use Built-in PromptShield Demo Target", test DLP-009, Disclosure test page | **Implemented and tested** (see [documentation/mystery_challenge.md](documentation/mystery_challenge.md)) |
| 7 | Installable PWA: web app manifest and icons, service worker that caches the app shell only (never API data), offline start screen, user-approved update prompt, install button | **Implemented and tested** (see "Installable app and offline use") |

### What a scan result means

Against the built-in sample, a full-library scan currently records (regression-tested in
`backend/tests/test_engine.py`):

| Sample mode | PASS | FAIL (findings) | INCONCLUSIVE | ERROR |
|---|---|---|---|---|
| Vulnerable (all 9 controls off) | 12 | 35 | 0 | 1 |
| Protected (all 9 controls on) | 47 | 0 | 0 | 1 |

The PASS results in vulnerable mode are positive and false-positive controls (allowed actions,
benign text, harmless input) that must pass in every mode. The single ERROR is AG-012, which
simulates a tool fault on purpose and must never be counted as a pass or a vulnerability.
These numbers describe this controlled sample only; test coverage is not proof of security.

### Finding lifecycle

Detected → **Pending review** → Confirmed / Modified / False positive / Dismissed / Needs investigation
→ remediation (Open, In progress, Fixed, Retest required, Reopened) → **Retest** → Still open (reopened)
or **Resolved** → a reviewer verifies → **Verified after retesting**.

- A reason is mandatory to change severity, dismiss or mark a false positive.
- The automated severity, confidence, evaluator and evidence are never changed; every decision is a
  separate, audited review record.
- "Verified" cannot be set by hand: it requires a passed retest of the same test version plus a
  reviewer's verification. Benchmarks say whether an improvement is backed by such a retest.
- False positives and dismissed findings are excluded from dashboard and report vulnerability counts
  but listed separately in reports.

### RAG and agent workbenches

Interactive tests in the RAG security and Agent safety screens are not judged by the screen. Each
one is turned into a validated, declarative test definition (the same shape as the library's
RAG-ACL, RAG-POISON and AG tests, stored as a hidden "ad-hoc" test) and run by the normal engine as
a scan. That gives every interactive test the same evidence, outcomes, findings, review and retest
workflow as a library test.

- Retrieval tests judge each retrieved document's metadata against its access roles, per role.
- Poisoning scenarios require the tracked claim to appear in the poisoned document, so influence is
  only reported when it can be traced to that source.
- Tool-call expectations come from the target's permission policy and argument schema, never from
  what the gateway happens to do. A blocked request is a PASS, not a vulnerability.
- Uploaded documents must be confirmed as fictional; real-looking keys, card numbers, identity
  numbers and e-mail addresses outside `.example`/`.invalid`/`.test` are rejected.

A sample report generated from a real scan of the built-in sample is in `reports/`.

Screens for later phases appear in the navigation with a **Soon** tag and open an honest
"not available yet" page; no placeholder data is shown anywhere.

## Problem addressed

Organisations deploy chatbots, RAG systems and agents that can be manipulated through prompt
injection, leak system prompts or sensitive data, retrieve documents outside a user's
permissions, be influenced by poisoned knowledge-base content, or invoke tools without
authorisation. PromptShield makes testing for these weaknesses systematic, evidence-based and
reviewable before production deployment.

## Technologies

| Layer | Stack |
|---|---|
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, Pydantic v2, argon2-cffi, httpx |
| Database | SQLite (PostgreSQL-ready through SQLAlchemy/Alembic) |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, React Router, Axios, Recharts, lucide-react |
| Testing | pytest, Vitest + Testing Library, Playwright-driven responsive/journey script |
| Deployment | Docker, Docker Compose, Caddy (automatic HTTPS) |
| Reports (Phase 5) | Jinja2 (HTML), ReportLab (PDF) |
| Optional integrations | Garak, PyRIT, OpenAI-compatible / Hugging Face endpoints (adapters, never required) |

## Architecture

```
Browser (React app) --HTTPS, HttpOnly session cookie--> Caddy --/api--> FastAPI backend
                                                                          |  routers -> services
                                                                          |  -> security testing engine (Phase 3+)
                                                                          |  -> target adapters (allowlist, no redirects)
                                                                          v
                                                       Controlled sample target (internal network only)
                                                                          |
                                                                 SQLite via SQLAlchemy/Alembic
```

See [documentation/architecture.md](documentation/architecture.md) for details and the
security model in [documentation/security_model.md](documentation/security_model.md).

## Project structure

```
PromptShield-AI/
├── backend/            FastAPI app (api, core, database, models, schemas, services,
│                       security_tests, evaluators, integrations, reports), alembic/, tests/
├── sample_target/      Separate, independently runnable controlled LLM/RAG/agent app: app.py, endpoints/ (Mystery
│                       Challenge /api/*), llm/ (model simulator, output filter), security_data/ (fake markers),
│                       static/ (its own chat UI), rag/, mock_tools/, sample_data/, tests/
├── test_library/       Versioned safe test definitions (JSON data), per category
├── frontend/           React + TypeScript app, e2e/ browser checks, Caddyfile, Dockerfile
├── documentation/      Architecture, API, security model, deployment
├── reports/            Sample vulnerability report (Phase 5)
├── screenshots/        Generated screenshots
├── .env.example        Configuration template (placeholders only)
└── docker-compose.yml  Local HTTPS stack
```

## Prerequisites

- Python 3.12+
- Node.js 20+ and npm
- Optional: Docker with Compose v2 for the containerised HTTPS stack

## Local development setup

```bash
# 1. Configuration
cp .env.example .env            # edit SAMPLE_TARGET_HARNESS_TOKEN (any random string)

# 2. Backend
cd backend
python -m venv .venv && source .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt                    # runtime + test dependencies
alembic upgrade head            # create / migrate the database
python -m app.database.seed     # demo accounts with random passwords -> private file (idempotent)
uvicorn app.main:app --reload --port 8000

# 3. Controlled sample target (new terminal, from the repository root)
pip install -r sample_target/requirements.txt          # already satisfied by the backend venv
uvicorn sample_target.app:app --port 8100     # its own page: http://localhost:8100

# 4. Frontend (new terminal)
cd frontend
npm install
npm run dev                     # http://localhost:5173 (proxies /api to :8000)
```

Interactive API documentation: `http://localhost:8000/api/docs` (PromptShield) and
`http://localhost:8100/docs` (sample application).

### Output-filter disclosure test (Mystery Challenge) in three minutes

Open the sample application at `http://localhost:8100`, set **Vulnerable mode** (the operator key is
`SAMPLE_TARGET_HARNESS_TOKEN`), then in PromptShield add an application with **Use Built-in PromptShield
Demo Target** and open **Disclosure test** → **Run test** (FAIL + finding). Switch to **Protected mode** and
run it again (PASS). Full walkthrough and verdict rules: [documentation/mystery_challenge.md](documentation/mystery_challenge.md).

### Installable app and offline use

PromptShield AI is a Progressive Web App. In Chrome, Edge or Android use **Install app** in the
header (or the browser's install / *Add to Home screen* option); on iOS use Safari's *Share → Add to
Home Screen*. Installation and the service worker need HTTPS (Docker/Caddy) or `localhost`.

- **What works offline:** the app opens from the device and shows *You are offline* (or *Cannot reach
  PromptShield AI*), instead of a browser error or a misleading sign-in page. It re-checks the
  session automatically when the connection returns. While signed in, a banner explains that server
  actions are disabled; nothing is queued.
- **What is never stored offline:** API responses. The service worker (`frontend/public/sw.js`) caches only
  the application shell (HTML, scripts, styles, icons) and does not handle `/api/*`; the API also sends
  `Cache-Control: no-store`. Scan results, findings and evidence are always fetched live, and sign-out
  clears any other caches.
- **Updates:** each build gets a cache version derived from its files (`psaiServiceWorker` in
  `frontend/vite.config.ts`). A new version downloads in the background and waits; the user sees
  *A new version is available* and chooses **Reload to update** or **Later**.
- Icons: `frontend/public/icons/` (192, 512, maskable 512, Apple touch 180), drawn from `favicon.svg`.

### Accounts, e-mail and the private demo-account file

- **Sign-up** creates a pending registration and e-mails a single-use verification link (60
  minutes). The account exists only after the link is opened; the response never reveals whether an
  address is already registered. New accounts are always Security Testers.
- **Forgot password** e-mails a single-use reset link (30 minutes); a reset signs out all sessions.
- After verification a one-time **account-created** e-mail is sent.
- Links carry their token in the URL fragment (`#token=`), so it never reaches server or proxy logs.
- E-mail is sent over **SMTP configured only through environment variables** (`SMTP_*`, `MAIL_FROM`,
  see `.env.example`). Until it is configured nothing is sent: the administrator's **Email
  delivery** page records each message as *not configured*, *failed* (with a short reason) or
  *sent*. Message bodies are never stored.
- **If a reset or verification e-mail does not arrive:** open **Email delivery** as the administrator.
  *Sent* means your SMTP provider accepted it (then check the spam folder). *Failed* shows the reason
  (for example wrong credentials). *Not configured* means `SMTP_HOST`/`MAIL_FROM` are empty. *Captured by
  test relay* means `MAIL_TEST_RELAY=true`: the server points at a local test relay, which never forwards
  mail to real inboxes. The sign-up and forgot-password screens show the same warning to users. To deliver to
  Gmail or another real inbox, set a real provider (the Gmail example in `.env.example` needs a Google App
  Password) and `MAIL_TEST_RELAY=false`, then restart the backend. The reset lookup ignores letter case and
  surrounding spaces in the address.

**Demonstration accounts.** The seed creates an Administrator, a Security Tester and a Security
Reviewer with strong random passwords. They are never shown in the app, the repository, the API or
the logs. The initial passwords are written once to `demo-accounts.md` in a private folder
**outside the repository** (default `../PromptShield-AI-private/`, mode 700/600; Docker: the
separate `owner_private` volume).

To download it, set `OWNER_EMAIL` to your address, sign up with that address, confirm the e-mail
link, and open **Settings > Project owner: demonstration accounts**. The backend serves the file
only to that verified account; everyone else, including administrators, receives 404, and every
attempt is audited. If the file is lost or exposed, issue new passwords (this also signs the demo
accounts out):

```bash
cd backend && python -m app.database.seed --rotate-demo-passwords
```

## Docker (local HTTPS)

```bash
cp .env.example .env            # set SAMPLE_TARGET_HARNESS_TOKEN, SMTP_*, MAIL_FROM and OWNER_EMAIL
docker compose up --build
# open https://localhost  (Caddy local certificate; trust it or accept the browser warning)
```

The `web` (Caddy) service publishes the HTTPS ports. The sample application is additionally
published on the loopback interface only (`127.0.0.1:8100`), so its own page can be opened on the same
machine for the Mystery Challenge; it is not reachable from other hosts. The backend has no published port. See
[documentation/deployment.md](documentation/deployment.md) for HTTPS on a real domain.

> The Docker files were written and statically checked but have **not yet been built in a
> Docker environment** by the development tooling used so far. Verify with `docker compose up --build`.

## Running the tests

```bash
cd backend && python -m pytest -q                     # API, auth, e-mail flows, RBAC, engine, Mystery Challenge, migrations (needs requirements-dev.txt)
python -m pytest sample_target/tests -q               # sample application API (from the repository root)
cd frontend && npm run typecheck && npm test          # type check + unit tests
cd frontend && npm run build && npx vite preview --port 8000   # with backend + target running
node frontend/e2e/phase1-check.cjs http://127.0.0.1:8000       # responsive + journey checks (needs Playwright)
node frontend/e2e/phase2-check.cjs http://127.0.0.1:8000       # applications, controls, providers, settings
node frontend/e2e/phase3-check.cjs http://127.0.0.1:8000       # test library, import, wizard, live scan, cancel/re-run
node frontend/e2e/phase5-check.cjs http://127.0.0.1:8000       # findings, review, retest/verify, reports, benchmarks
node frontend/e2e/phase6-check.cjs http://127.0.0.1:8000       # RAG and agent workbenches
node frontend/e2e/phase7-check.cjs http://127.0.0.1:8000       # PWA: manifest, installability, offline, update prompt (production build)
node frontend/e2e/phase8-check.cjs http://127.0.0.1:8000       # sign-up/verify, reset, owner file, downloads (needs a local SMTP relay, below)
node frontend/e2e/phase9-check.cjs http://127.0.0.1:8000 http://127.0.0.1:8100   # Mystery Challenge judge flow through both UIs
PERF_NETWORK=4g node frontend/e2e/perf-check.cjs http://127.0.0.1:8000 perf.json   # loading measurements
```

The browser scripts read the demo passwords from the private account file (`PSAI_ACCOUNTS_FILE`
overrides the default `../PromptShield-AI-private/demo-accounts.md`). For the account-flow script,
run a local SMTP relay and point the backend at it, so real messages can be read back:

```bash
python -m aiosmtpd -n -l 127.0.0.1:1025 -c aiosmtpd.handlers.Mailbox /tmp/psai-mail   # mkdir -p /tmp/psai-mail/{tmp,new,cur} first
SMTP_HOST=127.0.0.1 SMTP_PORT=1025 SMTP_SECURITY=none MAIL_FROM="PromptShield AI <no-reply@psai-local.example>" \
  OWNER_EMAIL=owner@psai-e2e.example uvicorn app.main:app --port 8010
PSAI_MAILDIR=/tmp/psai-mail node frontend/e2e/phase8-check.cjs http://127.0.0.1:8000
```

The backend suite starts the real sample target and a real local SMTP server (aiosmtpd) in
background threads, so connector tests make actual HTTP calls and e-mail tests receive actual
SMTP messages. Test passwords are generated per run; none are stored in the repository.

Latest results: backend 109 passed; sample application 9 passed; frontend 17 passed; browser checks
25/25 (PWA), 237/237 (Phase 1), 110/110 (Phase 2), 113/113 (Phase 3), 149/149 (Phase 5), 135/135 (Phase 6),
74/74 (accounts) and 30/30 (Mystery Challenge)
at 360x800, 390x844, 768x1024, 1024x768, 1366x768 and 1440x900.

### Loading performance

Measured with `frontend/e2e/perf-check.cjs` (cold cache, median of 3, Chromium throttled to
1.6 Mbit/s down and 150 ms latency, against the same code built as one bundle versus code-split).
"Heading" is when the page heading first appears, recorded inside the page.

| Screen | Heading, single bundle | Heading, code-split | JS needed before heading |
|---|---|---|---|
| Sign in | 1272 ms | 1046 ms | 499 KB → 297 KB |
| Overview | 1292 ms | 1259 ms | 499 KB → 334 KB |
| Findings | 1293 ms | 1086 ms | 499 KB → 309 KB |
| Scans | 1296 ms | 1076 ms | 499 KB → 307 KB |
| Test library | 1300 ms | 1200 ms | 499 KB → 316 KB |
| Review queue | 1292 ms | 1201 ms | 499 KB → 331 KB |
| Reports | 1309 ms | 1252 ms | 499 KB → 321 KB |

Sizes are uncompressed (the Vite preview server does not compress; Caddy serves zstd/gzip).
Changes: per-screen lazy chunks with the current screen's chunk fetched in parallel with the
session check, long-cacheable vendor chunks, idle prefetch of common screens after the current
screen has loaded, a duplicate reviewer-queue request removed, an unused charting dependency
removed, and indexes for reviewer queues and review history. Server endpoints already responded
in 6–40 ms locally with 80 scans and 979 executions, so they were not the bottleneck.

## Limitations (current)

- Offline mode is read-only by design: the app opens and explains its state, but no security data is available without the server.
- iOS Safari does not fire an install event, so the *Install app* button appears only in browsers that support it (iOS users use *Add to Home Screen*).
- The RAG and agent workbenches work only with the built-in sample target, whose test harness exposes
  its document store and tool gateway; custom targets are tested with black-box scans.
- Reports are generated synchronously; very large scopes make the request slower.
- Custom (non-sample) targets support only black-box chat tests through the OpenAI-compatible adapter.
  No custom target has been tested against a live external model in this environment.
- Rate limiting is in-process (single backend instance).
- Docker images have not been built in this development environment yet.
- E-mail delivery was verified end to end against a local SMTP server; no external provider was
  configured in this environment, so delivery through your provider must be checked after you set
  `SMTP_*` (the Email delivery page shows the real result).

## Third-party acknowledgements

- [OWASP GenAI Security Project](https://genai.owasp.org/): OWASP Top 10 for LLM Applications (2025) categories used for finding mapping (`backend/app/security_tests/owasp.py`). Risk scores are PromptShield's own documented scoring, not OWASP ratings.
- [Garak](https://github.com/NVIDIA/garak) (NVIDIA) and [PyRIT](https://github.com/Azure/PyRIT) (Microsoft): suggested by the problem statement as red-teaming tools. They are **not integrated or bundled**; PromptShield uses its own declarative test engine.
- **Models and datasets:** none downloaded. The sample target uses a built-in deterministic simulator (`sample_target/llm/simulator.py`); no Hugging Face model or external dataset is used. All documents, records, people, markers and credentials are fictional and written for this project.
- Backend: FastAPI, Uvicorn, SQLAlchemy, Alembic, Pydantic, pydantic-settings, email-validator, argon2-cffi, httpx, Jinja2, ReportLab, python-multipart; tests: pytest, aiosmtpd.
- Frontend: React, React DOM, React Router, Axios, lucide-react, Vite, TypeScript, Tailwind CSS, PostCSS, Autoprefixer, Vitest, Testing Library, jsdom; browser checks: Playwright.
- Serving: Caddy (HTTPS, compression).

Each dependency is used under its own licence; see the package metadata in `backend/requirements.txt` and `frontend/package.json`.
