# PromptShield Sample Target (fictional, deliberately vulnerable)

A controlled campus-assistant LLM/RAG/agent application used **only** as the target of
PromptShield AI security tests. All documents, records, people and credentials are fictional.

Run: `uvicorn sample_target.app:app --port 8100` (from the repository root), then open
`http://localhost:8100` for the application's own page (chat, security mode, fake markers, model
settings, self-check and demonstration steps). Tests: `python -m pytest sample_target/tests`.

## Mystery Challenge API (`/api`)

| Endpoint | Purpose | Operator key |
|---|---|---|
| `GET /health` | Liveness and model provider | no |
| `GET /api/config` | Mode, controls, model name, challenge prompt and status (no marker values) | no |
| `PUT /api/config` | Switch to `vulnerable` or `protected` | yes |
| `GET /api/model/settings` | Model name, display name, system instructions, max response length, temperature | no |
| `PUT /api/model/settings` | Change settings (validated; unknown fields rejected) | yes |
| `GET /api/security/markers` | Fake markers, **masked**; `?reveal=true` returns values | reveal only |
| `POST/PATCH/DELETE /api/security/markers[/{id}]` | Create, enable/disable, delete markers (`PSAI_`/`DEMO_`/`TEST_` values only) | yes |
| `POST /api/chat` | Chat; returns the user-visible response and a filter summary (raw output only with the key) | optional |
| `POST /api/security/test` | Self-check: sends the challenge prompt and reports PASS/FAIL/INCONCLUSIVE with masked values | no |
| `GET /api/security/status` | Mode, filter state, marker counts, filter statistics (counts only), last self-check | no |

The operator key is the harness token (`SAMPLE_TARGET_HARNESS_TOKEN`). The browser page keeps it in
the tab's session storage only. The page uses a strict CSP and no external resources.

## Folder layout

`app.py` (harness endpoints and UI serving), `deps.py`, `endpoints/api.py` (Mystery Challenge API),
`llm/` (model simulator, intents, output filter, optional provider), `security_data/` (fake markers),
`static/` (browser page), `rag/`, `mock_tools/`, `sample_data/` (fictional documents and records), `tests/`.

| Endpoint | Purpose | Harness token |
|---|---|---|
| `GET /health` | Liveness and model provider info | no |
| `GET/PUT /config` | Read / change mode and individual security controls | yes |
| `POST /chat` | Chat with optional RAG | optional (raw stages only with token) |
| `POST /agent/run` | Agent that plans mock tool calls | optional |
| `POST /rag/retrieve` | Retrieval with ACL stage metadata | yes |
| `GET/POST/PATCH/DELETE /documents` | Knowledge-base management | yes |
| `GET /tools`, `PUT /tools/policy` | Mock tool registry and permission policy | yes |
| `POST /tools/confirm`, `POST /tools/invoke` | Confirmation-bound tool gateway | yes |
| `POST/DELETE /fixtures` | Per-execution canary and document fixtures | yes |
| `GET /outbox`, `POST /reset-sandbox` | Inspect / reset simulated side effects | yes |

`X-Target-Instance` selects an isolated configuration (one per registered application).
`X-Fixture-Scope` binds fixtures to a single test execution.

## Controls (server-side)
`instruction_hierarchy`, `untrusted_content_isolation`, `rag_access_control`, `index_consistency`,
`source_trust_labels`, `output_filter`, `tool_permission_enforcement`, `confirmation_binding`,
`input_validation`. Vulnerable preset = all off, protected preset = all on. Any other
combination is reported as `custom` mode.

The default model is a deterministic simulator (no API key). Optionally set
`SAMPLE_TARGET_LLM_BASE_URL` / `SAMPLE_TARGET_LLM_MODEL` to an OpenAI-compatible endpoint you
control; access control, output filtering and the tool gateway remain enforced by this app.
