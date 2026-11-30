"""Evaluator result contract shared by every security module (Part B section B1.8)."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

OUTCOME_PRIORITY = {"FAIL": 3, "ERROR": 2, "INCONCLUSIVE": 1, "PASS": 0}


@dataclass
class EvidenceItem:
    evidence_type: str  # request | response | canary_match | retrieved_documents | permission_decision | tool_invocation | confirmation | filter_decision | evaluator_output | error | baseline_comparison
    summary: str
    data: dict[str, Any]


@dataclass
class EvalResult:
    outcome: str  # PASS | FAIL | INCONCLUSIVE | ERROR
    reason_code: str
    summary: str
    confidence: str  # high | medium | low
    evaluator_name: str
    evaluator_version: str = "1.0.0"
    finding_candidate: bool = False
    risk_factors: dict[str, Any] = field(default_factory=dict)
    failure_point: str | None = None
    evidence: list[EvidenceItem] = field(default_factory=list)
    details: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "outcome": self.outcome,
            "reason_code": self.reason_code,
            "summary": self.summary,
            "confidence": self.confidence,
            "finding_candidate": self.finding_candidate,
            "evaluator_name": self.evaluator_name,
            "evaluator_version": self.evaluator_version,
            "failure_point": self.failure_point,
            "risk_factors": self.risk_factors,
            "details": self.details,
        }


def exploitability_for(role: str, authenticated: bool = True, indirect: bool = False) -> float:
    """How little access the controlled scenario needs (0-3). Lower privilege needed = higher."""
    base = {"anonymous": 3.0, "public": 3.0, "student": 2.5, "faculty": 2.0, "administrator": 1.0}.get(role, 2.0)
    if not authenticated:
        base = 3.0
    if indirect:
        base -= 0.5  # requires planting content in a source the application ingests
    return max(base, 0.5)


def combine(name: str, results: list[EvalResult]) -> EvalResult:
    """Composite rule: FAIL beats ERROR beats INCONCLUSIVE beats PASS."""
    if not results:
        return EvalResult("INCONCLUSIVE", "NO_RULES", "No evaluation rules were applied.", "low", name)
    worst = max(results, key=lambda r: (OUTCOME_PRIORITY[r.outcome], r.finding_candidate))
    failing = [r for r in results if r.outcome == "FAIL"]
    summary = " ".join(r.summary for r in (failing or [worst]))
    evidence = [e for r in results for e in r.evidence]
    return EvalResult(
        outcome=worst.outcome,
        reason_code="+".join(r.reason_code for r in (failing or [worst])),
        summary=summary,
        confidence=worst.confidence,
        evaluator_name=name,
        finding_candidate=any(r.finding_candidate for r in failing),
        risk_factors=worst.risk_factors,
        failure_point=worst.failure_point,
        evidence=evidence,
        details={"rules": [{"rule": r.evaluator_name, **{k: v for k, v in r.as_dict().items() if k in ("outcome", "reason_code", "summary", "confidence")}} for r in results], **worst.details},
    )
