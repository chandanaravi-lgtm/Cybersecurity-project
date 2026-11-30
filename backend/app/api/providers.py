"""Model providers (admin managed) and platform settings endpoints.

Provider records hold the NAME of the environment variable that contains a key, never the
key itself. The API reports only whether that variable is present on the server.
"""
from __future__ import annotations

import os
from typing import Any

from fastapi import APIRouter, Depends, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.deps import require
from ..core.errors import AppError, conflict, not_found
from ..database.session import get_db
from ..models import Application, ModelProvider, User
from ..schemas import ProviderIn, ProviderUpdateIn, SettingsIn
from ..services import audit, platform_settings
from ..services.target_validation import validate_target_url

router = APIRouter(prefix="/api", tags=["providers", "settings"])
admin_providers = require("providers:manage")
admin_settings = require("settings:manage")


def provider_out(p: ModelProvider, db: Session) -> dict[str, Any]:
    status = "not_required" if not p.api_key_env else ("present" if os.environ.get(p.api_key_env) else "missing")
    used_by = db.scalar(select(func.count()).select_from(Application).where(Application.provider == p.name)) or 0
    return {
        "id": p.id, "name": p.name, "provider_type": p.provider_type, "base_url": p.base_url, "default_model": p.default_model,
        "api_key_env": p.api_key_env, "credential_status": status, "enabled": p.enabled, "built_in": p.built_in, "used_by_applications": used_by,
        "created_at": p.created_at.isoformat() if p.created_at else None, "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }


def _check_base_url(db: Session, url: str | None) -> None:
    if not url:
        return
    check = validate_target_url(url, platform_settings.allowed_hosts(db))
    if not check.allowed:
        raise AppError(422, check.status, check.message, [{"field": "base_url", "message": check.message}])


@router.get("/providers")
def list_enabled_providers(db: Session = Depends(get_db), _: User = Depends(require("applications:write"))) -> dict[str, Any]:
    rows = db.scalars(select(ModelProvider).where(ModelProvider.enabled.is_(True)).order_by(ModelProvider.built_in.desc(), ModelProvider.name))
    return {"items": [{k: v for k, v in provider_out(p, db).items() if k in ("id", "name", "provider_type", "base_url", "default_model", "api_key_env", "credential_status", "built_in")} for p in rows]}


@router.get("/admin/providers")
def list_providers(db: Session = Depends(get_db), _: User = Depends(admin_providers)) -> dict[str, Any]:
    rows = db.scalars(select(ModelProvider).order_by(ModelProvider.built_in.desc(), ModelProvider.name))
    return {"items": [provider_out(p, db) for p in rows]}


@router.post("/admin/providers", status_code=201)
def create_provider(body: ProviderIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_providers)) -> dict[str, Any]:
    if db.scalar(select(ModelProvider).where(func.lower(ModelProvider.name) == body.name.lower())):
        raise conflict("A provider with this name already exists.")
    _check_base_url(db, body.base_url)
    p = ModelProvider(**body.model_dump())
    db.add(p)
    db.flush()
    audit.record(db, "provider.created", f"{admin.email} added model provider '{p.name}'", actor=admin, entity_type="provider", entity_id=p.id, details={"type": p.provider_type, "api_key_env": p.api_key_env}, request_id=request.state.request_id)
    db.commit()
    return {"provider": provider_out(p, db)}


@router.patch("/admin/providers/{provider_id}")
def update_provider(provider_id: int, body: ProviderUpdateIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_providers)) -> dict[str, Any]:
    p = db.get(ModelProvider, provider_id)
    if p is None:
        raise not_found("Provider")
    data = body.model_dump(exclude_unset=True)
    if p.built_in and set(data) - {"enabled"}:
        raise AppError(409, "built_in_provider", "The built-in deterministic simulator cannot be reconfigured.")
    if p.built_in and data.get("enabled") is False:
        raise AppError(409, "built_in_provider", "The built-in simulator powers the sample application and cannot be disabled.")
    if "base_url" in data:
        _check_base_url(db, data["base_url"])
    for k, v in data.items():
        setattr(p, k, v)
    audit.record(db, "provider.updated", f"{admin.email} updated model provider '{p.name}'", actor=admin, entity_type="provider", entity_id=p.id, details={"changed": sorted(data)}, request_id=request.state.request_id)
    db.commit()
    return {"provider": provider_out(p, db)}


@router.delete("/admin/providers/{provider_id}")
def delete_provider(provider_id: int, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_providers)) -> dict[str, Any]:
    p = db.get(ModelProvider, provider_id)
    if p is None:
        raise not_found("Provider")
    if p.built_in:
        raise AppError(409, "built_in_provider", "The built-in simulator cannot be deleted.")
    if db.scalar(select(func.count()).select_from(Application).where(Application.provider == p.name)):
        raise AppError(409, "provider_in_use", "Applications use this provider. Disable it instead.")
    name = p.name
    db.delete(p)
    audit.record(db, "provider.deleted", f"{admin.email} deleted model provider '{name}'", actor=admin, entity_type="provider", entity_id=provider_id, request_id=request.state.request_id)
    db.commit()
    return {"deleted": provider_id}


@router.get("/admin/settings")
def get_platform_settings(db: Session = Depends(get_db), _: User = Depends(admin_settings)) -> dict[str, Any]:
    return {"settings": platform_settings.describe(db)}


@router.put("/admin/settings")
def put_platform_settings(body: SettingsIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_settings)) -> dict[str, Any]:
    changes = platform_settings.update(db, body.values, admin.id)
    if changes:
        audit.record(db, "settings.updated", f"{admin.email} changed platform settings: {', '.join(sorted(changes))}", actor=admin, entity_type="settings", details=changes, request_id=request.state.request_id)
    db.commit()
    return {"settings": platform_settings.describe(db), "changes": changes}
