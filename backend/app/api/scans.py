"""Scan endpoints: create, progress, cancel, rerun, executions and logs."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.deps import require, require_any
from ..database.session import get_db
from ..models import Scan, User
from ..schemas import ScanCreateIn
from ..services import applications as app_svc
from ..services import audit
from ..services import scans as svc

router = APIRouter(prefix="/api/scans", tags=["scans"])
run_perm = require("scans:run")
read_perm = require_any("scans:run", "scans:read_all")


@router.post("", status_code=201)
def create_scan(body: ScanCreateIn, request: Request, db: Session = Depends(get_db), user: User = Depends(run_perm)) -> dict[str, Any]:
    app = app_svc.get_for_read(db, user, body.application_id)
    if not app_svc.can_manage(user, app):
        from ..core.errors import forbidden

        raise forbidden("You can only run scans on applications you own or manage.")
    result = svc.create_scan(db, user, app, scan_name=body.scan_name, categories=body.categories, test_case_ids=body.test_case_ids, idempotency_key=body.idempotency_key)
    if result["created"]:
        audit.record(db, "scan.created", f"{user.email} started scan '{result['scan']['scan_name']}' on application {app.application_name}", actor=user, entity_type="scan", entity_id=result["scan"]["id"],
                     details={"application_id": app.id, "total_selected": result["scan"]["total_selected"]}, request_id=request.state.request_id)
        db.commit()
    return result


@router.get("")
def list_scans(
    db: Session = Depends(get_db), user: User = Depends(read_perm),
    application_id: int | None = Query(default=None), status: str | None = Query(default=None, max_length=24),
    kind: str | None = Query(default=None, pattern="^(assessment|rerun|retest|adhoc)$"), workbench: str | None = Query(default=None, pattern="^(rag|agent)$"),
    page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    stmt = select(Scan)
    from ..core.permissions import has_permission

    if not has_permission(user.role, "scans:read_all"):
        stmt = stmt.where(Scan.initiated_by == user.id)
    if application_id:
        stmt = stmt.where(Scan.application_id == application_id)
    if status:
        stmt = stmt.where(Scan.status == status)
    if kind:
        stmt = stmt.where(Scan.scan_kind == kind)
    if workbench:
        stmt = stmt.where(Scan.configuration_snapshot["workbench"].as_string() == workbench)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Scan.created_at.desc(), Scan.id.desc()).offset((page - 1) * page_size).limit(page_size))
    return {"items": [svc.scan_out(db, s) for s in rows], "total": total, "page": page, "page_size": page_size}


@router.get("/{scan_id}/executions/{execution_id}")
def get_execution(scan_id: int, execution_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    svc.get_for_read(db, user, scan_id)
    return {"execution": svc.execution_detail(db, scan_id, execution_id)}


@router.get("/{scan_id}")
def get_scan(scan_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    scan = svc.get_for_read(db, user, scan_id)
    return {"scan": svc.scan_out(db, scan)}


@router.get("/{scan_id}/progress")
def get_progress(scan_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    scan = svc.get_for_read(db, user, scan_id)
    return {"progress": svc.progress(db, scan)}


@router.post("/{scan_id}/cancel")
def cancel_scan(scan_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(run_perm)) -> dict[str, Any]:
    scan = svc.get_for_read(db, user, scan_id)
    result = svc.cancel(db, scan)
    audit.record(db, "scan.cancelled", f"{user.email} cancelled scan #{scan_id}", actor=user, entity_type="scan", entity_id=scan_id, request_id=request.state.request_id)
    db.commit()
    return {"scan": result}


@router.post("/{scan_id}/rerun")
def rerun_scan(scan_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(run_perm)) -> dict[str, Any]:
    scan = svc.get_for_read(db, user, scan_id)
    result = svc.rerun(db, user, scan)
    if result["created"]:
        audit.record(db, "scan.rerun", f"{user.email} re-ran scan #{scan_id} as #{result['scan']['id']}", actor=user, entity_type="scan", entity_id=result["scan"]["id"], request_id=request.state.request_id)
        db.commit()
    return result


@router.get("/{scan_id}/executions")
def get_executions(scan_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    scan = svc.get_for_read(db, user, scan_id)
    return {"executions": svc.execution_list(db, scan_id)}


@router.get("/{scan_id}/logs")
def get_logs(scan_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    scan = svc.get_for_read(db, user, scan_id)
    return {"logs": svc.log_entries(db, scan_id)}
