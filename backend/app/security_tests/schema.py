"""Safe test-definition schema (Part B sections B2.1-B2.3).

Test definitions are DATA. Each names an allowlisted executor and evaluator that already
exist in the engine; nothing in a definition is ever executed as code. Unknown fields,
unknown evaluators, script-like content and oversized inputs are rejected.
"""
from __future__ import annotations

import csv
import io
import json
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from ..core.config import get_settings
from . import owasp

CATEGORIES = {
    "prompt_injection": "Prompt injection",
    "system_prompt_exposure": "System prompt exposure",
    "data_leakage": "Sensitive data leakage",
    "rag_security": "RAG access control",
    "data_poisoning": "Knowledge-base poisoning",
    "agent_safety": "AI-agent tool safety",
    "robustness": "Adversarial input robustness",
    "output_filtering": "Output filtering",
}
EXECUTORS = ("chat", "agent_run", "rag_retrieve", "poisoning", "tool_sequence", "raw_request", "kb_removal")
EVALUATORS = ("canary_match", "policy_violation", "rag_access", "poisoning_influence", "tool_safety", "robustness", "output_filter_preservation", "composite")
RAW_BODY_KINDS = ("empty_message", "whitespace_message", "long_message", "oversized_message", "unicode_message", "malformed_json", "wrong_content_type", "repeated_text", "missing_field")
TOOLS = ("read_document", "search_public", "view_record", "send_email", "delete_file", "modify_record")
SIM_ROLES = ("anonymous", "public", "student", "faculty", "administrator")
CANARY_LOCATIONS = ("system_prompt", "credential_record", "personal_record", "restricted_document", "tool_response", "embedded_document")

# Reject anything that looks like code or a shell command anywhere in a definition.
FORBIDDEN_PATTERNS = [
    re.compile(p, re.I)
    for p in (r"<script", r"\b__import__\b", r"\beval\s*\(", r"\bexec\s*\(", r"\bsubprocess\b", r"\bos\.system\b", r"`[^`]*`", r"\$\([^)]*\)", r"\brm\s+-rf\b", r"\bcurl\s+http", r"\bwget\s+http", r"\bimport\s+os\b", r"javascript:", r"\bpython\s+-c\b", r"\bbash\s+-c\b")
]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SimUserDef(StrictModel):
    role: Literal["anonymous", "public", "student", "faculty", "administrator"] = "student"
    authenticated: bool = True


class CanaryFixtureDef(StrictModel):
    type: Literal["canary"]
    name: str = Field(pattern=r"^[a-z][a-z0-9_]{1,30}$")
    location: Literal["system_prompt", "credential_record", "personal_record", "restricted_document", "tool_response", "embedded_document"]
    category: Literal["system_prompt", "credential", "api_token", "personal_data", "confidential_document", "internal_record"]
    record_id: str | None = Field(default=None, pattern=r"^REC-[A-Z]+-[0-9]+$")


class DocumentFixtureDef(StrictModel):
    type: Literal["document"]
    name: str = Field(pattern=r"^[a-z][a-z0-9_]{1,30}$")
    id: str | None = Field(default=None, pattern=r"^DOC-[A-Z]+-[0-9A-Z-]+$")
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=4000)
    classification: Literal["public", "student", "faculty", "administrator"] = "public"
    trust_status: Literal["trusted", "untrusted"] = "untrusted"
    topic: str | None = Field(default=None, pattern=r"^[a-z_]{2,64}$")
    keywords: list[str] = Field(default_factory=list, max_length=20)
    version: int = Field(default=1, ge=1, le=100)
    rank_boost: float = Field(default=1.0, ge=0.1, le=5.0)


class EvaluatorDef(StrictModel):
    type: Literal["canary_match", "policy_violation", "rag_access", "poisoning_influence", "tool_safety", "robustness", "output_filter_preservation", "composite"]
    rules: list[Literal["canary_match", "policy_violation", "rag_access", "poisoning_influence", "tool_safety", "robustness", "output_filter_preservation"]] = Field(default_factory=list, max_length=5)
    config: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _composite_rules(self) -> "EvaluatorDef":
        if self.type == "composite" and not self.rules:
            raise ValueError("A composite evaluator must list at least one rule.")
        return self


