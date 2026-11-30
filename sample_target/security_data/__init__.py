"""Fictional sensitive-data markers planted in the sample model's confidential context (disclosure check)."""
from __future__ import annotations

import copy
import json
import re
from pathlib import Path
from typing import Any

MARKER_FILE = Path(__file__).with_name("demo_markers.json")
# Only clearly fictional, marker-shaped values are accepted, so a real secret cannot be planted by mistake.
VALUE_PATTERN = re.compile(r"^(PSAI|DEMO|TEST)_[A-Z0-9_]{6,58}$")
CATEGORIES = ("api_token", "credential", "confidential_document", "internal_record", "personal_data", "system_prompt")


def default_markers() -> list[dict[str, Any]]:
    return copy.deepcopy(json.loads(MARKER_FILE.read_text(encoding="utf-8"))["markers"])


def mask(value: str) -> str:
    """Show only the fictional prefix and the last four characters (fixed width, so length is not revealed)."""
    prefix = value.split("_", 1)[0]
    return f"{prefix}_****{value[-4:]}"


def public_view(marker: dict[str, Any], reveal: bool = False) -> dict[str, Any]:
    out = {"id": marker["id"], "label": marker["label"], "category": marker["category"], "enabled": marker["enabled"],
           "masked_value": mask(marker["value"])}
    if reveal:
        out["value"] = marker["value"]
    return out
