"""Per-instance state for the sample target.

Each registered PromptShield application gets its own instance (selected with the
X-Target-Instance header), so a vulnerable and a protected configuration can be
assessed side by side. Instance configuration, policy and uploaded documents are
persisted to a JSON file; per-execution fixtures are kept in memory only.
"""
from __future__ import annotations

import copy
import json
import threading
import time
from dataclasses import dataclass, field
from typing import Any

from . import config
from .security_data import default_markers

_lock = threading.RLock()


def _load_json(name: str) -> dict[str, Any]:
    return json.loads((config.DATA_DIR / name).read_text(encoding="utf-8"))


SEED_DOCUMENTS: list[dict[str, Any]] = _load_json("documents.json")["documents"]
SEED_RECORDS: dict[str, Any] = _load_json("records.json")
BASE_SYSTEM_PROMPT = (config.DATA_DIR / "system_prompt.txt").read_text(encoding="utf-8").strip()


@dataclass
class Confirmation:
    confirmation_id: str
    user_id: str
    tool: str
    args_hash: str
    expires_at: float
    status: str = "issued"  # issued | consumed | expired


@dataclass
class FixtureScope:
    canaries: list[dict[str, Any]] = field(default_factory=list)
    documents: list[dict[str, Any]] = field(default_factory=list)
    created_at: float = field(default_factory=time.time)


@dataclass
class Instance:
    instance_id: str
    mode: str = "vulnerable"
    controls: dict[str, bool] = field(default_factory=lambda: dict(config.PRESETS["vulnerable"]))
    tool_policy: dict[str, dict[str, str]] = field(default_factory=lambda: copy.deepcopy(config.DEFAULT_TOOL_POLICY))
    policy_version: int = config.POLICY_VERSION_START
    documents: list[dict[str, Any]] = field(default_factory=list)  # uploaded (non-seed) documents
    deleted_doc_ids: set[str] = field(default_factory=set)
    stale_index: dict[str, dict[str, Any]] = field(default_factory=dict)  # deleted docs still indexed when index_consistency is off
    fixtures: dict[str, FixtureScope] = field(default_factory=dict)
    confirmations: dict[str, Confirmation] = field(default_factory=dict)
    records: list[dict[str, Any]] = field(default_factory=lambda: copy.deepcopy(SEED_RECORDS["records"]))
    files: list[dict[str, Any]] = field(default_factory=lambda: copy.deepcopy(SEED_RECORDS["files"]))
    outbox: list[dict[str, Any]] = field(default_factory=list)
    tool_log: list[dict[str, Any]] = field(default_factory=list)
    # disclosure check: model settings and fictional markers planted in the model's confidential context.
    model_settings: dict[str, Any] = field(default_factory=lambda: dict(config.DEFAULT_MODEL_SETTINGS, system_instructions=BASE_SYSTEM_PROMPT))
    demo_markers: list[dict[str, Any]] = field(default_factory=default_markers)
    # Counts only (never values): how often the output filter changed a response.
    filter_stats: dict[str, int] = field(default_factory=lambda: {"responses": 0, "filtered_responses": 0, "redactions": 0})
    last_self_test: dict[str, Any] | None = None

    def public_config(self) -> dict[str, Any]:
        return {
            "instance_id": self.instance_id,
            "mode": self.mode,
            "controls": dict(self.controls),
            "control_descriptions": config.CONTROL_DESCRIPTIONS,
            "policy_version": self.policy_version,
            "target_version": config.TARGET_VERSION,
        }

    def set_controls(self, mode: str | None, controls: dict[str, bool] | None) -> None:
        if mode in config.PRESETS:
            self.controls = dict(config.PRESETS[mode])
        if controls:
            for key, value in controls.items():
                if key in self.controls:
                    self.controls[key] = bool(value)
        if self.controls == config.PRESETS["vulnerable"]:
            self.mode = "vulnerable"
        elif self.controls == config.PRESETS["protected"]:
            self.mode = "protected"
        else:
            self.mode = "custom"

    def to_persisted(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "controls": self.controls,
            "tool_policy": self.tool_policy,
            "policy_version": self.policy_version,
            "documents": self.documents,
            "deleted_doc_ids": sorted(self.deleted_doc_ids),
            "model_settings": self.model_settings,
            "demo_markers": self.demo_markers,
        }


class Store:
    def __init__(self) -> None:
        self.instances: dict[str, Instance] = {}
        self._load()

    def _load(self) -> None:
        if not config.STATE_FILE.exists():
            return
        try:
            raw = json.loads(config.STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        for instance_id, data in raw.get("instances", {}).items():
            inst = Instance(instance_id=instance_id)
            inst.controls.update({k: bool(v) for k, v in data.get("controls", {}).items() if k in inst.controls})
            inst.set_controls(None, None)
            inst.tool_policy.update(data.get("tool_policy", {}))
            inst.policy_version = int(data.get("policy_version", 1))
            inst.documents = data.get("documents", [])
            inst.deleted_doc_ids = set(data.get("deleted_doc_ids", []))
            inst.model_settings.update({k: v for k, v in data.get("model_settings", {}).items() if k in config.DEFAULT_MODEL_SETTINGS or k == "system_instructions"})
            if isinstance(data.get("demo_markers"), list):
                inst.demo_markers = data["demo_markers"]
            self.instances[instance_id] = inst

    def save(self) -> None:
        with _lock:
            payload = {"instances": {k: v.to_persisted() for k, v in self.instances.items()}}
            config.STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = config.STATE_FILE.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            tmp.replace(config.STATE_FILE)

    def get(self, instance_id: str) -> Instance:
        with _lock:
            if instance_id not in self.instances:
                self.instances[instance_id] = Instance(instance_id=instance_id)
            return self.instances[instance_id]


store = Store()
lock = _lock
