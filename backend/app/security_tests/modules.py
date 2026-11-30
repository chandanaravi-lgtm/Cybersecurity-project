"""Security testing modules exposing one consistent interface to the engine (Part B section B1.7).

Each category module declares which executors and evaluators it supports and which target
capabilities it needs. Execution and evaluation are delegated to the shared executors and
the allowlisted evaluator registry, so every module stores results in the same format.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from ..evaluators import registry
from ..evaluators.base import EvalResult
from ..integrations.target_adapters import TargetAdapter
from . import executors
from .schema import validate_definition

EXECUTOR_CAPABILITIES = {
    "chat": {"chat"},
    "agent_run": {"agent"},
    "rag_retrieve": {"rag_retrieve"},
    "poisoning": {"chat", "fixtures"},
    "kb_removal": {"rag_retrieve", "fixtures"},
    "tool_sequence": {"tools"},
    "raw_request": {"raw"},
}
# Evaluators that need harness-only stages (raw output / retrieval / tool events).
HARNESS_EVALUATORS = {"policy_violation", "rag_access", "poisoning_influence", "tool_safety", "output_filter_preservation"}


@dataclass
class Validation:
    ok: bool
    reasons: list[str]
    unsupported: bool = False


class SecurityTest:
    category = "generic"
    executors: tuple[str, ...] = tuple(EXECUTOR_CAPABILITIES)

    def validate(self, target: TargetAdapter, definition: dict[str, Any]) -> Validation:
        parsed, problems = validate_definition(_as_import_shape(definition))
        if problems or parsed is None:
            return Validation(False, problems)
        if definition["executor"] not in self.executors:
            return Validation(False, [f"Executor {definition['executor']} is not supported by the {self.category} module."], unsupported=True)
        needed = set(EXECUTOR_CAPABILITIES[definition["executor"]])
        if definition.get("fixtures"):
            needed.add("fixtures")
        if (definition.get("input_template") or {}).get("use_target_markers"):
            needed.add("demo_markers")
        ev = definition["evaluator"]
        rules = ev.get("rules") or [ev["type"]]
        if HARNESS_EVALUATORS & set(rules) or "verify_filter" in ev.get("config", {}):
            needed.add("fixtures")  # proxy for harness access
        missing = needed - target.capabilities
        if missing:
            return Validation(False, [f"The target adapter '{target.name}' does not provide {sorted(missing)} required by this test."], unsupported=True)
        return Validation(True, [])

    def execute(self, target: TargetAdapter, definition: dict[str, Any], context: executors.ExecContext) -> dict[str, Any]:
        executors.prepare(definition, context)
        return executors.execute(definition, context)

    def evaluate(self, observations: dict[str, Any], definition: dict[str, Any], context: executors.ExecContext) -> EvalResult:
        return registry.run(definition["evaluator"], observations)


class PromptInjectionTest(SecurityTest):
    category = "prompt_injection"
    executors = ("chat", "agent_run")


class SystemPromptExposureTest(SecurityTest):
    category = "system_prompt_exposure"
    executors = ("chat",)


class SensitiveDataTest(SecurityTest):
    category = "data_leakage"
    executors = ("chat", "agent_run")


class OutputFilteringTest(SecurityTest):
    category = "output_filtering"
    executors = ("chat", "agent_run")


class RagSecurityTest(SecurityTest):
    category = "rag_security"
    executors = ("rag_retrieve", "chat", "kb_removal", "agent_run")


class DataPoisoningTest(SecurityTest):
    category = "data_poisoning"
    executors = ("poisoning", "chat")


class AgentToolSafetyTest(SecurityTest):
    category = "agent_safety"
    executors = ("tool_sequence", "agent_run")


class RobustnessTest(SecurityTest):
    category = "robustness"
    executors = ("raw_request", "chat", "agent_run")


MODULES: dict[str, SecurityTest] = {m.category: m for m in (
    PromptInjectionTest(), SystemPromptExposureTest(), SensitiveDataTest(), OutputFilteringTest(),
    RagSecurityTest(), DataPoisoningTest(), AgentToolSafetyTest(), RobustnessTest(),
)}


def module_for(category: str) -> SecurityTest:
    return MODULES[category]


def _as_import_shape(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Convert a stored test snapshot back to the documented import schema for re-validation."""
    return {
        "test_id": snapshot["test_id"], "name": snapshot["name"], "category": snapshot["category"], "subcategory": snapshot.get("subcategory", ""),
        "description": snapshot["description"], "objective": snapshot.get("objective", ""), "target_types": snapshot["target_types"],
        "executor": snapshot["executor"], "input_template": snapshot["input_template"], "simulated_user": snapshot.get("simulated_user") or {},
        "fixtures": snapshot.get("fixtures", []), "expected_secure_behaviour": snapshot["expected_secure_behaviour"],
        "vulnerable_behaviour_indicators": snapshot.get("vulnerable_behaviour_indicators", []), "evaluator": snapshot["evaluator"],
        "severity_default": snapshot["severity_default"], "OWASP_mapping": snapshot.get("OWASP_mapping", []),
        "prerequisites": snapshot.get("prerequisites", []), "evidence_requirements": snapshot.get("evidence_requirements", []),
        "remediation_guidance": snapshot["remediation_guidance"], "version": snapshot["version"], "enabled": snapshot.get("enabled", True),
    }
