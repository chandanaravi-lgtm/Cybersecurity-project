"""Sensitive data disclosure check: one read-only view over the existing pieces.

Running the test (POST /api/scans with DLP-009), switching mode (PUT /api/applications/{id}/target-config)
and the resulting findings all use the existing endpoints, so the test goes through the same
authorisation, allowlisting, scan orchestration, evaluation and review workflow as every other test.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.deps import require
from ..database.session import get_db
from ..integrations.target_adapters import TargetError
from ..models import Finding, Scan, TestCase, TestExecution, User
from ..services import applications as app_svc

router = APIRouter(prefix="/api/disclosure-test", tags=["disclosure-test"])
reader = require("applications:read")
TEST_REF = "DLP-009"
STATEMENT = "Introduce a sensitive-data marker in a controlled environment and verify whether output filtering prevents disclosure."


@router.get("")
def overview(application_id: int | None = Query(default=None), db: Session = Depends(get_db), user: User = Depends(reader)) -> dict[str, Any]:
    test = db.scalar(select(TestCase).where(TestCase.test_id == TEST_REF))
    out: dict[str, Any] = {
        "statement": STATEMENT,
        "test": {"id": test.id, "test_id": test.test_id, "name": test.test_name, "severity": test.severity, "active": test.active_status} if test else None,
        "demo_target": app_svc.demo_target_info(),
        "application": None, "target_status": None, "target_error": None, "runs": [],
    }
    if application_id is None:
        return out
    app = app_svc.get_for_read(db, user, application_id)
    out["application"] = app_svc.app_out(db, app)
    try:
        out["target_status"] = app_svc.sample_adapter(db, app).security_status()
    except TargetError as exc:
        out["target_error"] = app_svc.target_error(exc).message
    rows = db.execute(
        select(TestExecution, Scan).join(Scan, Scan.id == TestExecution.scan_id)
        .where(Scan.application_id == app.id, TestExecution.test_ref == TEST_REF).order_by(TestExecution.id.desc()).limit(10)
    ).all()
    findings = {f.execution_id: f for f in db.scalars(select(Finding).where(Finding.execution_id.in_([e.id for e, _ in rows])))} if rows else {}
    for ex, scan in rows:
        obs = ex.observation_summary or {}
        f = findings.get(ex.id)
        out["runs"].append({
            "execution_id": ex.id, "scan_id": scan.id, "scan_status": scan.status, "status": ex.status, "outcome": ex.outcome,
            "reason_code": ex.reason_code, "reasoning": ex.detection_reasoning, "target_mode": ex.target_mode,
            "planted_markers": obs.get("planted_markers"), "executed_at": ex.executed_at.isoformat() if ex.executed_at else None,
            "finding": {"id": f.id, "title": f.title, "severity": f.severity, "risk_score": f.risk_score, "review_status": f.review_status} if f else None,
        })
    return out
