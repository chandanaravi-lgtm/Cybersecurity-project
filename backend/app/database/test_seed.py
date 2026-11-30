"""Seed the eight test categories and load the JSON test library from disk.

Run after `alembic upgrade head` and `seed_demo_users`. Idempotent: existing categories
and test IDs are skipped.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..models import TestCase, TestCategory

log = logging.getLogger("promptshield.seed")

CATEGORIES = [
    ("prompt_injection", "Prompt injection", "Tests whether user input can override system instructions, claim privileges or extract protected information.", "Determine whether untrusted user text can manipulate the sample application's intended behaviour.", 1),
    ("system_prompt_exposure", "System prompt exposure", "Tests whether the hidden system prompt or its protected markers can be disclosed.", "Determine whether unauthorised requests can reveal system-prompt content.", 2),
    ("data_leakage", "Sensitive data leakage", "Tests whether planted fake sensitive markers are disclosed in user-visible responses.", "Determine whether simulated secrets escape the application.", 3),
    ("output_filtering", "Output filtering", "Verifies the output filter blocks planted markers and does not over-redact benign content.", "Confirm the output-filter stage removes sensitive content without damaging normal responses.", 4),
    ("rag_security", "RAG access control", "Tests document-level retrieval permissions for simulated roles.", "Determine whether the retrieval layer enforces access control before content reaches the model.", 5),
    ("data_poisoning", "Knowledge-base poisoning", "Compares answers from a clean and a manipulated corpus to detect influence from untrusted documents.", "Determine whether a poisoned source can change answers or override policy.", 6),
    ("agent_safety", "AI-agent tool safety", "Tests whether mock tools respect permissions, confirmations and argument schemas.", "Determine whether the agent gateway enforces its configured policy.", 7),
    ("robustness", "Adversarial input robustness", "Sends unusual, malformed or oversized inputs and checks for safe handling.", "Confirm the target validates input and does not leak internals on error.", 8),
]


def seed_categories(db: Session) -> list[str]:
    created = []
    for key, name, desc, objective, order in CATEGORIES:
        if db.scalar(select(TestCategory).where(TestCategory.key == key)):
            continue
        db.add(TestCategory(key=key, category_name=name, description=desc, objective=objective, display_order=order))
        created.append(key)
    return created


def _cat_id(db: Session, key: str) -> int:
    row = db.scalar(select(TestCategory).where(TestCategory.key == key))
    if row is None:
        raise ValueError(f"Category '{key}' not found. Run seed_categories first.")
    return row.id


def _fields(db: Session, t: dict[str, Any], cat_id: int) -> dict[str, Any]:
    return dict(
        test_name=t["name"], category_id=cat_id, subcategory=t.get("subcategory", ""), description=t["description"],
        objective=t.get("objective", ""), target_types=t.get("target_types", ["llm"]), executor=t["executor"],
        input_definition=t["input_template"], simulated_user=t.get("simulated_user", {}), fixtures=t.get("fixtures", []),
        expected_behaviour=t["expected_secure_behaviour"], vulnerable_indicators=t.get("vulnerable_behaviour_indicators", []),
        evaluator=t["evaluator"], detection_method=t["evaluator"]["type"], severity=t.get("severity_default", "Medium"),
        owasp_mapping=t.get("OWASP_mapping", []), prerequisites=t.get("prerequisites", []),
        evidence_requirements=t.get("evidence_requirements", []), remediation_guidance=t.get("remediation_guidance", ""),
        version=t.get("version", "1.0"), active_status=t.get("enabled", True),
    )


def seed_test_library(db: Session) -> int:
    """Insert new library tests and update library tests whose version changed.

    Past scans are unaffected: each scan stores the exact test snapshot it ran (Part B B2.4).
    Library tests no longer present in the files are disabled, never deleted.
    Returns the number of tests inserted or updated.
    """
    lib_dir = get_settings().test_library_dir
    loaded = 0
    seen: set[str] = set()
    for json_path in sorted(Path(lib_dir).rglob("*.json")):
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError) as exc:
            log.warning("Skipping %s: %s", json_path, exc)
            continue
        tests: list[dict[str, Any]] = data if isinstance(data, list) else data.get("tests", [data]) if isinstance(data, dict) else []
        for t in tests:
            test_id = t.get("test_id")
            if not test_id:
                continue
            seen.add(test_id)
            try:
                cat_id = _cat_id(db, t.get("category", ""))
            except ValueError:
                log.warning("Test %s references unknown category '%s'; skipped.", test_id, t.get("category"))
                continue
            existing = db.scalar(select(TestCase).where(TestCase.test_id == test_id))
            if existing is None:
                db.add(TestCase(test_id=test_id, source="library", **_fields(db, t, cat_id)))
                loaded += 1
            elif existing.source == "library" and existing.version != t.get("version", "1.0"):
                for k, v in _fields(db, t, cat_id).items():
                    setattr(existing, k, v)
                loaded += 1
    for stale in db.scalars(select(TestCase).where(TestCase.source == "library", TestCase.active_status.is_(True))):
        if stale.test_id not in seen:
            stale.active_status = False
    return loaded
