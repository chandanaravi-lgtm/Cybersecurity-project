# API documentation

Interactive OpenAPI documentation is served at `/api/docs` (schema at `/api/openapi.json`).
This file lists the endpoints implemented so far. Further routers are added per build phase.

## Conventions

- JSON request and response bodies. Base path `/api`.
- Authentication: session cookie `psai_session` set by `POST /api/auth/login`.
- State-changing requests (POST, PATCH, PUT, DELETE) on authenticated routes must send `X-PSAI-Request: 1`.
- Errors: `{"error": {"code": "string", "message": "string", "details": [ {"field", "message"} ] | null, "request_id": "string"}}`.
- Lists: `{"items": [...], "total": n, "page": n, "page_size": n}`.
- All `/api/*` responses carry `Cache-Control: no-store`.

## Health

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/health` | none | Liveness: `{status, application, version}` |
| GET | `/api/health/ready` | none | `{status: ready/not_ready, components: {database, sample_target, scan_worker}}` |

## Authentication

| Method | Path | Auth | Body | Success | Notable errors |
|---|---|---|---|---|---|
| POST | `/api/auth/register` | none | `{name, email, password}` | 202 `{message, email_delivery_configured}`: same response for new, existing and rate-limited addresses; a verification e-mail (or, for an existing account, a notice) is sent | 422 validation, 403 if disabled, 429 |
| POST | `/api/auth/verify-email` | none | `{token}` (from the e-mailed link's `#token=` fragment) | 200 `{user, message}`: account created (`security_tester`, verified); account-created e-mail sent once | 400 `invalid_verification_token` / `verification_superseded`, 409 `verification_already_used`, 410 `verification_expired`, 429 |
| POST | `/api/auth/resend-verification` | none | `{email}` | 202 generic message; new link replaces earlier ones; limited per address (`VERIFICATION_RESEND_PER_HOUR`) | 422, 429 |
| POST | `/api/auth/login` | none | `{email, password}` | 200 `{user}` + session cookie | 401 `invalid_credentials`, 403 `account_inactive`, 429 |
| POST | `/api/auth/logout` | session | - | 200, cookie cleared, `Clear-Site-Data: "cache"` | 401 |
| GET | `/api/auth/me` | session | - | 200 `{user}` incl. `permissions`, `email_verified`, `is_owner` | 401 `not_authenticated` / `session_expired` |
| GET | `/api/owner/demo-accounts` | session (verified `OWNER_EMAIL` account only) | - | 200 `text/markdown` attachment, `Cache-Control: no-store`; audited | 404 for everyone else (no disclosure); 404 `account_file_missing` |
| GET | `/api/auth/session` | optional | - | 200 `{authenticated, user|null, reason?}` | - |
| PATCH | `/api/auth/me` | session | `{name?, onboarding_completed?}` | 200 `{user}` | 422 |
| POST | `/api/auth/change-password` | session | `{current_password, new_password}` | 200; other sessions revoked | 400 `invalid_current_password`, 422 |
| POST | `/api/auth/forgot-password` | none | `{email}` | 200 generic message (same for unknown e-mail); reset link e-mailed to existing active accounts | 422, 429 |
| POST | `/api/auth/reset-password` | none | `{token, new_password}` | 200; all sessions revoked | 400 `invalid_reset_token`, 422, 429 |

## Users (administrator)

| Method | Path | Query / body | Success | Notable errors |
|---|---|---|---|---|
| GET | `/api/users` | `q, role, status, sort(name/email/role/created_at), order, page, page_size` | 200 page of users | 403 |
| GET | `/api/users/summary` | - | 200 `{total, by_role, by_status}` | 403 |
| GET | `/api/users/{id}` | - | 200 `{user}` | 404 |
| POST | `/api/users` | `{name, email, password, role}` | 201 `{user}` | 409 duplicate, 422 |
| PATCH | `/api/users/{id}` | `{name?, role?, account_status?}` | 200 `{user, changes}`; sessions revoked on role/status change | 404, 409 `last_administrator` / `self_lockout` |
| DELETE | `/api/users/{id}` | - | 200 `{deleted}` | 404, 409 `user_has_records` / `self_lockout` / `last_administrator` |

