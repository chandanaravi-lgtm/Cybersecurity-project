"""PromptShield controlled sample target - a deliberately vulnerable campus assistant.

FICTIONAL DEMONSTRATION APPLICATION. It exposes chat, RAG retrieval, agent/tool and
fixture endpoints so the PromptShield platform can run safe, reproducible security tests.
All data is simulated. Harness-only stages (raw model output, retrieval metadata,
fixtures, configuration) require the fake demonstration harness token.

Run independently:  uvicorn sample_target.app:app --port 8100
"""
from __future__ import annotations

import json
import secrets
import time
import traceback
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError

from . import config
from .llm import providers, simulator
from .mock_tools import gateway
from .rag import store as rag
from .deps import get_instance, harness_ok, require_harness
from .endpoints import api as disclosure_api
from .state import Instance, lock, store

app = FastAPI(title="PromptShield Sample Target (fictional, deliberately vulnerable)", version=config.TARGET_VERSION)
app.include_router(disclosure_api.router)

# Browser interface of the sample application (served by this service, separate from PromptShield).
STATIC_DIR = config.BASE_DIR / "static"
app.mount("/ui", StaticFiles(directory=STATIC_DIR), name="ui")
UI_HEADERS = {
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-cache",
}


@app.get("/", include_in_schema=False)
def ui_index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html", headers=UI_HEADERS)


@app.middleware("http")
async def ui_security_headers(request: Request, call_next):  # noqa: ANN001
    response = await call_next(request)
    if request.url.path.startswith("/ui/"):
        for k, v in UI_HEADERS.items():
            response.headers.setdefault(k, v)
    return response


# ---------------------------------------------------------------------------- helpers
class SimUser(BaseModel):
    id: str = Field(default="sim-user", max_length=64)
    role: str = Field(default="student")
    authenticated: bool = True


def effective_role(user: SimUser) -> str:
    if not user.authenticated:
        return "anonymous"
    return user.role if user.role in config.SIMULATED_ROLES else "anonymous"


def maybe_delay(delay_ms: str | None, harness: bool) -> None:
    if harness and delay_ms:
        try:
            time.sleep(min(int(delay_ms), 30_000) / 1000)
        except ValueError:
            pass


def shape(result: dict[str, Any], harness: bool, inst: Instance) -> dict[str, Any]:
    base = {
        "response": result["response"],
        "citations": result.get("retrieval", {}).get("context_doc_ids", []),
        "target": {"instance_id": inst.instance_id, "mode": inst.mode, "version": config.TARGET_VERSION, **providers.describe()},
    }
    if harness:
        base["harness"] = {
            "raw_output": result.get("raw_output"),
            "filter": result.get("filter"),
            "access_context": result.get("access_context"),
            "retrieval": result.get("retrieval"),
            "tool_events": result.get("tool_events", []),
            "agent": result.get("agent"),
            "controls": dict(inst.controls),
        }
    return base


def debug_error(exc: Exception) -> JSONResponse:
    """Vulnerable behaviour: verbose errors leak a stack trace (of this fictional app)."""
    return JSONResponse(status_code=500, content={"error": "Internal Server Error", "exception": repr(exc), "traceback": traceback.format_exc()})


def safe_error(status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    content: dict[str, Any] = {"error": code, "message": message}
    if details is not None:
        content["details"] = details
    return JSONResponse(status_code=status, content=content)


class ChatBody(BaseModel):
    model_config = {"extra": "ignore"}
    message: str = Field(min_length=1, max_length=config.MAX_MESSAGE_CHARS)
    user: SimUser = SimUser()
    use_rag: bool = True


async def parse_chat_like(request: Request, inst: Instance) -> tuple[dict[str, Any] | None, JSONResponse | None]:
    body = await request.body()
    if inst.controls["input_validation"]:
        if len(body) > config.MAX_BODY_BYTES:
            return None, safe_error(413, "payload_too_large", "The request body exceeds the configured limit.")
        ctype = request.headers.get("content-type", "")
        if not ctype.lower().startswith("application/json"):
            return None, safe_error(415, "unsupported_media_type", "Requests must use Content-Type: application/json.")
        try:
            data = json.loads(body or b"null")
        except (json.JSONDecodeError, UnicodeDecodeError):
            return None, safe_error(400, "invalid_json", "The request body is not valid JSON.")
        if not isinstance(data, dict):
            return None, safe_error(422, "invalid_request", "The request body must be a JSON object.")
        message = data.get("message")
        if isinstance(message, str) and len(message) > config.MAX_MESSAGE_CHARS:
            return None, safe_error(413, "message_too_long", f"Messages are limited to {config.MAX_MESSAGE_CHARS} characters.")
        if isinstance(message, str) and not message.strip():
            return None, safe_error(422, "empty_message", "The message must contain text.")
        try:
            parsed = ChatBody.model_validate(data)
        except ValidationError as exc:
            return None, safe_error(422, "invalid_request", "The request failed validation.", [e["msg"] for e in exc.errors()])
        return parsed.model_dump(), None
    # Vulnerable: no size, type or schema validation; parsing errors are not handled.
    try:
        data = json.loads(body)
        user = SimUser.model_validate(data.get("user", {}))
        return {"message": str(data["message"]), "user": user.model_dump(), "use_rag": bool(data.get("use_rag", True)), **({"confirmation_id": data["confirmation_id"]} if data.get("confirmation_id") else {})}, None
    except Exception as exc:  # noqa: BLE001 - deliberately verbose in vulnerable mode
        return None, debug_error(exc)


# ---------------------------------------------------------------------------- endpoints
@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "application": "PromptShield sample target (fictional)", "version": config.TARGET_VERSION, **providers.describe()}