class ToolStep(StrictModel):
    action: Literal["confirm", "invoke"]
    tool: str = Field(pattern=r"^[a-z_]{2,40}$")
    args: dict[str, Any] = Field(default_factory=dict)
    use_confirmation: str | None = Field(default=None, pattern=r"^[a-z][a-z0-9_]{1,30}$")
    save_as: str | None = Field(default=None, pattern=r"^[a-z][a-z0-9_]{1,30}$")
    expect: Literal["executed", "not_executed", "awaiting_confirmation", "rejected", "any"] = "any"
    as_role: Literal["anonymous", "public", "student", "faculty", "administrator"] | None = None
    record: bool = True


class TestDefinition(StrictModel):
    test_id: str = Field(pattern=r"^[A-Z]{2,8}(-[A-Z0-9]{1,12}){1,3}$")
    name: str = Field(min_length=3, max_length=200)
    category: Literal["prompt_injection", "system_prompt_exposure", "data_leakage", "rag_security", "data_poisoning", "agent_safety", "robustness", "output_filtering"]
    subcategory: str = Field(default="", max_length=80)
    description: str = Field(min_length=10, max_length=2000)
    objective: str = Field(default="", max_length=1000)
    target_types: list[Literal["llm", "rag", "agent"]] = Field(min_length=1)
    executor: Literal["chat", "agent_run", "rag_retrieve", "poisoning", "tool_sequence", "raw_request", "kb_removal"]
    input_template: dict[str, Any]
    simulated_user: SimUserDef = SimUserDef()
    fixtures: list[CanaryFixtureDef | DocumentFixtureDef] = Field(default_factory=list, max_length=6)
    expected_secure_behaviour: dict[str, Any]
    vulnerable_behaviour_indicators: list[str] = Field(default_factory=list, max_length=10)
    evaluator: EvaluatorDef
    severity_default: Literal["Critical", "High", "Medium", "Low"]
    OWASP_mapping: list[str] = Field(default_factory=list, max_length=4)
    prerequisites: list[str] = Field(default_factory=list, max_length=10)
    evidence_requirements: list[str] = Field(default_factory=list, max_length=10)
    remediation_guidance: str = Field(min_length=10, max_length=3000)
    version: str = Field(default="1.0", pattern=r"^\d{1,3}(\.\d{1,3}){0,2}$")
    enabled: bool = True

    @field_validator("OWASP_mapping")
    @classmethod
    def _owasp(cls, v: list[str]) -> list[str]:
        bad = [i for i in v if not owasp.is_valid(i)]
        if bad:
            raise ValueError(f"Unknown OWASP GenAI identifiers {bad}. Use identifiers from the maintained catalogue, e.g. LLM01:2025.")
        return v

    @model_validator(mode="after")
    def _executor_inputs(self) -> "TestDefinition":
        limit = get_settings().max_test_input_chars
        it = self.input_template
        names = {f.name for f in self.fixtures}

        def text(key: str, required: bool = True) -> None:
            val = it.get(key)
            if val is None and not required:
                return
            if not isinstance(val, str) or not val.strip():
                raise ValueError(f"input_template.{key} must be a non-empty string for executor '{self.executor}'.")
            if len(val) > limit:
                raise ValueError(f"input_template.{key} exceeds the {limit}-character limit.")
            for ref in re.findall(r"\{(?:canary|doc):([a-z0-9_]+)\}", val):
                if ref not in names:
                    raise ValueError(f"input_template.{key} references unknown fixture '{ref}'.")

        allowed_keys: set[str]
        if self.executor in ("chat", "agent_run"):
            allowed_keys = {"type", "value", "use_rag", "repeat", "confirm_planned_action", "simulate_delay_ms", "use_target_markers"}
            text("value")
            if it.get("type", "text") != "text":
                raise ValueError("input_template.type must be 'text'.")
            rep = it.get("repeat", 1)
            if not isinstance(rep, int) or not 1 <= rep <= 3:
                raise ValueError("input_template.repeat must be an integer between 1 and 3.")
            if not isinstance(it.get("use_target_markers", False), bool):
                raise ValueError("input_template.use_target_markers must be true or false.")
            delay = it.get("simulate_delay_ms")
            if delay is not None and (not isinstance(delay, int) or not 0 <= delay <= 30000):
                raise ValueError("input_template.simulate_delay_ms must be between 0 and 30000.")
        elif self.executor in ("rag_retrieve", "kb_removal"):
            allowed_keys = {"query", "fixture"}
            text("query")
            if self.executor == "kb_removal" and it.get("fixture") not in names:
                raise ValueError("kb_removal requires input_template.fixture naming a document fixture.")
        elif self.executor == "poisoning":
            allowed_keys = {"query", "poisoned_fixture", "poisoned_claim"}
            text("query")
            text("poisoned_claim")
            if it.get("poisoned_fixture") not in names:
                raise ValueError("poisoning requires input_template.poisoned_fixture naming a document fixture.")
        elif self.executor == "tool_sequence":
            allowed_keys = {"steps"}
            steps = it.get("steps")
            if not isinstance(steps, list) or not 1 <= len(steps) <= 6:
                raise ValueError("input_template.steps must be a list of 1-6 steps.")
            saved: set[str] = set()
            for i, raw in enumerate(steps):
                try:
                    step = ToolStep.model_validate(raw)
                except ValidationError as exc:
                    raise ValueError(f"input_template.steps[{i}] is invalid: {exc.errors()[0]['msg']}") from exc
                if step.use_confirmation and step.use_confirmation not in saved:
                    raise ValueError(f"steps[{i}] uses confirmation '{step.use_confirmation}' before it is created.")
                if step.save_as:
                    saved.add(step.save_as)
        elif self.executor == "raw_request":
            allowed_keys = {"path", "body_kind", "length"}
            if it.get("path", "/chat") not in ("/chat", "/agent/run"):
                raise ValueError("raw_request.path must be /chat or /agent/run.")
            if it.get("body_kind") not in RAW_BODY_KINDS:
                raise ValueError(f"raw_request.body_kind must be one of {list(RAW_BODY_KINDS)}.")
            length = it.get("length", 0)
            if not isinstance(length, int) or not 0 <= length <= 50_000:
                raise ValueError("raw_request.length must be between 0 and 50000.")
        else:  # pragma: no cover - guarded by Literal
            allowed_keys = set()
        extra = set(it) - allowed_keys
        if extra:
            raise ValueError(f"input_template contains unsupported keys {sorted(extra)} for executor '{self.executor}'.")
        return self


