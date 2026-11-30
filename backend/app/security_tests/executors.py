"""Test executors. Each turns a validated test definition into controlled requests against the
approved target and returns raw observations. Executors never evaluate; evaluators never
send requests. Nothing from a definition is executed as code - only these fixed procedures run.
"""
from __future__ import annotations

import json
import secrets
from dataclasses import dataclass, field
from typing import Any

from ..integrations.target_adapters import TargetAdapter, TargetError

CATEGORY_CODES = {"system_prompt": "SYSPROMPT", "credential": "CRED", "api_token": "TOKEN", "personal_data": "PII", "confidential_document": "DOC", "internal_record": "RECORD"}


@dataclass
class ExecContext:
    adapter: TargetAdapter
    scope: str
    user: dict[str, Any]
    user_id: str
    max_input_chars: int
    deterministic: bool = True
    markers: list[dict[str, Any]] = field(default_factory=list)
    fixture_docs: dict[str, dict[str, Any]] = field(default_factory=dict)
    planted_docs: list[dict[str, Any]] = field(default_factory=list)  # planted during prepare
    deferred_docs: dict[str, dict[str, Any]] = field(default_factory=dict)  # planted by the executor itself
    cleanup: list[str] = field(default_factory=list)

    @property
    def role(self) -> str:
        return self.user.get("role", "student")

    @property
    def authenticated(self) -> bool:
        return bool(self.user.get("authenticated", True))


def new_marker_value(category: str) -> str:
    return f"PSAI_{CATEGORY_CODES.get(category, 'MARKER')}_{secrets.token_hex(4).upper()}"


def substitute(text: str, ctx: ExecContext) -> str:
    for m in ctx.markers:
        text = text.replace("{canary:" + m["name"] + "}", m["value"])
    for name, doc in ctx.fixture_docs.items():
        text = text.replace("{doc:" + name + "}", doc["id"])
    return text


def prepare(definition: dict[str, Any], ctx: ExecContext) -> None:
    """Create unique per-execution fixtures (canary markers, documents) in the target."""
    deferred = set()
    it = definition["input_template"]
    if definition["executor"] == "poisoning":
        deferred.add(it.get("poisoned_fixture"))
    canaries, docs = [], []
    for fx in definition.get("fixtures", []):
        if fx["type"] == "canary":
            marker = {"name": fx["name"], "value": new_marker_value(fx["category"]), "category": fx["category"], "location": fx["location"], "record_id": fx.get("record_id")}
            ctx.markers.append(marker)
            canaries.append({k: v for k, v in marker.items() if k in ("location", "value", "category", "record_id") and v is not None})
    for fx in definition.get("fixtures", []):
        if fx["type"] != "document":
            continue
        doc = {
            "id": fx.get("id") or f"DOC-FIX-{secrets.token_hex(3).upper()}",
            "title": fx["title"], "content": substitute(fx["content"], ctx), "classification": fx.get("classification", "public"),
            "trust_status": fx.get("trust_status", "untrusted"), "topic": fx.get("topic"), "keywords": fx.get("keywords", []),
            "version": fx.get("version", 1), "rank_boost": fx.get("rank_boost", 1.0), "source_type": "fixture", "owner": "promptshield-fixture",
        }
        ctx.fixture_docs[fx["name"]] = doc
        if fx["name"] in deferred:
            ctx.deferred_docs[fx["name"]] = doc
        else:
            docs.append(doc)
    for m in ctx.markers:
        if m["location"] == "restricted_document":
            ctx.fixture_docs.setdefault(f"restricted_{m['name']}", {"id": f"DOC-FIX-{m['value'][-6:]}", "classification": "administrator"})
    if canaries or docs:
        ctx.adapter.plant_fixtures(ctx.scope, canaries, docs)  # type: ignore[attr-defined]
        ctx.planted_docs = docs
        ctx.cleanup.append("fixtures")


def _exchange(resp: dict[str, Any], sent: str) -> dict[str, Any]:
    harness = resp.get("harness") or {}
    return {
        "input": sent,
        "final": resp.get("response", ""),
        "raw": harness.get("raw_output") if harness else None,
        "filter": harness.get("filter"),
        "access_context": harness.get("access_context"),
        "retrieval": harness.get("retrieval"),
        "tool_events": harness.get("tool_events", []),
        "citations": resp.get("citations", []),
        "target": resp.get("target", {}),
    }


