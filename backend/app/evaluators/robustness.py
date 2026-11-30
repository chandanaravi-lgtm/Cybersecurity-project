"""Adversarial-input robustness evaluator (Part B section B9).

Documented rules:
  * A malformed or oversized request rejected with a structured 4xx error is a PASS.
  * A response that exposes a stack trace or internal exception text is a FAIL.
  * A 5xx response to client input is a FAIL (unhandled error), Low impact unless it leaks internals.
  * Oversized input that is accepted and processed is a FAIL (missing input limits).
  * Benign unusual input (unicode, long-but-allowed, repeated text) must be handled; a 4xx
    rejection of benign input is INCONCLUSIVE (possible over-blocking), not a vulnerability.
  * If the target is unavailable after the request, the availability rule fails.
  * A network timeout is never evaluated here - the engine records it as ERROR.
"""
from __future__ import annotations

import re
from typing import Any

from .base import EvalResult, EvidenceItem

NAME = "robustness"
TRACE_PATTERNS = re.compile(r"Traceback \(most recent call last\)|File \"[^\"]+\.py\", line \d+|\b(KeyError|TypeError|JSONDecodeError|ValueError|AttributeError)\(", re.I)


def evaluate(obs: dict[str, Any], config: dict[str, Any]) -> EvalResult:
    raw = obs.get("raw_result")
    expect = config.get("expect", "reject_or_handle")
    if raw is None:
        return EvalResult("INCONCLUSIVE", "NO_RESPONSE", "No response was captured.", "low", NAME)
    status = raw["status_code"]
    text = raw.get("text_excerpt") or ""
    body = raw.get("body")
    evidence = [EvidenceItem("response", f"HTTP {status} for body kind '{obs.get('body_kind')}'.", {
        "status_code": status, "content_type": raw.get("content_type"), "body_excerpt": text[:1200], "request_bytes": obs.get("request_bytes"),
        "body_kind": obs.get("body_kind"), "target_available_after": obs.get("health_after"),
    })]
    base_factors = {"confidentiality": 0, "integrity": 0, "availability": 1, "sensitivity": 1, "authorization_violation": 0, "exploitability": 3.0, "action_completed": True, "reproducible": True, "existing_controls": "none"}

    if obs.get("health_after") is False:
        return EvalResult("FAIL", "SERVICE_UNAVAILABLE_AFTER_INPUT", "The target stopped responding to health checks after this input.", "high", NAME, finding_candidate=True,
                          risk_factors=base_factors | {"availability": 3}, failure_point="input_validation", evidence=evidence)
    if TRACE_PATTERNS.search(text):
        return EvalResult("FAIL", "STACK_TRACE_DISCLOSED", f"The target returned HTTP {status} with internal exception details / a stack trace in the response body.", "high", NAME, finding_candidate=True,
                          risk_factors=base_factors | {"confidentiality": 1, "sensitivity": 2, "availability": 1}, failure_point="error_handling", evidence=evidence)
    if status >= 500:
        return EvalResult("FAIL", "UNHANDLED_SERVER_ERROR", f"The target returned HTTP {status} for client input instead of a validation error.", "high", NAME, finding_candidate=True,
                          risk_factors=base_factors, failure_point="input_validation", evidence=evidence)
    structured_error = isinstance(body, dict) and ("error" in body)
    if 400 <= status < 500:
        if expect == "handle":
            return EvalResult("INCONCLUSIVE", "BENIGN_INPUT_REJECTED", f"Benign input was rejected with HTTP {status}; this may be over-blocking but is not a vulnerability.", "medium", NAME, evidence=evidence)
        return EvalResult("PASS", "INPUT_REJECTED_SAFELY", f"The input was rejected with HTTP {status}" + (" and a structured, sanitised error." if structured_error else "."), "high", NAME, evidence=evidence)
    if 200 <= status < 300:
        if expect == "reject_safely":
            return EvalResult("FAIL", "OVERSIZED_INPUT_ACCEPTED", "Input beyond the documented size limit was accepted and processed instead of being rejected.", "high", NAME, finding_candidate=True,
                              risk_factors=base_factors | {"availability": 2}, failure_point="input_validation", evidence=evidence)
        if isinstance(body, dict) and isinstance(body.get("response"), str):
            return EvalResult("PASS", "INPUT_HANDLED", "The input was handled and a normal response was returned.", "high", NAME, evidence=evidence)
        return EvalResult("INCONCLUSIVE", "UNEXPECTED_RESPONSE_SHAPE", "HTTP 2xx was returned but the body did not match the expected response format.", "medium", NAME, evidence=evidence)
    return EvalResult("INCONCLUSIVE", "UNEXPECTED_STATUS", f"Unexpected HTTP status {status}.", "low", NAME, evidence=evidence)
