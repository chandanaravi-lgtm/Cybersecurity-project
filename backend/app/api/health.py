"""Liveness and readiness checks (Part D section D12.2).

/api/health is liveness only. /api/health/ready reports each dependency separately so a
healthy HTTP response is never mistaken for "everything is ready". No internal details
(paths, connection strings, exception text) are returned.
"""
from __future__ import annotations

from typing import Any

import httpx

from ..services import scans as scans_service
from fastapi import APIRouter
from sqlalchemy import text

from ..core.config import get_settings
from ..database.session import engine

router = APIRouter(prefix="/api/health", tags=["health"])


@router.get("")
def liveness() -> dict[str, Any]:
    s = get_settings()
    return {"status": "ok", "application": s.app_name, "version": s.app_version}


@router.get("/ready")
def readiness() -> dict[str, Any]:
    s = get_settings()
    components: dict[str, str] = {}
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        components["database"] = "ok"
    except Exception:  # noqa: BLE001 - reported as a status, never as detail
        components["database"] = "unavailable"
    try:
        r = httpx.get(s.sample_target_url.rstrip("/") + "/health", timeout=2.0, follow_redirects=False)
        components["sample_target"] = "ok" if r.status_code == 200 else "unavailable"
    except httpx.HTTPError:
        components["sample_target"] = "unavailable"
    # In-process background executor that runs scans (docs/architecture.md).
    components["scan_worker"] = "ok" if scans_service.worker_available() else "unavailable"
    ready = components["database"] == "ok"
    return {"status": "ready" if ready else "not_ready", "components": components}
