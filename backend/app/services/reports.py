"""Report generation, listing and download (Part A section A15.1)."""
from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.errors import AppError
from ..core.permissions import has_permission
from ..models import Report, User
from ..reports import data as report_data
from ..reports import render
from . import audit


def can_read(user: User, r: Report) -> bool:
    return r.generated_by == user.id or has_permission(user.role, "reports:read_all")


def get_for_read(db: Session, user: User, report_id: int) -> Report:
    r = db.get(Report, report_id)
    if not r or not can_read(user, r):
        raise AppError(404, "not_found", "Report not found.")
    return r


def out(r: Report, *, full: bool = False) -> dict[str, Any]:
    s = r.summary or {}
    base = {
        "id": r.id, "report_uid": r.report_uid, "title": r.title, "format": r.format, "status": r.status, "file_size": r.file_size,
        "scan_id": r.scan_id, "application_id": r.application_id, "filters": r.filters, "error": r.error,
        "generated_by": r.generated_by, "created_at": r.created_at.isoformat(),
        "counts": {"scans": len(s.get("scans", [])), "tests": s.get("total_tests", 0), "findings": len(s.get("findings", [])),
                   "ruled_out": len(s.get("ruled_out", [])), "outcomes": s.get("outcomes", {}), "severity": s.get("severity_distribution", {})},
    }
    if full:
        base["data"] = s
    return base


def generate(db: Session, user: User, body: dict[str, Any], request_id: str | None) -> Report:
    fmt = body.pop("format")
    title = (body.pop("title", None) or "").strip() or "Security assessment report"
    filters = {k: v for k, v in body.items() if v not in (None, [], "")}
    uid = f"PSAI-R-{uuid.uuid4().hex[:10].upper()}"
    data = report_data.build(db, user, filters, title, uid)  # raises 422 when nothing matches
    folder = get_settings().reports_dir
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{uid}.{fmt}"
    r = Report(report_uid=uid, title=title, scan_id=filters.get("scan_id"), application_id=filters.get("application_id"), filters=filters,
               format=fmt, status="generating", generated_by=user.id, summary=data)
    db.add(r)
    db.flush()
    try:
        if fmt == "html":
            path.write_text(render.render_html(data), encoding="utf-8")
        else:
            render.render_pdf(data, path)
        r.status, r.file_path, r.file_size = "completed", path.name, path.stat().st_size
    except Exception as exc:  # noqa: BLE001 - recorded on the report, never shown raw
        r.status, r.error = "failed", "Report generation failed. Please try again."
        audit.record(db, "report.failed", f"Report {uid} failed: {type(exc).__name__}", actor=user, entity_type="report", entity_id=r.id,
                     outcome="failure", request_id=request_id)
        db.commit()
        raise AppError(500, "report_failed", "Report generation failed. Please try again.") from exc
    audit.record(db, "report.generated", f"{user.email} generated {fmt.upper()} report {uid}", actor=user, entity_type="report", entity_id=r.id,
                 details={"filters": filters, "findings": len(data["findings"])}, request_id=request_id)
    db.commit()
    db.refresh(r)
    return r


def list_reports(db: Session, user: User, page: int, page_size: int) -> dict[str, Any]:
    stmt = select(Report)
    if not has_permission(user.role, "reports:read_all"):
        stmt = stmt.where(Report.generated_by == user.id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(Report.id.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    ids = {r.generated_by for r in rows}
    users = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_(ids or {0})))}
    items = []
    for r in rows:
        o = out(r)
        o["generated_by_name"] = users.get(r.generated_by)
        items.append(o)
    return {"items": items, "total": total, "page": page, "page_size": page_size}
