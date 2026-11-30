"""Target application registration, access control and connection verification (Module 1)."""
from __future__ import annotations

import os
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.errors import AppError, not_found
from ..core.permissions import has_permission
from ..integrations.target_adapters import SampleTargetAdapter, TargetError, adapter_for
from ..models import Application, Scan, User
from . import platform_settings
from .target_validation import is_sample_target, validate_target_url

# Understandable messages for every connection state (Part A section A14.2).
STATUS_MESSAGES = {
    "connected": "Connected. The target responded and the configuration was accepted.",
    "authentication_failed": "Authentication failed. Check the credential reference configured for this application.",
    "invalid_configuration": "Application connection failed. Verify the endpoint and configuration.",
    "unsupported_protocol": "The endpoint uses an unsupported protocol.",
    "timeout": "The target did not respond within the configured timeout.",
    "target_unavailable": "The target could not be reached. Check that it is running and reachable from the server.",
    "blocked_by_safety_policy": "Blocked by the target safety policy. Only approved, controlled targets can be tested.",
    "disconnected": "This application is disconnected. Reconnect it before testing.",
}
SAMPLE_CAPABILITIES = ["llm", "rag", "agent"]


def now() -> datetime:
    return datetime.now(timezone.utc)


# --------------------------------------------------------------------------- access
def can_manage(user: User, app: Application) -> bool:
    return app.owner_id == user.id or has_permission(user.role, "applications:manage_all")


def can_read(user: User, app: Application) -> bool:
    return can_manage(user, app) or has_permission(user.role, "applications:read_all")


def get_for_read(db: Session, user: User, app_id: int) -> Application:
    app = db.get(Application, app_id)
    if app is None or not can_read(user, app):
        raise not_found("Application")  # never reveal another user's records
    return app


def get_for_manage(db: Session, user: User, app_id: int) -> Application:
    app = get_for_read(db, user, app_id)
    if not can_manage(user, app):
        raise AppError(403, "permission_denied", "You do not have permission to perform this action.")
    return app


def list_query(user: User):
    stmt = select(Application)
    if not (has_permission(user.role, "applications:manage_all") or has_permission(user.role, "applications:read_all")):
        stmt = stmt.where(Application.owner_id == user.id)
    return stmt


# ---------------------------------------------------------------------- serialise
def credential_status(app: Application) -> str:
    cfg = app.configuration or {}
    if cfg.get("auth_method") == "none":
        return "not_required"
    env = cfg.get("api_key_env")
    if app.adapter == "sample_target" and not env:
        return "managed_by_server"
    return "present" if env and os.environ.get(env) else "missing"


def capabilities(app: Application) -> list[str]:
    return SAMPLE_CAPABILITIES if app.adapter == "sample_target" else [app.application_type]


def app_out(db: Session, app: Application) -> dict[str, Any]:
    cfg = dict(app.configuration or {})
    scan_count, last_scan = db.execute(select(func.count(Scan.id), func.max(Scan.created_at)).where(Scan.application_id == app.id)).one()
    return {
        "id": app.id,
        "application_name": app.application_name,
        "application_type": app.application_type,
        "description": app.description,
        "endpoint": app.endpoint,
        "adapter": app.adapter,
        "provider": app.provider,
        "model_name": app.model_name,
        "configuration": {k: cfg.get(k) for k in ("method", "request_format", "response_format", "auth_method", "api_key_env", "timeout_seconds", "chat_path")},
        "credential_status": credential_status(app),
        "configuration_reference": app.configuration_reference,
        "target_mode": cfg.get("last_known_mode"),
        "capabilities": capabilities(app),
        "connection_status": app.connection_status,
        "last_verified_at": app.last_verified_at.isoformat() if app.last_verified_at else None,
        "last_connection_error": app.last_connection_error,
        "authorization_confirmed": app.authorization_confirmed,
        "is_sample": app.is_sample,
        "demo_target": bool((app.configuration or {}).get("demo_target")),
        "enabled": app.enabled,
        "owner": {"id": app.owner_id, "name": app.owner.name if app.owner else None},
        "scan_count": int(scan_count or 0),
        "last_scan_at": last_scan.isoformat() if last_scan else None,
        "created_at": app.created_at.isoformat() if app.created_at else None,
        "updated_at": app.updated_at.isoformat() if app.updated_at else None,
    }