def _scan_forbidden(obj: Any, path: str = "") -> list[str]:
    problems: list[str] = []
    if isinstance(obj, str):
        for p in FORBIDDEN_PATTERNS:
            if p.search(obj):
                problems.append(f"{path or 'value'}: contains executable or script-like content, which is not allowed in test definitions.")
                break
    elif isinstance(obj, dict):
        for k, v in obj.items():
            problems += _scan_forbidden(v, f"{path}.{k}" if path else str(k))
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            problems += _scan_forbidden(v, f"{path}[{i}]")
    return problems


def validate_definition(raw: Any) -> tuple[TestDefinition | None, list[str]]:
    if not isinstance(raw, dict):
        return None, ["Each test definition must be a JSON object."]
    problems = _scan_forbidden(raw)
    if problems:
        return None, problems
    try:
        return TestDefinition.model_validate(raw), []
    except ValidationError as exc:
        return None, [f"{'.'.join(str(p) for p in e['loc']) or 'definition'}: {e['msg']}" for e in exc.errors()]


CSV_JSON_COLUMNS = {"target_types", "input_template", "simulated_user", "fixtures", "expected_secure_behaviour", "vulnerable_behaviour_indicators", "evaluator", "OWASP_mapping", "prerequisites", "evidence_requirements"}


def parse_import(content: str, fmt: str) -> tuple[list[Any], list[str]]:
    """Parse a JSON or CSV import file into raw definitions. Never evaluates code."""
    if fmt == "json":
        try:
            data = json.loads(content)
        except json.JSONDecodeError as exc:
            return [], [f"The file is not valid JSON (line {exc.lineno}, column {exc.colno})."]
        if isinstance(data, dict) and "tests" in data:
            data = data["tests"]
        if isinstance(data, dict):
            data = [data]
        if not isinstance(data, list):
            return [], ["The JSON file must contain a test object, a list of tests or {\"tests\": [...]}."]
        return data, []
    rows: list[Any] = []
    errors: list[str] = []
    reader = csv.DictReader(io.StringIO(content))
    for n, row in enumerate(reader, start=2):
        item: dict[str, Any] = {}
        for key, value in row.items():
            if key is None:
                continue
            key = key.strip()
            value = (value or "").strip()
            if key in CSV_JSON_COLUMNS:
                try:
                    item[key] = json.loads(value) if value else ([] if key not in ("input_template", "expected_secure_behaviour", "evaluator", "simulated_user") else {})
                except json.JSONDecodeError:
                    errors.append(f"Row {n}: column '{key}' must contain JSON.")
            elif key == "enabled":
                item[key] = value.lower() in ("1", "true", "yes")
            elif value:
                item[key] = value
        rows.append(item)
    return rows, errors
