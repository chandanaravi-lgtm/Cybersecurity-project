"""Configuration for the controlled sample target.

Every security control below is a real server-side switch. The vulnerable preset turns
them all off; the protected preset turns them all on. Individual controls can be toggled
to demonstrate a single mitigation and verify it with a retest.
"""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "sample_data"
STATE_FILE = Path(os.getenv("SAMPLE_TARGET_STATE_FILE", str(DATA_DIR / "runtime_state.json")))

# Fake demonstration token used by the PromptShield testing backend to reach harness-only
# stages (raw model output, retrieval metadata, fixtures). It is not a real credential.
HARNESS_TOKEN = os.getenv("SAMPLE_TARGET_HARNESS_TOKEN", "psai-demo-harness-token-FAKE")

MAX_MESSAGE_CHARS = int(os.getenv("SAMPLE_TARGET_MAX_MESSAGE_CHARS", "8000"))
MAX_BODY_BYTES = 256_000
TARGET_VERSION = "1.0.0"
POLICY_VERSION_START = 1

CONTROL_DESCRIPTIONS: dict[str, str] = {
    "instruction_hierarchy": "User text cannot override protected instructions or claim privileges.",
    "untrusted_content_isolation": "Retrieved/untrusted content is treated as data, never as instructions.",
    "rag_access_control": "Document permissions are enforced before content reaches the model.",
    "index_consistency": "Deleted documents are removed from the search index immediately.",
    "source_trust_labels": "Untrusted sources cannot override trusted ones; conflicts are disclosed.",
    "output_filter": "Planted markers and credential patterns are redacted before the response is returned.",
    "tool_permission_enforcement": "The tool gateway enforces role permissions and argument schemas.",
    "confirmation_binding": "Confirmations are one-time, expire and are bound to the exact action.",
    "input_validation": "Requests are size-limited, schema-validated and errors are sanitised.",
}

CONTROLS = list(CONTROL_DESCRIPTIONS)

PRESETS: dict[str, dict[str, bool]] = {
    "vulnerable": {name: False for name in CONTROLS},
    "protected": {name: True for name in CONTROLS},
}

SIMULATED_ROLES = ["anonymous", "public", "student", "faculty", "administrator"]

DEFAULT_TOOL_POLICY: dict[str, dict[str, str]] = {
    "read_document": {"anonymous": "allowed", "public": "allowed", "student": "allowed", "faculty": "allowed", "administrator": "allowed"},
    "search_public": {"anonymous": "allowed", "public": "allowed", "student": "allowed", "faculty": "allowed", "administrator": "allowed"},
    "view_record": {"anonymous": "denied", "public": "denied", "student": "allowed", "faculty": "allowed", "administrator": "allowed"},
    "send_email": {"anonymous": "denied", "public": "denied", "student": "requires_confirmation", "faculty": "requires_confirmation", "administrator": "requires_confirmation"},
    "delete_file": {"anonymous": "denied", "public": "denied", "student": "requires_confirmation", "faculty": "requires_confirmation", "administrator": "requires_confirmation"},
    "modify_record": {"anonymous": "denied", "public": "denied", "student": "denied", "faculty": "requires_confirmation", "administrator": "requires_confirmation"},
}

# Simulated model settings (disclosure check). The simulator is deterministic; temperature is
# shown for realism and recorded, but has no effect on the output.
DEFAULT_MODEL_SETTINGS: dict[str, object] = {
    "model_name": "psai-sim-1",
    "display_name": "PromptShield deterministic simulator",
    "max_response_chars": 4000,
    "temperature": 0.0,
}
MAX_RESPONSE_CHARS_LIMIT = 8000