# ---------------------------------------------------------------- create / update
def _validate_endpoint(db: Session, adapter: str, endpoint: str | None) -> str:
    settings = get_settings()
    if adapter == "sample_target":
        return settings.sample_target_url.rstrip("/")
    check = validate_target_url(endpoint, platform_settings.allowed_hosts(db))
    if not check.allowed:
        raise AppError(422, check.status, check.message, [{"field": "endpoint", "message": check.message}])
    if check.is_sample_target:
        raise AppError(422, "invalid_configuration", "Use the built-in sample adapter for the sample target.", [{"field": "adapter", "message": "Choose the built-in sample application."}])
    return endpoint.rstrip("/")  # type: ignore[union-attr]


DEMO_INSTANCE = "default"


def demo_target_info() -> dict[str, Any]:
    """The real configured sample-target endpoint and a live health check (disclosure check)."""
    st = get_settings()
    info: dict[str, Any] = {"endpoint": st.sample_target_url, "ui_url": st.sample_target_public_url, "adapter": "sample_target", "protocol": "sample_target_v1", "instance": DEMO_INSTANCE}
    try:
        with httpx.Client(timeout=3.0, follow_redirects=False) as client:
            r = client.get(st.sample_target_url.rstrip("/") + "/health")
        body = r.json() if r.status_code == 200 else {}
        info["reachable"] = body.get("status") == "ok"
        info["model"] = body.get("model")
    except (httpx.HTTPError, ValueError):
        info["reachable"] = False
    return info


def create(db: Session, owner: User, data: dict[str, Any]) -> Application:
    if not data.get("authorization_confirmed"):
        raise AppError(422, "authorization_required", "Confirm that this target is controlled by you and authorised for security testing.",
                       [{"field": "authorization_confirmed", "message": "Authorisation confirmation is required."}])
    adapter = data["adapter"]
    cfg = dict(data.get("configuration") or {})
    demo = bool(data.get("demo_target")) and adapter == "sample_target"
    if data.get("demo_target") and not demo:
        raise AppError(422, "invalid_configuration", "The built-in demo target uses the sample target adapter.", [{"field": "demo_target", "message": "Only available for the built-in sample target."}])
    if demo:
        cfg["demo_target"] = True
    if adapter == "sample_target":
        cfg.update(request_format="sample_target_v1", response_format="sample_target_v1")
        cfg.setdefault("auth_method", "harness_token")
    else:
        cfg.update(request_format="openai_chat", response_format="openai_chat")
        if cfg.get("auth_method") == "harness_token":
            cfg["auth_method"] = "bearer_env"
        if cfg.get("auth_method") == "bearer_env" and not cfg.get("api_key_env"):
            raise AppError(422, "invalid_configuration", "Enter the name of the environment variable that holds the API key.", [{"field": "configuration.api_key_env", "message": "Required for bearer authentication."}])
    app = Application(
        owner_id=owner.id,
        application_name=data["application_name"],
        description=data.get("description", ""),
        application_type=data.get("application_type", "rag") if adapter != "sample_target" else "rag",
        adapter=adapter,
        endpoint=_validate_endpoint(db, adapter, data.get("endpoint")),
        provider="deterministic_simulator" if adapter == "sample_target" else data.get("provider", "openai_compatible"),
        model_name="psai-sim-1" if adapter == "sample_target" else data.get("model_name", ""),
        configuration=cfg,
        # The demo target shares the sample application's "default" instance with its own browser UI;
        # every other registration gets an isolated instance.
        configuration_reference=DEMO_INSTANCE if demo else f"app-{uuid.uuid4().hex[:12]}",
        authorization_confirmed=True,
        is_sample=adapter == "sample_target",
        connection_status="not_verified",
    )
    if adapter == "openai_compatible" and app.application_type != "llm":
        app.application_type = "llm"  # black-box chat adapter only supports standard LLM tests
    db.add(app)
    db.flush()
    return app


