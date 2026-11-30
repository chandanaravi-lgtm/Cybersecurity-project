"""Application (target) endpoints - Part A section A10.2, Part B section B3."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..core.deps import require
from ..core.errors import AppError
from ..database.session import get_db
from ..integrations.target_adapters import TargetError
from ..models import Application, Scan, User
from ..schemas import ApplicationIn, ApplicationUpdateIn, Strict, TargetConfigIn
from ..services import applications as svc
from ..services import audit

router = APIRouter(prefix="/api/applications", tags=["applications"])
reader = require("applications:read")
writer = require("applications:write")


class SampleAppIn(Strict):
    application_name: str = Field(default="Northbridge Campus Assistant (sample)", min_length=2, max_length=120)
    mode: Literal["vulnerable", "protected"] = "vulnerable"


@router.get("")
def list_applications(
    db: Session = Depends(get_db), user: User = Depends(reader),
    q: str | None = Query(default=None, max_length=100), application_type: str | None = Query(default=None, pattern="^(llm|rag|agent)$"),
    connection_status: str | None = Query(default=None, max_length=32), page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    stmt = svc.list_query(user)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(Application.application_name).like(like), func.lower(Application.description).like(like)))
    if application_type:
        stmt = stmt.where(Application.application_type == application_type)
    if connection_status:
        stmt = stmt.where(Application.connection_status == connection_status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Application.created_at.desc(), Application.id.desc()).offset((page - 1) * page_size).limit(page_size))
    return {"items": [svc.app_out(db, a) for a in rows], "total": total, "page": page, "page_size": page_size}


@router.post("", status_code=201)
def create_application(body: ApplicationIn, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.create(db, user, body.model_dump())
    audit.record(db, "application.created", f"{user.email} registered application '{app.application_name}'", actor=user, entity_type="application", entity_id=app.id,
                 details={"adapter": app.adapter, "type": app.application_type, "sample": app.is_sample}, request_id=request.state.request_id)
    db.commit()
    return {"application": svc.app_out(db, app)}


@router.post("/sample", status_code=201)
def create_sample_application(body: SampleAppIn, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    """One-step registration of the built-in controlled sample target, then a connection test."""
    app = svc.create(db, user, {"application_name": body.application_name, "description": "Built-in, deliberately vulnerable campus assistant (LLM + RAG + mock agent tools). Fictional data only.",
                                 "adapter": "sample_target", "authorization_confirmed": True, "configuration": {"auth_method": "harness_token", "timeout_seconds": 10}})
    audit.record(db, "application.created", f"{user.email} registered the built-in sample application", actor=user, entity_type="application", entity_id=app.id, details={"adapter": "sample_target", "sample": True}, request_id=request.state.request_id)
    db.commit()
    mode_error = None
    try:
        cfg = svc.sample_adapter(db, app).put_config({"mode": body.mode})
        app.configuration = {**app.configuration, "last_known_mode": cfg.get("mode")}
    except TargetError as exc:
        mode_error = svc.target_error(exc).message
    result = svc.test_connection(db, app)
    audit.record(db, "application.connection_test", f"Connection test for '{app.application_name}': {result['status']}", actor=user, entity_type="application", entity_id=app.id,
                 outcome="success" if result["connected"] else "failure", details={"status": result["status"], "latency_ms": result["latency_ms"]}, request_id=request.state.request_id)
    db.commit()
    return {"application": svc.app_out(db, app), "connection": result, "mode_error": mode_error}


@router.get("/demo-target")
def demo_target(user: User = Depends(reader)) -> dict[str, Any]:
    """Configured endpoint of the built-in PromptShield demo target (auto-filled by the Add Application wizard)."""
    return {"demo_target": svc.demo_target_info()}


@router.get("/{app_id}")
def get_application(app_id: int, db: Session = Depends(get_db), user: User = Depends(reader)) -> dict[str, Any]:
    app = svc.get_for_read(db, user, app_id)
    return {"application": svc.app_out(db, app), "can_manage": svc.can_manage(user, app)}


@router.patch("/{app_id}")
def update_application(app_id: int, body: ApplicationUpdateIn, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.get_for_manage(db, user, app_id)
    data = body.model_dump(exclude_unset=True)
    enabled = data.pop("enabled", None)
    changes = svc.update(db, app, data)
    if enabled is not None and enabled != app.enabled:
        raise AppError(422, "validation_error", "Use the disconnect and reconnect actions to change the connection state.")
    if changes:
        audit.record(db, "application.updated", f"{user.email} updated application '{app.application_name}'", actor=user, entity_type="application", entity_id=app.id, details={"changed": sorted(changes)}, request_id=request.state.request_id)
    db.commit()
    return {"application": svc.app_out(db, app), "changes": sorted(changes), "reverification_required": app.connection_status == "not_verified"}


@router.delete("/{app_id}")
def delete_application(app_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.get_for_manage(db, user, app_id)
    if db.scalar(select(func.count()).select_from(Scan).where(Scan.application_id == app.id)):
        raise AppError(409, "application_has_scans", "This application has scan history that must be preserved. Disconnect it instead of deleting it.")
    name = app.application_name
    db.delete(app)
    audit.record(db, "application.deleted", f"{user.email} deleted application '{name}'", actor=user, entity_type="application", entity_id=app_id, request_id=request.state.request_id)
    db.commit()
    return {"deleted": app_id}


@router.post("/{app_id}/test-connection")
def test_connection(app_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.get_for_manage(db, user, app_id)
    result = svc.test_connection(db, app)
    audit.record(db, "application.connection_test", f"Connection test for '{app.application_name}': {result['status']}", actor=user, entity_type="application", entity_id=app.id,
                 outcome="success" if result["connected"] else "failure", details={"status": result["status"], "latency_ms": result["latency_ms"]}, request_id=request.state.request_id)
    db.commit()
    return {"connection": result, "application": svc.app_out(db, app)}


@router.post("/{app_id}/disconnect")
def disconnect(app_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.get_for_manage(db, user, app_id)
    app.enabled = False
    app.connection_status = "disconnected"
    audit.record(db, "application.disconnected", f"{user.email} disconnected '{app.application_name}'", actor=user, entity_type="application", entity_id=app.id, request_id=request.state.request_id)
    db.commit()
    return {"application": svc.app_out(db, app)}


@router.post("/{app_id}/reconnect")
def reconnect(app_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.get_for_manage(db, user, app_id)
    app.enabled = True
    result = svc.test_connection(db, app)
    audit.record(db, "application.reconnected", f"{user.email} reconnected '{app.application_name}': {result['status']}", actor=user, entity_type="application", entity_id=app.id,
                 outcome="success" if result["connected"] else "failure", details={"status": result["status"]}, request_id=request.state.request_id)
    db.commit()
    return {"connection": result, "application": svc.app_out(db, app)}


@router.get("/{app_id}/target-config")
def get_target_config(app_id: int, db: Session = Depends(get_db), user: User = Depends(reader)) -> dict[str, Any]:
    app = svc.get_for_read(db, user, app_id)
    try:
        cfg = svc.sample_adapter(db, app).get_config()
    except TargetError as exc:
        raise svc.target_error(exc) from exc
    if (app.configuration or {}).get("last_known_mode") != cfg.get("mode"):
        app.configuration = {**(app.configuration or {}), "last_known_mode": cfg.get("mode")}
        db.commit()
    return {"target_config": cfg}


@router.put("/{app_id}/target-config")
def put_target_config(app_id: int, body: TargetConfigIn, request: Request, db: Session = Depends(get_db), user: User = Depends(writer)) -> dict[str, Any]:
    app = svc.get_for_manage(db, user, app_id)
    if body.mode is None and not body.controls:
        raise AppError(422, "validation_error", "Choose a mode or at least one control to change.")
    adapter = svc.sample_adapter(db, app)
    try:
        before = adapter.get_config()
        unknown = sorted(set(body.controls or {}) - set(before.get("controls", {})))
        if unknown:
            raise AppError(422, "unknown_control", f"Unknown security controls: {', '.join(unknown)}.", [{"field": "controls", "message": f"Unknown: {', '.join(unknown)}"}])
        after = adapter.put_config(body.model_dump(exclude_none=True))
    except TargetError as exc:
        raise svc.target_error(exc) from exc
    changed = {k: {"from": before["controls"].get(k), "to": v} for k, v in after["controls"].items() if before["controls"].get(k) != v}
    app.configuration = {**(app.configuration or {}), "last_known_mode": after.get("mode")}
    audit.record(db, "application.target_config_changed", f"{user.email} set '{app.application_name}' to {after.get('mode')} mode", actor=user, entity_type="application", entity_id=app.id,
                 details={"mode": {"from": before.get("mode"), "to": after.get("mode")}, "controls": changed}, request_id=request.state.request_id)
    db.commit()
    return {"target_config": after, "changed_controls": changed}