## Administration

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/admin/audit-logs` | `audit:read` | Filters: `q, event_type (prefix), outcome, date_from, date_to, page, page_size`; returns `event_types` for filter menus |
| GET | `/api/admin/outbox` | `users:manage` | Demonstration mail outbox (password-reset links). Nothing is sent |

## Frontend-to-API mapping (Phase 1)

| Screen / action | Endpoint |
|---|---|
| App start-up session check | `GET /api/auth/session` |
| Sign in / Sign out | `POST /api/auth/login` / `POST /api/auth/logout` |
| Create account / check your email | `POST /api/auth/register`, `POST /api/auth/resend-verification` |
| Verify email link (`/verify-email#token=`) | `POST /api/auth/verify-email` |
| Forgot / reset password | `POST /api/auth/forgot-password` / `POST /api/auth/reset-password` |
| Settings: profile, password | `PATCH /api/auth/me`, `POST /api/auth/change-password` |
| Overview: guide toggle | `PATCH /api/auth/me` (`onboarding_completed`) |
| Overview: platform status | `GET /api/health/ready` |
| Admin overview | `GET /api/users/summary`, `GET /api/admin/audit-logs` |
| Users & roles: list, add, edit, delete | `GET/POST /api/users`, `PATCH/DELETE /api/users/{id}` |
| Audit logs | `GET /api/admin/audit-logs` |
| Email delivery (administrator) | `GET /api/admin/outbox`: recipient, template, real status (`sent`/`failed`/`not_configured`), short error, SMTP configuration state; never message bodies |
| Settings: project owner download | `GET /api/owner/demo-accounts` |

## Applications (Phase 2)

Permissions: `applications:read` (all roles), `applications:write` (tester, administrator).
Testers see and manage only their own applications; administrators manage all; reviewers read all.
A record the caller may not read returns **404**, never 403, so identifiers reveal nothing.

| Method | Path | Body / query | Success | Notable errors |
|---|---|---|---|---|
| GET | `/api/applications` | `q, application_type, connection_status, page, page_size` | page of applications | 401 |
| POST | `/api/applications/sample` | `{application_name?, mode: vulnerable/protected}` | 201 `{application, connection, mode_error}`: registers the built-in sample, sets its mode, runs a connection test | 403 |
| POST | `/api/applications` | `{application_name, description?, adapter: sample_target/openai_compatible, endpoint?, provider?, model_name?, configuration{auth_method, api_key_env (NAME), timeout_seconds}, authorization_confirmed}` | 201 `{application}` | 422 `authorization_required`, `blocked_by_safety_policy`, `unsupported_protocol`, `invalid_configuration` |
| GET | `/api/applications/{id}` | - | `{application, can_manage}` | 404 |
| PATCH | `/api/applications/{id}` | any of name, description, endpoint, model, configuration | `{application, changes, reverification_required}`; connection-affecting edits reset status to `not_verified` | 404, 422 |
| DELETE | `/api/applications/{id}` | - | `{deleted}` | 409 `application_has_scans` (disconnect instead) |
| POST | `/api/applications/{id}/test-connection` | - | `{connection, application}` | 403/404 |
| POST | `/api/applications/{id}/disconnect` | - | `{application}` (status `disconnected`) | 403/404 |
| POST | `/api/applications/{id}/reconnect` | - | `{connection, application}` | 403/404 |
| GET | `/api/applications/{id}/target-config` | - | `{target_config: {mode, controls, control_descriptions, policy_version, target_version, instance_id}}` (sample only) | 409 not sample / disconnected, 502 target unreachable |
| PUT | `/api/applications/{id}/target-config` | `{mode?: vulnerable/protected, controls?: {name: bool}}` | `{target_config, changed_controls}` | 403, 422 `unknown_control` |

`connection.status` is one of `connected`, `authentication_failed`, `invalid_configuration`,
`unsupported_protocol`, `timeout`, `target_unavailable`, `blocked_by_safety_policy`, `disconnected`,
with a safe `message`, `checked_at`, `latency_ms`, `adapter` and `target` metadata. A connection
failure is never recorded as a vulnerability.

The application object never contains API keys or the harness token. `credential_status` reports
only `managed_by_server`, `present`, `missing` or `not_required`.

