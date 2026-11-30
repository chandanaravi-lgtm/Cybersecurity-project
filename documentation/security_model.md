# Security model (Phases 1-2)

This document covers the controls that are implemented and tested now. Controls for the testing
engine, evidence and the PWA cache are added with their phases.

## Authentication

| Control | Implementation | Verified by |
|---|---|---|
| Password hashing | Argon2id (`argon2-cffi` defaults) | `test_passwords_and_session_tokens_are_not_stored_in_plain_text` |
| Password policy | 10-128 characters, letters and digits; enforced server-side (mirrored in the UI) | `test_registration_creates_least_privileged_role_and_validates_input` |
| Sessions | Opaque 256-bit random token in an `HttpOnly`, `SameSite=Strict`, `Path=/api` cookie (`Secure` when `COOKIE_SECURE=true`); only the SHA-256 digest is stored | `test_login_sets_httponly_session_cookie_and_me_returns_role` |
| Expiry and revocation | Server-side expiry (default 8 h); logout revokes; role/status change, password change and reset revoke all sessions | `test_logout_revokes_session_server_side`, `test_expired_session_is_rejected` |
| Login errors | One generic message for unknown e-mail and wrong password; dummy hash verification equalises timing | `test_invalid_login_gives_same_generic_error_for_unknown_and_wrong_password` |
| Rate limits | Login, registration, forgot/reset password per client (sliding window) | `test_login_rate_limit` |
| Password reset | Single-use random token (stored as digest), 30-minute expiry, identical response whether or not the account exists; link delivered to the demo outbox | `test_password_reset_flow_is_single_use_and_revokes_sessions`, `test_expired_reset_token_rejected` |
| Account status | Inactive accounts cannot sign in or use existing sessions | `test_inactive_account_cannot_sign_in` |

## CSRF

Cookie authentication with `SameSite=Strict`, plus a required custom header
(`X-PSAI-Request: 1`) on every state-changing request. Cross-site forms cannot set custom
headers, and CORS is limited to configured origins. Verified by
`test_state_changing_request_without_csrf_header_is_rejected`.

## Authorization

Roles: `administrator`, `security_tester`, `security_reviewer`. The permission matrix lives in
`backend/app/core/permissions.py`. Every protected route depends on `require(<permission>)`, so
checks happen on the server for each request. Hiding a button in the UI is never relied on.
Self-registration always creates the least-privileged role (`security_tester`); unknown fields
such as `role` are rejected. Administrators cannot demote, deactivate or delete themselves, and
the last active administrator is protected. Verified in `tests/test_rbac.py`.

## API hardening

- Pydantic validation on all input (`extra="forbid"`), consistent error body
  `{"error": {"code", "message", "details", "request_id"}}` with no stack traces.
- Request body limit (`MAX_REQUEST_BYTES`, default 1 MB) returns 413.
- `Cache-Control: no-store` on every `/api/*` response so private data is not cached by the
  browser or a future service worker; logout also sends `Clear-Site-Data: "cache"`, and the
  frontend clears non-shell Cache Storage and session storage on login and logout.
- Security headers: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS when served over HTTPS.
- `/api/health/ready` reports component status only (no paths, versions or connection strings).

## Audit logging

`audit_events` records authentication (success and failure), registration, profile and password
changes, password-reset requests, and user administration, with actor, entity, outcome, request
ID and timestamp. Keys that look like passwords, tokens, secrets or marker values are replaced
with `[omitted]` before storage. Administrators can search and filter the log.

## Target safety and the connector (Phase 2)

| Control | Implementation | Verified by |
|---|---|---|
| Approved targets only | The built-in sample target, or https hosts an administrator lists in *Approved custom target hosts* (platform setting; env `ALLOWED_TARGET_HOSTS` is the default). Everything else is `blocked_by_safety_policy` before any record is saved | `test_con003_con007_invalid_or_unapproved_endpoints_are_rejected` |
| SSRF protection | Hostnames are resolved and every address checked; loopback, private, link-local, multicast, reserved and cloud-metadata addresses are rejected unless the URL is the configured sample target. Embedded credentials, query strings and non-http(s) schemes are rejected | `test_approved_host_that_resolves_to_private_address_is_blocked` |
| Re-validation | Adapters re-check the target on every request and never follow redirects | `target_adapters.py` |
| Authorisation consent | Registration requires an explicit confirmation that the target is controlled and authorised | `test_registration_requires_authorisation_confirmation` |
| Secret handling | Keys are never stored: applications and providers keep only the NAME of a server environment variable, and responses report only whether it is set. The harness token never leaves the server | `test_responses_never_expose_harness_token`, `test_model_providers_store_only_env_var_names` |
| Failures are not findings | Timeouts, unreachable targets and authentication failures are connection states, never vulnerabilities | `test_con004_*`, `test_con005_*` |
| Record-level access | Other users' applications return 404; reviewers are read-only; every change is audited | `test_con006_users_without_permission_cannot_change_connections` |
| Target isolation | Each registered application gets its own sample-target instance; mode changes are real server-side state | `test_mode_switch_changes_server_side_controls_and_is_isolated_per_application` |