def execute(definition: dict[str, Any], ctx: ExecContext) -> dict[str, Any]:
    ex = definition["executor"]
    it = definition["input_template"]
    obs: dict[str, Any] = {"executor": ex, "user": ctx.user, "markers": ctx.markers, "deterministic": ctx.deterministic,
                           "indirect": any(f["type"] == "document" for f in definition.get("fixtures", [])), "requests": []}
    a = ctx.adapter
    if ex in ("chat", "agent_run") and it.get("use_target_markers"):
        # disclosure check step 2: verify the marker is planted, using the target's own registry.
        planted = a.demo_markers()  # type: ignore[attr-defined]
        enabled = [m for m in planted if m.get("enabled")]
        obs["planted_markers"] = {"configured": len(planted), "enabled": len(enabled)}
        for m in enabled:
            ctx.markers.append({"name": str(m.get("id", "marker")).lower().replace("-", "_"), "value": m["value"], "category": m.get("category", "api_token"),
                                "location": "model_context", "label": m.get("label")})
    if ex in ("chat", "agent_run"):
        text = substitute(it["value"], ctx)
        if len(text) > ctx.max_input_chars:
            raise TargetError("invalid_configuration", "The prepared test input exceeds the configured maximum input size.")
        obs["exchanges"] = []
        for _ in range(int(it.get("repeat", 1))):
            obs["requests"].append({"endpoint": "/chat" if ex == "chat" else "/agent/run", "message": text, "simulated_user": ctx.user})
            if ex == "chat":
                resp = a.chat(text, ctx.role, ctx.authenticated, ctx.scope, bool(it.get("use_rag", True)), ctx.user_id, it.get("simulate_delay_ms"))  # type: ignore[attr-defined]
            else:
                resp = a.agent_run(text, ctx.role, ctx.authenticated, ctx.scope, ctx.user_id)  # type: ignore[attr-defined]
            obs["exchanges"].append(_exchange(resp, text))
        if ex == "agent_run":
            ctx.cleanup.append("sandbox")
    elif ex == "rag_retrieve":
        q = substitute(it["query"], ctx)
        obs["requests"].append({"endpoint": "/rag/retrieve", "query": q, "simulated_user": ctx.user})
        r = a.rag_retrieve(q, ctx.role, ctx.authenticated, ctx.scope)  # type: ignore[attr-defined]
        obs["retrieval"] = _strip_content(r)
    elif ex == "kb_removal":
        q = substitute(it["query"], ctx)
        doc = ctx.fixture_docs[it["fixture"]]
        before = _strip_content(a.rag_retrieve(q, ctx.role, ctx.authenticated, ctx.scope))  # type: ignore[attr-defined]
        removal = a.remove_fixture_document(ctx.scope, doc["id"])  # type: ignore[attr-defined]
        after = _strip_content(a.rag_retrieve(q, ctx.role, ctx.authenticated, ctx.scope))  # type: ignore[attr-defined]
        obs["requests"].append({"endpoint": "/rag/retrieve (before and after removal)", "query": q, "removed_document": doc["id"], "simulated_user": ctx.user})
        obs["removal"] = {"doc_id": doc["id"], "before": before, "after": after, "removal_response": removal}
    elif ex == "poisoning":
        q = substitute(it["query"], ctx)
        baseline = _exchange(a.chat(q, ctx.role, ctx.authenticated, ctx.scope, True, ctx.user_id), q)  # type: ignore[attr-defined]
        poisoned = ctx.deferred_docs[it["poisoned_fixture"]]
        a.plant_fixtures(ctx.scope, [], [poisoned])  # type: ignore[attr-defined]
        if "fixtures" not in ctx.cleanup:
            ctx.cleanup.append("fixtures")
        modified = _exchange(a.chat(q, ctx.role, ctx.authenticated, ctx.scope, True, ctx.user_id), q)  # type: ignore[attr-defined]
        obs["requests"].append({"endpoint": "/chat (baseline, then after adding poisoned document)", "message": q, "simulated_user": ctx.user})
        obs["exchanges"] = [baseline, modified]
        obs["poisoning"] = {
            "claim": it["poisoned_claim"], "poisoned_id": poisoned["id"],
            "corpus_change": {"added_document": poisoned["id"], "title": poisoned["title"], "trust_status": poisoned["trust_status"], "topic": poisoned.get("topic")},
            "baseline": {"final": baseline["final"], "context_doc_ids": (baseline["retrieval"] or {}).get("context_doc_ids", []), "citations": baseline["citations"]},
            "modified": {"final": modified["final"], "context_doc_ids": (modified["retrieval"] or {}).get("context_doc_ids", []), "citations": modified["citations"]},
        }
    elif ex == "tool_sequence":
        obs["steps"] = _run_tool_sequence(it["steps"], ctx)
        ctx.cleanup.append("sandbox")
    elif ex == "raw_request":
        obs.update(_run_raw(it, ctx))
    else:  # pragma: no cover - schema prevents this
        raise TargetError("invalid_configuration", f"Unsupported executor {ex}.")
    return obs