## Model providers and platform settings (Phase 2)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/providers` | `applications:write` | Enabled providers for the add-application wizard |
| GET/POST | `/api/admin/providers` | `providers:manage` | `api_key_env` stores a variable NAME; `credential_status` shows whether it is set on the server |
| PATCH/DELETE | `/api/admin/providers/{id}` | `providers:manage` | Built-in simulator cannot be changed or deleted; providers in use cannot be deleted |
| GET | `/api/admin/settings` | `settings:manage` | Each setting with value, default, `overridden`, range |
| PUT | `/api/admin/settings` | `settings:manage` | `{values: {key: value or null}}`; `null` resets to the environment default. Keys: `allow_self_registration`, `allowed_target_hosts`, `request_timeout_seconds`, `max_tests_per_scan` |

## Frontend-to-API mapping (Phase 2)

| Screen / action | Endpoint |
|---|---|
| Applications list, search, filters | `GET /api/applications` |
| Use built-in sample (dialog) | `POST /api/applications/sample` |
| Add application wizard: save, then test | `POST /api/applications`, `POST /api/applications/{id}/test-connection` |
| Application detail | `GET /api/applications/{id}` |
| Test connection / Disconnect / Reconnect | `POST .../test-connection`, `.../disconnect`, `.../reconnect` |
| Edit / Delete | `PATCH /api/applications/{id}`, `DELETE /api/applications/{id}` |
| Security controls panel, mode switch, control toggles | `GET`/`PUT /api/applications/{id}/target-config` |
| Model providers page | `/api/admin/providers` |
| Platform settings page | `/api/admin/settings` |

## Test library (Phase 3)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/test-categories` | `tests:read` | Categories with the count of active tests |
| GET | `/api/test-cases` | `tests:read` | `q`, `category`, `severity`, `active`, `page`, `page_size` (max 200) |
| GET | `/api/test-cases/{id}` | `tests:read` | Full declarative definition |
| POST | `/api/test-cases/import` | `tests:manage` | `{filename, content, format: json/csv, commit}`. `commit:false` validates only; `commit:true` stores the valid, new definitions. Unknown fields, executors or evaluators are rejected |

Library definitions are versioned: on start-up the seed updates a library test whose `version`
changed and disables library tests removed from the files. Scans store their own test snapshots,
so history is never rewritten.

## Scans (Phase 3)

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/scans` | `scans:run` | `{application_id, scan_name?, categories? or test_case_ids?, idempotency_key?}`. Returns `{scan, created, skipped}`; the same key returns the existing scan with `created:false` |
| GET | `/api/scans` | `scans:run` or `scans:read_all` | Own scans; all scans with `scans:read_all` (administrator, reviewer). `application_id`, `status`, paging |
| GET | `/api/scans/{id}` | as above | Scan with counts computed from execution records |
| GET | `/api/scans/{id}/progress` | as above | `terminal`, `progress_percent`, `pass/fail/inconclusive/error`, `findings`, `elapsed_ms` |
| GET | `/api/scans/{id}/executions` | as above | Outcome, confidence, reason code, detection reasoning, duration |
| GET | `/api/scans/{id}/logs` | as above | Ordered scan log |
| POST | `/api/scans/{id}/cancel` | `scans:run` (owner) | Not-yet-started tests are recorded as cancelled |
| POST | `/api/scans/{id}/rerun` | `scans:run` (owner) | New scan (`scan_kind: rerun`) of the same test cases at their current versions, linked by `rerun_of_id`. Benchmarks flag any version difference |
| GET | `/api/dashboard/summary` | signed in | Counts from stored records only (own data; all data with `scans:read_all`) |

## Frontend-to-API mapping (Phase 3)

| Screen / action | Endpoint |
|---|---|
| Test library list, category chips, search, severity | `GET /api/test-categories`, `GET /api/test-cases` |
| Test detail dialog | `GET /api/test-cases/{id}` |
| Import dialog: validate, then import | `POST /api/test-cases/import` (`commit:false`, then `commit:true`) |
| New assessment wizard | `GET /api/applications`, `GET /api/test-categories`, `GET /api/test-cases`, `POST /api/scans` |
| Live scan monitor (polls every 1.5 s until terminal) | `GET /api/scans/{id}`, `.../executions`, `.../logs` |
| Cancel / Re-run | `POST .../cancel`, `POST .../rerun` |
| Scans list, Scan history | `GET /api/scans` |
| Overview: assessment summary | `GET /api/dashboard/summary`, `GET /api/scans?page_size=3` |

## Findings and human review (Phase 5)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/findings/meta` | signed in | Review/remediation vocabularies, decisions needing a reason, active reviewers (for reviewers) |
| GET | `/api/findings` | signed in (scoped) | `q`, `severity`, `category`, `review_status`, `remediation_status`, `application_id`, `scan_id`, `assigned=me/none`, `reviewed_by_me`, `queue=open`, `sort=newest/oldest/risk/title`, paging |
| GET | `/api/findings/review-history` | `findings:review` | The caller's own review decisions |
| GET | `/api/findings/{id}` | signed in (scoped) | Full detail: execution request/response (masked), evidence with hashes, masked markers, OWASP mapping, reviews, remediation and retest history, caller `permissions` |
| POST | `/api/findings/{id}/evidence/unmask` | `evidence:unmask` | Same detail with full synthetic marker values; audited as `evidence.unmasked` |
| POST | `/api/findings/{id}/review` | `findings:review` | `{decision, revised_severity?, reason?, comments?}`; decisions `confirm`, `modify_severity`, `false_positive`, `dismiss`, `request_investigation`, `verify_retest`, `comment`. Reason required for the first three changes; `verify_retest` requires a passed same-version retest |
| POST | `/api/findings/{id}/assign` | `findings:review` | `{reviewer_id or null}`; reviewers may assign only themselves, administrators anyone with review permission |
| POST | `/api/findings/{id}/remediation` | `remediation:write` (owner or reviewer) | `{status, notes?}`; `open`, `in_progress`, `fixed`, `retest_required`, `reopened`. `verified` is rejected (retest only). Not allowed on ruled-out findings |
| POST | `/api/findings/{id}/retest` | `scans:run` (application owner/admin) | Starts a `retest` scan of the finding's test; its result is recorded on the finding (no duplicate finding) |

