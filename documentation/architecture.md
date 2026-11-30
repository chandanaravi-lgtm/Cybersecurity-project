# Architecture

This document describes the implemented architecture and marks parts that later phases add.

## Components and data flow

```
User
 │  browser: React 18 + TypeScript app (role-aware shell; PWA in Phase 7)
 ▼
Caddy (Docker) / Vite proxy (dev)      TLS, security headers, static files, /api -> backend
 ▼
FastAPI backend  (backend/app)
 ├─ api/            thin routers: validation, auth dependency, permission guard
 ├─ core/           settings, Argon2 + token helpers, auth/CSRF dependency, permission matrix,
 │                  error model, rate limiter
 ├─ services/       domain logic: auth, audit, applications/connector, platform settings,
 │                  target validation (SSRF), risk scoring
 ├─ security_tests/ test-definition schema & import validation, category modules, executors,
 │                  OWASP catalogue                                     (wired in Phase 3)
 ├─ evaluators/     canary, policy, RAG access/poisoning, tool safety, robustness (Phase 3-4)
 ├─ integrations/   target adapters: sample_target_v1, openai_chat_v1
 ├─ models/         SQLAlchemy ORM (24 tables)    database/ engine, sessions, seed
 └─ alembic/        migrations
 ▼  HTTP, harness token, X-Target-Instance, no redirects, timeouts
Controlled sample target (sample_target/, separate process, internal network)
   llm/ deterministic simulator + output filter   rag/ fictional KB with document ACL
   mock_tools/ permission + confirmation gateway   sample_data/ fictional documents/records
```

### Request lifecycle (implemented)

1. Middleware assigns a request ID, rejects bodies above `MAX_REQUEST_BYTES`, and adds security
   headers plus `Cache-Control: no-store` on `/api/*`.
2. `get_current_user` reads the session cookie, requires `X-PSAI-Request` on state-changing
   requests, looks up the SHA-256 token digest, checks expiry/revocation and account status.
3. `require(permission)` checks the role's permission set.
4. Routers validate input with Pydantic and call services; services write audit events.
5. Errors are rendered by a single handler into the documented error format.

### Scan execution (Phase 3 design)

An in-process background worker pool executes scans. All state (scan, selected tests with exact
version snapshots, executions, evidence, findings) is persisted, so progress is computed from
execution records and survives a page refresh; scans interrupted by a backend restart are marked
accordingly on start-up. The frontend polls the progress endpoint.

## Database

24 tables created by migration `0001_initial`: the 13 entities required by Part A section A9
(users, applications, test_categories, test_cases, scans, test_executions,
vulnerability_findings, review_records, documents, canary_markers, scan_logs,
benchmark_records, remediation_records) plus user_sessions, password_reset_tokens,
outbox_messages, model_providers, scan_tests, evidence, finding_retests, reports, benchmarks,
audit_events and platform_settings. Foreign keys are enforced (SQLite `PRAGMA foreign_keys=ON`),
and uniqueness constraints prevent duplicate executions per scan test and duplicate findings per
execution.

## Frontend

```
frontend/src/
  app/           App.tsx (routes + guards), navigation.ts (role-aware menus, delivery phase)
  components/    layout/AppShell (sidebar, tablet rail, mobile drawer, offline banner),
                 ui/ Button, Fields, Feedback (Panel, Badge, states, Alert), Dialog, Toast, PageHeader
  contexts/      AuthContext (session probe, login/logout, cache clearing)
  features/      auth, dashboard, admin, settings, common
  services/      api.ts (axios client, CSRF header, error normalisation), typed services
  hooks/ utils/ types/ styles/ test/
```

Breakpoints: mobile < 768 px (top bar + drawer, cards), tablet 768-1023 px (icon rail),
laptop/desktop >= 1024 px (full collapsible sidebar, tables, multi-column grids).

## Key decisions

| Decision | Reason |
|---|---|
| Server-side sessions in HttpOnly cookies | No tokens in JavaScript storage (PWA cache safety), real revocation on logout |
| Custom header CSRF check | Simple and robust with SameSite=Strict cookies and restricted CORS |
| Deterministic sample model by default | Reproducible demonstrations without API keys; real model optional via adapter |
| In-process scan workers | Adequate for the prototype; avoids Redis/Celery while keeping persisted, recoverable state |
| Test definitions as validated data | Imported tests can never execute code |