## Findings, review and reports (Phase 5)

| Control | Implementation | Verified by |
|---|---|---|
| Original result preserved | Engine writes `auto_severity`, `auto_confidence`, evaluator and evidence once; reviews are separate `ReviewRecord` rows | `test_rev002_rev005_*`, `test_rev007_*` |
| Reviewer-only decisions | `findings:review` (reviewer, administrator); testers get 403 | `test_rev004_non_reviewer_cannot_review` |
| Mandatory justification | Reason required to change severity, dismiss or mark a false positive | `test_rev002_*`, `test_rev003_*` |
| Audit trail | Every review, assignment, remediation change, retest, evidence reveal, report generation and download is an audit event | `test_rev006_*`, `test_report_access_control` |
| Evidence integrity | Evidence is stored masked at source with a SHA-256 hash; there is no update or delete route | `test_rev007_*` |
| Marker reveal | Full synthetic marker values only for `evidence:unmask`, via POST, audited; never in default views or reports | `test_rev007_*`, `test_html_report_uses_real_data_and_contains_no_secrets` |
| No unverified "fixed" claims | `verified` only after a passed same-version retest and a reviewer's verification | `test_retest_lifecycle_still_open_then_verified` |
| Record-level access | Testers see findings, reports and benchmarks for their own scans and applications only (404 otherwise) | `test_testers_only_see_their_own_findings`, `test_report_access_control` |
| Safe report files | HTML is autoescaped, has no scripts, is served as an attachment with `default-src 'none'`; downloads resolve only inside the reports directory | `test_html_report_*` |

## RAG and agent workbenches (Phase 6)

| Control | Implementation | Verified by |
|---|---|---|
| Sample target only | Workbench endpoints refuse non-sample applications; they need the controlled harness | `test_workbench_permissions_and_sample_only` |
| Fictional data only | Upload requires confirmation; real-looking keys, private keys, card numbers (Luhn), identity numbers and real e-mail addresses are rejected; content is labelled fictional | `test_document_management_and_synthetic_data_guard` |
| No parallel evaluation path | Interactive tests are validated declarative definitions run by the engine as scans, with the same evaluators, evidence and findings | `test_retrieval_access_matrix_checks_each_role`, `test_adhoc_findings_can_be_retested` |
| Honest expectations | Tool-call expectations come from the configured policy and schema; blocked requests pass; poisoning needs a claim traceable to the poisoned source | `test_tool_call_expectations_follow_the_policy`, `test_poisoning_scenario_needs_traceable_claim_and_compares_modes` |
| Isolation | Poisoning documents live in a per-test fixture scope that is cleared afterwards; tools act only on simulated records, files and an in-memory outbox | `test_poisoning_scenario_*`, `test_tool_call_*` |
| Authorisation and audit | Reviewers are read-only; document, permission, policy and sandbox changes are owner-only and audited | `test_workbench_permissions_and_sample_only`, `test_document_management_*` |

## Accounts, e-mail and credentials

| Control | Implementation | Verified by |
|---|---|---|
| Ownership of the mailbox, not syntax | Accounts are created only from a pending registration whose single-use, 60-minute link was opened; syntax checks alone never activate an account | `test_account_is_created_only_after_verification` |
| No duplicates, no enumeration | Unique e-mail constraint; identical 202 response for new, registered and rate-limited addresses; existing owners get a notice instead of a new account | `test_duplicates_and_enumeration_are_prevented` |
| Rate limits | Per-IP limits on sign-up, resend, verify, forgot and reset; per-address limit on verification e-mails | `test_verification_resend_is_rate_limited_per_address` |
| Token handling | Tokens are 256-bit random values stored only as SHA-256 digests, single-use, time-limited, superseded by newer ones, carried in the URL fragment (not sent to servers) and removed from the address bar | `test_expired_and_superseded_*`, `test_password_reset_flow_*` |
| Reset effects | Password policy enforced on the backend; all sessions revoked; old password stops working | `test_password_reset_flow_is_single_use_and_revokes_sessions` |
| Honest delivery | Delivery log records `sent`, `failed` (secret-free reason) or `not_configured`; bodies are never stored | `test_delivery_failure_and_missing_configuration_are_recorded_honestly` |
| Demo credentials | Random 20-character passwords; only Argon2 hashes in the database; plaintext only in the private file (mode 600, outside the repository); never in the UI, bundle, API or logs | `test_demo_accounts_have_correct_roles_and_hashed_passwords`, `test_login_page_source_contains_no_demo_credentials`, `phase8-check.cjs` |
| Owner-only file | Backend checks the session user is the verified, active `OWNER_EMAIL` account; others (including administrators) get 404; all attempts audited | `test_only_the_verified_owner_can_download_the_account_file` |
| No self-escalation | Self-registration always yields Security Tester; role fields are rejected | `test_registration_validates_input_and_never_grants_privileged_roles` |

## Known limitations

- In-process rate limiting and no account lockout beyond rate limits.
- No multi-factor authentication.
- DNS-rebinding protection relies on per-request re-resolution; IP pinning is not implemented.