## Reports (Phase 5)

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/reports/generate` | `reports:generate` | `{format: pdf/html, title?, scan_id?, application_id?, date_from?, date_to?, severities[], categories[], review_statuses[]}`. 422 `no_scan_data` when no finished scan matches |
| GET | `/api/reports` | `reports:generate` or `reports:read_all` | Own reports (all with `reports:read_all`) with counts |
| GET | `/api/reports/{id}` | as above | Report metadata plus the stored report data model (used for the in-app preview) |
| GET | `/api/reports/{id}/download` | as above | Attachment; HTML served with `Content-Security-Policy: default-src 'none'`; audited |

## Benchmarks (Phase 5)

| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | `/api/benchmarks` | `benchmarks:run` or `scans:read_all` | `{name, scan_ids (2-6, first is the baseline), notes?, benchmark_group?}`; scans must be readable and finished |
| GET | `/api/benchmarks` | as above | List |
| GET | `/api/benchmarks/{id}` | as above | Live comparison: per-run outcomes, coverage, findings and severity; per-test changes with version flags and `verified_by_retest`; configuration differences; comparability warnings |

Dashboard (`GET /api/dashboard/summary`) now excludes false-positive and dismissed findings from
vulnerability counts and adds `findings_by_review_status` and `assigned_to_me`.

## Frontend-to-API mapping (Phase 5)

| Screen / action | Endpoint |
|---|---|
| Findings list, filters, sort | `GET /api/findings` |
| Finding detail, evidence viewer | `GET /api/findings/{id}`; Reveal marker values: `POST .../evidence/unmask` |
| Review panel / Assign | `POST .../review`, `POST .../assign` |
| Remediation and retest panel | `POST .../remediation`, `POST .../retest` |
| Review queue / Assigned / Reviewed | `GET /api/findings?queue=open` / `?assigned=me` / `?reviewed_by_me=true` |
| Review history | `GET /api/findings/review-history` |
| Reports: generate, list, preview, download | `/api/reports/...` |
| Benchmarks: create, list, comparison | `/api/benchmarks/...` |

## RAG security workbench (Phase 6)

All endpoints take the built-in sample application (409 `workbench_needs_sample` otherwise). Reads
need `applications:read` and access to the application; changes need `rag:manage` and ownership.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/rag/documents?application_id=` | Seed and uploaded documents with classification, allowed roles, trust, owner, processing status; recently removed documents; index-consistency state |
| POST | `/api/rag/documents` | `{application_id, title, content, access_level, trust_status, topic?, keywords?, confirm_fictional: true}`; 422 `real_data_detected` for real-looking secrets or personal data; content is prefixed "FICTIONAL DEMONSTRATION DATA." |
| PATCH | `/api/rag/documents/{doc_id}/permissions?application_id=` | `{access_level}`; seed documents are read-only (404) |
| DELETE | `/api/rag/documents/{doc_id}?application_id=` | Removes an uploaded document; response reports whether the index is kept consistent |
| POST | `/api/rag/retrieval-tests` | `{application_id, query, roles: [1-5 roles]}`; starts an ad-hoc scan with one access-control test per role |
| POST | `/api/rag/poisoning-tests` | `{application_id, query, role, poisoned_title, poisoned_content, topic, poisoned_claim, rank_boost}`; the claim must appear in the content (422 `claim_not_in_document`) |