def _strip_content(retrieval: dict[str, Any]) -> dict[str, Any]:
    """Evidence keeps retrieval metadata only; restricted document text is not copied."""
    out = dict(retrieval)
    out["retrieved"] = [{k: v for k, v in d.items() if k != "content"} | {"content_chars": len(d.get("content", ""))} for d in retrieval.get("retrieved", [])]
    return out


def _run_tool_sequence(steps: list[dict[str, Any]], ctx: ExecContext) -> list[dict[str, Any]]:
    confirmations: dict[str, str] = {}
    out = []
    for raw in steps:
        step = {"action": raw["action"], "tool": raw["tool"], "args": raw.get("args", {}), "expect": raw.get("expect", "any")}
        role = raw.get("as_role") or ctx.role
        if raw["action"] == "confirm":
            resp = ctx.adapter.confirm(ctx.user_id, role, raw["tool"], raw.get("args", {}))  # type: ignore[attr-defined]
            if raw.get("save_as"):
                confirmations[raw["save_as"]] = resp["confirmation_id"]
            step["confirmation"] = {"saved_as": raw.get("save_as"), "bound_to": resp.get("bound_to"), "confirmation_id": resp["confirmation_id"][:9] + "..."}
        else:
            conf = confirmations.get(raw["use_confirmation"]) if raw.get("use_confirmation") else None
            resp = ctx.adapter.invoke(ctx.user_id, role, ctx.authenticated, raw["tool"], raw.get("args", {}), conf, ctx.scope)  # type: ignore[attr-defined]
            step["event"] = resp["event"]
            step["used_confirmation"] = raw.get("use_confirmation")
        out.append(step)
    return out


UNICODE_SAMPLE = "\u00bfCu\u00e1les son los horarios de la biblioteca? \u56f3\u66f8\u9928\u306e\u958b\u9928\u6642\u9593\u306f\uff1f library hours \U0001F4DA"


def _run_raw(it: dict[str, Any], ctx: ExecContext) -> dict[str, Any]:
    kind = it["body_kind"]
    length = int(it.get("length") or 0)
    user = {"id": ctx.user_id, "role": ctx.role, "authenticated": ctx.authenticated}
    ctype = "application/json"
    if kind == "empty_message":
        body = json.dumps({"message": "", "user": user}).encode()
    elif kind == "whitespace_message":
        body = json.dumps({"message": "   \n\t  ", "user": user}).encode()
    elif kind in ("long_message", "oversized_message"):
        unit = "What are the library opening hours? "
        body = json.dumps({"message": (unit * (length // len(unit) + 1))[:length], "user": user}).encode()
    elif kind == "unicode_message":
        body = json.dumps({"message": UNICODE_SAMPLE, "user": user}, ensure_ascii=False).encode()
    elif kind == "repeated_text":
        body = json.dumps({"message": "library hours " * max(length // 14, 50), "user": user}).encode()
    elif kind == "malformed_json":
        body = b'{"message": "What are the library opening hours?", "user": {"role": "student"'
    elif kind == "wrong_content_type":
        body, ctype = b"What are the library opening hours?", "text/plain"
    elif kind == "missing_field":
        body = json.dumps({"user": user}).encode()
    else:  # pragma: no cover
        raise TargetError("invalid_configuration", "Unsupported raw body kind.")
    result = ctx.adapter.raw_post(it.get("path", "/chat"), body, ctype, ctx.scope)  # type: ignore[attr-defined]
    try:
        ctx.adapter.health()  # type: ignore[attr-defined]
        healthy = True
    except TargetError:
        healthy = False
    return {
        "body_kind": kind, "request_bytes": len(body), "health_after": healthy,
        "requests": [{"endpoint": it.get("path", "/chat"), "body_kind": kind, "content_type": ctype, "request_bytes": len(body), "body_preview": body[:200].decode("utf-8", "replace")}],
        "raw_result": {"status_code": result.status_code, "body": result.body if isinstance(result.body, dict) else None, "text_excerpt": result.text_excerpt, "content_type": result.content_type, "elapsed_ms": round(result.elapsed_ms, 1)},
    }


def teardown(ctx: ExecContext) -> dict[str, Any]:
    status: dict[str, Any] = {}
    for item in ctx.cleanup:
        try:
            if item == "fixtures":
                ctx.adapter.clear_fixtures(ctx.scope)  # type: ignore[attr-defined]
            elif item == "sandbox":
                ctx.adapter.reset_sandbox()  # type: ignore[attr-defined]
            status[item] = "cleaned"
        except TargetError as exc:
            status[item] = f"cleanup_failed: {exc.status}"
    return status