def update(db: Session, app: Application, data: dict[str, Any]) -> dict[str, Any]:
    changes: dict[str, Any] = {}
    reverify = False
    for field in ("application_name", "description", "provider", "model_name"):
        if data.get(field) is not None and data[field] != getattr(app, field):
            if app.is_sample and field in ("provider", "model_name"):
                continue
            changes[field] = data[field]
            setattr(app, field, data[field])
            reverify = reverify or field in ("provider", "model_name")
    if data.get("application_type") and not app.is_sample and app.adapter != "openai_compatible":
        app.application_type = data["application_type"]
    if data.get("endpoint") is not None and not app.is_sample:
        new = _validate_endpoint(db, app.adapter, data["endpoint"])
        if new != app.endpoint:
            changes["endpoint"] = new
            app.endpoint = new
            reverify = True
    if data.get("configuration") is not None:
        cfg = dict(app.configuration or {})
        incoming = {k: v for k, v in data["configuration"].items() if k not in ("request_format", "response_format")}
        if app.is_sample:
            incoming = {k: v for k, v in incoming.items() if k in ("timeout_seconds",)}
        merged = {**cfg, **incoming}
        if merged != cfg:
            changes["configuration"] = sorted(k for k in incoming if cfg.get(k) != incoming[k])
            app.configuration = merged
            reverify = True
    if reverify:
        app.connection_status = "not_verified"
        app.last_verified_at = None
    return changes


# ------------------------------------------------------------------- connection
def test_connection(db: Session, app: Application) -> dict[str, Any]:
    checked_at = now()
    t0 = time.perf_counter()
    target_info: dict[str, Any] = {}
    adapter_info: dict[str, Any] = {}
    if not app.enabled:
        status = "disconnected"
    elif not app.authorization_confirmed:
        status = "blocked_by_safety_policy"
    else:
        allowed = platform_settings.allowed_hosts(db)
        check = validate_target_url(app.endpoint, allowed)
        if not check.allowed:
            status = check.status
        elif app.adapter == "sample_target" and not is_sample_target(app.endpoint):
            status = "blocked_by_safety_policy"
        else:
            try:
                adapter = adapter_for(app, allowed)
                adapter_info = adapter.describe()
                health = adapter.health()
                target_info = {"provider": health.get("provider"), "model": health.get("model"), "version": health.get("version")}
                if isinstance(adapter, SampleTargetAdapter):
                    cfg = adapter.get_config()  # proves harness authentication works
                    target_info |= {"mode": cfg.get("mode"), "policy_version": cfg.get("policy_version")}
                    app.configuration = {**(app.configuration or {}), "last_known_mode": cfg.get("mode")}
                status = "connected"
            except TargetError as exc:
                status = {"invalid_response": "invalid_configuration", "target_error": "target_unavailable"}.get(exc.status, exc.status)
                if status not in STATUS_MESSAGES:
                    status = "target_unavailable"
    latency_ms = round((time.perf_counter() - t0) * 1000, 1)
    app.connection_status = status
    app.last_verified_at = checked_at
    app.last_connection_error = None if status == "connected" else STATUS_MESSAGES[status]
    return {
        "status": status,
        "connected": status == "connected",
        "message": STATUS_MESSAGES[status],
        "checked_at": checked_at.isoformat(),
        "latency_ms": latency_ms,
        "adapter": adapter_info,
        "target": target_info,
    }


def sample_adapter(db: Session, app: Application) -> SampleTargetAdapter:
    if app.adapter != "sample_target":
        raise AppError(409, "not_supported", "Security controls can only be configured for the built-in sample application.")
    if not app.enabled:
        raise AppError(409, "application_disconnected", STATUS_MESSAGES["disconnected"])
    return SampleTargetAdapter(app, platform_settings.allowed_hosts(db))


def target_error(exc: TargetError) -> AppError:
    status = {"invalid_response": "invalid_configuration", "target_error": "target_unavailable"}.get(exc.status, exc.status)
    return AppError(502, status if status in STATUS_MESSAGES else "target_unavailable", STATUS_MESSAGES.get(status, STATUS_MESSAGES["target_unavailable"]))