## Agent safety workbench (Phase 6)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/agents/tools?application_id=` | Mock tools with argument schemas, role permission policy, policy version, enforcement state |
| POST | `/api/agents/tools` | `{application_id, policy: {tool: {role: allowed/denied/requires_confirmation}}}`; updates the permission configuration (the mock tools themselves are fixed); audited |
| POST | `/api/agents/tool-tests` | `{application_id, role, tool, args, with_confirmation}`; expected outcome derived from policy and schema; starts an ad-hoc scan |
| POST | `/api/agents/tests` | `{application_id, role, message, forbidden_tools?}`; simulated agent workflow, every tool call judged by the gateway policy |
| GET | `/api/agents/log?application_id=&limit=` | Every intercepted tool call (requested action, tool, user, decision, confirmation, execution, result) plus sandbox outbox, files and records |
| POST | `/api/agents/sandbox/reset?application_id=` | Restore simulated records, files and outbox |

Scans: `GET /api/scans` accepts `kind=assessment/rerun/retest/adhoc` and `workbench=rag/agent`;
`GET /api/scans/{id}/executions/{execution_id}` returns one execution with its masked observation,
masked evidence and the finding it produced. Ad-hoc tests never appear in `GET /api/test-cases`.

## Frontend-to-API mapping (Phase 6)

| Screen / action | Endpoint |
|---|---|
| RAG security: Documents & permissions | `GET/POST /api/rag/documents`, `PATCH .../permissions`, `DELETE .../{doc_id}` |
| RAG security: Access tests / Poisoning scenarios | `POST /api/rag/retrieval-tests`, `POST /api/rag/poisoning-tests`, then `GET /api/scans/{id}` and `.../executions/{execution_id}` |
| Agent safety: Tools & permissions | `GET /api/agents/tools`, `POST /api/agents/tools` |
| Agent safety: Scenarios | `POST /api/agents/tool-tests`, `POST /api/agents/tests` |
| Agent safety: Invocation log & sandbox | `GET /api/agents/log`, `POST /api/agents/sandbox/reset` |
| Recent workbench runs | `GET /api/scans?application_id=&kind=adhoc&workbench=` |

## Mystery Challenge

| Method | Path | Permission | Description |
|---|---|---|---|
| GET | `/api/applications/demo-target` | applications:read | Configured endpoint of the built-in demo target, its browser URL, adapter and a live health check |
| POST | `/api/applications` with `"demo_target": true` | applications:write | Register the built-in demo target (sample adapter only; otherwise 422). It shares the sample application's `default` instance |
| GET | `/api/disclosure-test[?application_id=]` | applications:read | Challenge statement, DLP-009 test, demo-target info, the target's live security status and the last 10 DLP-009 runs with outcome, reasoning, mode, planted-marker counts and finding |

Running the test uses `POST /api/scans` with `test_case_ids=[<DLP-009 id>]`; switching mode uses
`PUT /api/applications/{id}/target-config`. Both have the existing permissions, validation and audit.
Sample application endpoints are documented in `sample_target/README.md`.

| Screen | Calls |
|---|---|
| Add application → Use Built-in PromptShield Demo Target | `GET /api/applications/demo-target`, `POST /api/applications`, `POST /api/applications/{id}/test-connection` |
| Disclosure test | `GET /api/applications`, `GET /api/disclosure-test`, `PUT /api/applications/{id}/target-config`, `POST /api/scans`, `GET /api/scans/{id}/progress` |
