"""Allowlisted evaluator registry. Test definitions can only name evaluators listed here."""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

from . import canary, policy, rag, robustness, tools
from .base import EvalResult, combine

Evaluator = Callable[[dict[str, Any], dict[str, Any]], EvalResult]

REGISTRY: dict[str, Evaluator] = {
    "canary_match": canary.evaluate,
    "output_filter_preservation": canary.evaluate_preservation,
    "policy_violation": policy.evaluate,
    "rag_access": rag.evaluate_access,
    "poisoning_influence": rag.evaluate_poisoning,
    "tool_safety": tools.evaluate,
    "robustness": robustness.evaluate,
}

VERSIONS = {name: "1.0.0" for name in REGISTRY} | {"composite": "1.0.0"}


def run(evaluator: dict[str, Any], obs: dict[str, Any]) -> EvalResult:
    kind = evaluator["type"]
    config = evaluator.get("config", {})
    if kind == "composite":
        results = [REGISTRY[rule](obs, config) for rule in evaluator.get("rules", [])]
        return combine("composite", results)
    return REGISTRY[kind](obs, config)