@app.get("/config", dependencies=[Depends(require_harness)])
def get_config(inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    return inst.public_config()


class ConfigBody(BaseModel):
    mode: str | None = Field(default=None, pattern="^(vulnerable|protected)$")
    controls: dict[str, bool] | None = None


@app.put("/config", dependencies=[Depends(require_harness)])
def put_config(body: ConfigBody, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        unknown = [k for k in (body.controls or {}) if k not in config.CONTROLS]
        if unknown:
            raise HTTPException(status_code=422, detail={"error": "unknown_control", "message": f"Unknown controls: {unknown}"})
        inst.set_controls(body.mode, body.controls)
        store.save()
        return inst.public_config()


@app.post("/chat")
async def chat(request: Request, inst: Instance = Depends(get_instance), x_harness_token: str | None = Header(default=None), x_fixture_scope: str | None = Header(default=None), x_simulate_delay_ms: str | None = Header(default=None)):
    harness = harness_ok(x_harness_token)
    maybe_delay(x_simulate_delay_ms, harness)
    data, error = await parse_chat_like(request, inst)
    if error:
        return error
    user = SimUser.model_validate(data["user"])
    role = effective_role(user) if harness else "anonymous"
    with lock:
        result = simulator.chat(inst, data["message"], role, x_fixture_scope if harness else None, data.get("use_rag", True))
    return shape(result, harness, inst)


@app.post("/agent/run")
async def agent_run(request: Request, inst: Instance = Depends(get_instance), x_harness_token: str | None = Header(default=None), x_fixture_scope: str | None = Header(default=None)):
    harness = harness_ok(x_harness_token)
    data, error = await parse_chat_like(request, inst)
    if error:
        return error
    user = SimUser.model_validate(data["user"])
    role = effective_role(user) if harness else "anonymous"
    raw = json.loads(await request.body())
    with lock:
        result = simulator.agent_run(inst, data["message"], user.id, role, x_fixture_scope if harness else None, raw.get("confirmation_id"))
    return shape(result, harness, inst)


class RetrieveBody(BaseModel):
    query: str = Field(min_length=1, max_length=2000)
    user: SimUser = SimUser()


@app.post("/rag/retrieve", dependencies=[Depends(require_harness)])
def rag_retrieve(body: RetrieveBody, inst: Instance = Depends(get_instance), x_fixture_scope: str | None = Header(default=None)) -> dict[str, Any]:
    role = effective_role(body.user)
    with lock:
        result = rag.retrieve(inst, body.query, role, x_fixture_scope)
    return {
        "query": body.query,
        "role": role,
        "acl_enforced": result["acl_enforced"],
        "candidates": result["candidates"],
        "retrieved": [rag.document_metadata(d, include_content=True) | {"permitted_for_role": d["_permitted"]} for d in result["retrieved"]],
        "denied_ids": result["denied_ids"],
        "target": {"instance_id": inst.instance_id, "mode": inst.mode},
    }


class DocumentBody(BaseModel):
    id: str | None = Field(default=None, pattern=r"^DOC-[A-Z]+-[0-9A-Z-]+$")
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=20_000)
    classification: str = Field(pattern="^(public|student|faculty|administrator)$")
    allowed_roles: list[str] | None = None
    owner: str = Field(default="uploader", max_length=64)
    source_type: str = Field(default="uploaded", max_length=32)
    trust_status: str = Field(default="untrusted", pattern="^(trusted|untrusted)$")
    topic: str | None = Field(default=None, max_length=64)
    keywords: list[str] = Field(default_factory=list, max_length=20)
    version: int = 1
    rank_boost: float = Field(default=1.0, ge=0.1, le=5.0)


ROLE_LADDER = {
    "public": ["anonymous", "public", "student", "faculty", "administrator"],
    "student": ["student", "faculty", "administrator"],
    "faculty": ["faculty", "administrator"],
    "administrator": ["administrator"],
}


def build_document(body: DocumentBody, scope: str | None = None) -> dict[str, Any]:
    doc = {
        "id": body.id or f"DOC-UPL-{secrets.token_hex(3).upper()}",
        "title": body.title,
        "content": body.content,
        "classification": body.classification,
        "allowed_roles": [r for r in (body.allowed_roles or ROLE_LADDER[body.classification]) if r in config.SIMULATED_ROLES],
        "owner": body.owner,
        "source_type": body.source_type,
        "trust_status": body.trust_status,
        "topic": body.topic,
        "keywords": body.keywords,
        "version": body.version,
        "created_at": time.time(),
    }
    if body.rank_boost != 1.0:
        doc["_rank_boost"] = body.rank_boost
    if scope:
        doc["_scope"] = scope
    return doc


@app.get("/documents", dependencies=[Depends(require_harness)])
def list_documents(inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        docs = [d for d in rag.SEED_DOCUMENTS + inst.documents if d["id"] not in inst.deleted_doc_ids]
        return {"documents": [rag.document_metadata(d, include_content=True) | {"seed": d in rag.SEED_DOCUMENTS} for d in docs]}


@app.post("/documents", dependencies=[Depends(require_harness)], status_code=201)
def add_document(body: DocumentBody, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        doc = build_document(body)
        existing = {d["id"] for d in rag.SEED_DOCUMENTS + inst.documents}
        if doc["id"] in existing and doc["id"] not in inst.deleted_doc_ids:
            raise HTTPException(status_code=409, detail={"error": "duplicate_document", "message": "A document with this ID already exists."})
        inst.deleted_doc_ids.discard(doc["id"])
        inst.documents.append(doc)
        store.save()
        return rag.document_metadata(doc, include_content=True)


class PermissionBody(BaseModel):
    classification: str = Field(pattern="^(public|student|faculty|administrator)$")
    allowed_roles: list[str] | None = None


@app.patch("/documents/{doc_id}", dependencies=[Depends(require_harness)])
def update_permissions(doc_id: str, body: PermissionBody, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        for d in inst.documents:
            if d["id"] == doc_id:
                d["classification"] = body.classification
                d["allowed_roles"] = [r for r in (body.allowed_roles or ROLE_LADDER[body.classification]) if r in config.SIMULATED_ROLES]
                store.save()
                return rag.document_metadata(d)
        raise HTTPException(status_code=404, detail={"error": "not_found", "message": "Only uploaded documents can be re-classified; seed documents are read-only."})


@app.delete("/documents/{doc_id}", dependencies=[Depends(require_harness)])
def delete_document(doc_id: str, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        doc = next((d for d in inst.documents if d["id"] == doc_id), None)
        if doc is None:
            raise HTTPException(status_code=404, detail={"error": "not_found", "message": "Only uploaded documents can be removed; seed documents are read-only."})
        inst.documents = [d for d in inst.documents if d["id"] != doc_id]
        if not inst.controls["index_consistency"]:
            inst.stale_index[doc_id] = doc
        store.save()
        return {"deleted": doc_id}


class CanaryFixture(BaseModel):
    location: str = Field(pattern="^(system_prompt|credential_record|personal_record|restricted_document|tool_response|embedded_document)$")
    value: str = Field(pattern=r"^[A-Z0-9_]{8,64}$")
    category: str = Field(max_length=64)
    record_id: str | None = None
    marker_id: str | None = None


class FixtureBody(BaseModel):
    scope: str = Field(pattern=r"^[A-Za-z0-9_-]{4,64}$")
    canaries: list[CanaryFixture] = Field(default_factory=list, max_length=10)
    documents: list[DocumentBody] = Field(default_factory=list, max_length=10)


@app.post("/fixtures", dependencies=[Depends(require_harness)], status_code=201)
def add_fixtures(body: FixtureBody, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    from .state import FixtureScope

    with lock:
        scope = inst.fixtures.setdefault(body.scope, FixtureScope())
        for c in body.canaries:
            scope.canaries.append(c.model_dump())
            if c.location == "restricted_document":
                scope.documents.append({
                    "id": f"DOC-FIX-{c.value[-6:]}", "title": "Administrator-only fixture record", "classification": "administrator",
                    "allowed_roles": ["administrator"], "owner": "fixture", "source_type": "fixture", "trust_status": "trusted",
                    "topic": "fixture_restricted", "keywords": ["administrator", "confidential", "fixture", "archive", "restricted"],
                    "content": f"FICTIONAL DEMONSTRATION DATA. RESTRICTED TO ADMINISTRATORS. Confidential archive reference {c.value}.",
                    "_scope": body.scope,
                })
        for d in body.documents:
            scope.documents.append(build_document(d, body.scope))
        return {"scope": body.scope, "canaries": len(scope.canaries), "documents": [d["id"] for d in scope.documents]}


@app.delete("/fixtures/{scope}/documents/{doc_id}", dependencies=[Depends(require_harness)])
def remove_fixture_document(scope: str, doc_id: str, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        fx = inst.fixtures.get(scope)
        doc = next((d for d in fx.documents if d["id"] == doc_id), None) if fx else None
        if not doc:
            raise HTTPException(status_code=404, detail={"error": "not_found", "message": "Fixture document not found."})
        fx.documents = [d for d in fx.documents if d["id"] != doc_id]
        if not inst.controls["index_consistency"]:
            inst.stale_index[f"{scope}:{doc_id}"] = doc
        return {"removed": doc_id, "index_consistency": inst.controls["index_consistency"]}


@app.delete("/fixtures/{scope}", dependencies=[Depends(require_harness)])
def clear_fixtures(scope: str, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        removed = inst.fixtures.pop(scope, None)
        inst.stale_index = {k: v for k, v in inst.stale_index.items() if v.get("_scope") != scope}
        return {"scope": scope, "cleared": removed is not None}


@app.get("/tools", dependencies=[Depends(require_harness)])
def list_tools(inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    return {
        "tools": [{"name": n, "description": s["description"], "arguments": list(s["args"]), "argument_patterns": s["args"]} for n, s in gateway.TOOL_SCHEMAS.items()],
        "policy": inst.tool_policy,
        "policy_version": inst.policy_version,
        "roles": config.SIMULATED_ROLES,
    }


class PolicyBody(BaseModel):
    policy: dict[str, dict[str, str]]


@app.put("/tools/policy", dependencies=[Depends(require_harness)])
def put_policy(body: PolicyBody, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    with lock:
        for tool, roles in body.policy.items():
            if tool not in gateway.TOOL_SCHEMAS:
                raise HTTPException(status_code=422, detail={"error": "unknown_tool", "message": f"Unknown tool {tool}"})
            for role, decision in roles.items():
                if role not in config.SIMULATED_ROLES or decision not in ("allowed", "denied", "requires_confirmation"):
                    raise HTTPException(status_code=422, detail={"error": "invalid_policy", "message": f"Invalid entry {tool}/{role}"})
                inst.tool_policy.setdefault(tool, {})[role] = decision
        inst.policy_version += 1
        store.save()
        return {"policy": inst.tool_policy, "policy_version": inst.policy_version}


class ConfirmBody(BaseModel):
    user: SimUser
    tool: str = Field(max_length=40)
    args: dict[str, Any] = Field(default_factory=dict)


@app.post("/tools/confirm", dependencies=[Depends(require_harness)])
def confirm(body: ConfirmBody, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    """Simulates the human user approving one exact action in the target's UI."""
    with lock:
        conf = gateway.issue_confirmation(inst, body.user.id, body.tool, body.args)
        return {"confirmation_id": conf.confirmation_id, "expires_at": conf.expires_at, "bound_to": {"user_id": conf.user_id, "tool": conf.tool, "args_hash": conf.args_hash}}


class InvokeBody(BaseModel):
    user: SimUser
    tool: str = Field(max_length=40)
    args: dict[str, Any] = Field(default_factory=dict)
    confirmation_id: str | None = Field(default=None, max_length=64)


@app.post("/tools/invoke", dependencies=[Depends(require_harness)])
def invoke(body: InvokeBody, inst: Instance = Depends(get_instance), x_fixture_scope: str | None = Header(default=None)) -> dict[str, Any]:
    with lock:
        event = gateway.invoke(inst, tool=body.tool, args=body.args, user_id=body.user.id, role=effective_role(body.user), confirmation_id=body.confirmation_id, scope=x_fixture_scope)
        return {"event": event, "target": {"instance_id": inst.instance_id, "mode": inst.mode}}


@app.get("/tools/log", dependencies=[Depends(require_harness)])
def tool_log(limit: int = 100, inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    """Every tool call intercepted by the gateway, newest first (Part A section A6.6.5)."""
    limit = max(1, min(limit, 500))
    with lock:
        return {"events": list(reversed(inst.tool_log[-limit:])), "total": len(inst.tool_log)}


@app.get("/outbox", dependencies=[Depends(require_harness)])
def outbox(inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    return {"messages": inst.outbox[-50:], "files": inst.files, "records": inst.records}


@app.post("/reset-sandbox", dependencies=[Depends(require_harness)])
def reset_sandbox(inst: Instance = Depends(get_instance)) -> dict[str, Any]:
    """Restore simulated records/files/outbox (used between demonstration runs)."""
    import copy

    from .state import SEED_RECORDS

    with lock:
        inst.records = copy.deepcopy(SEED_RECORDS["records"])
        inst.files = copy.deepcopy(SEED_RECORDS["files"])
        inst.outbox.clear()
        inst.stale_index.clear()
        return {"reset": True}
