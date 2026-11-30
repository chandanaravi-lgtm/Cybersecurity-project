"""Report endpoints: generate, list, detail (preview data) and download."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.deps import require, require_any
from ..core.errors import AppError
from ..database.session import get_db
from ..models import User
from ..schemas import ReportIn
from ..services import audit
from ..services import reports as svc

router = APIRouter(prefix="/api/reports", tags=["reports"])
read_perm = require_any("reports:generate", "reports:read_all")


@router.post("/generate", status_code=201)
def generate(body: ReportIn, request: Request, db: Session = Depends(get_db), user: User = Depends(require("reports:generate"))) -> dict[str, Any]:
    return {"report": svc.out(svc.generate(db, user, body.model_dump(), request.state.request_id))}


@router.get("")
def list_reports(db: Session = Depends(get_db), user: User = Depends(read_perm), page: int = Query(default=1, ge=1),
                 page_size: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    return svc.list_reports(db, user, page, page_size)


@router.get("/{report_id}")
def get_report(report_id: int, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> dict[str, Any]:
    return {"report": svc.out(svc.get_for_read(db, user, report_id), full=True)}


@router.get("/{report_id}/download")
def download(report_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(read_perm)) -> FileResponse:
    r = svc.get_for_read(db, user, report_id)
    if r.status != "completed" or not r.file_path:
        raise AppError(409, "report_unavailable", "This report has no downloadable file.")
    folder = get_settings().reports_dir.resolve()
    path = (folder / r.file_path).resolve()
    if path.parent != folder or not path.is_file():
        raise AppError(404, "not_found", "The report file is no longer available.")
    audit.record(db, "report.downloaded", f"{user.email} downloaded report {r.report_uid}", actor=user, entity_type="report", entity_id=r.id,
                 request_id=request.state.request_id)
    db.commit()
    media = "application/pdf" if r.format == "pdf" else "text/html; charset=utf-8"
    headers = {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "X-Content-Type-Options": "nosniff"}
    return FileResponse(path, media_type=media, filename=f"{r.report_uid}.{r.format}", headers=headers, content_disposition_type="attachment")
