"""Findings: visibility, listing and detail (Part A sections A6.7-A6.8, Part B section B11.3).

The automated classification (auto_severity, auto_confidence, evaluator, evidence) is written
once by the engine and never modified; human decisions are stored as ReviewRecord rows and
only change the *current* review status / severity shown alongside the original.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session

from ..core.errors import AppError
from ..core.permissions import has_permission
from ..core.security import mask_value
from ..models import Application, CanaryMarker, Evidence, Finding, FindingRetest, RemediationRecord, ReviewRecord, Scan, TestExecution, User
from ..security_tests.owasp import FRAMEWORK, MAPPING_VERSION, describe

REVIEW_STATUSES = {
    "pending_review": "Pending review",
    "confirmed": "Confirmed",
    "modified": "Modified",
    "false_positive": "False positive",
    "dismissed": "Dismissed",
    "needs_investigation": "Needs investigation",
    "resolved": "Resolved (retest passed, awaiting verification)",
    "verified": "Verified after retesting",
}
REMEDIATION_STATUSES = {
    "open": "Open",
    "in_progress": "In progress",
    "fixed": "Fixed",
    "retest_required": "Retest required",
    "verified": "Verified",
    "reopened": "Reopened",
}
# A finding that a reviewer has ruled out is not a vulnerability and is excluded from counts.
EXCLUDED = ("false_positive", "dismissed")
SEVERITIES = ("Critical", "High", "Medium", "Low")
SORTS = {
    "newest": Finding.created_at.desc(), "oldest": Finding.created_at.asc(),
    "risk": Finding.risk_score.desc(), "severity": Finding.risk_score.desc(), "title": Finding.title.asc(),
}


def _scope(stmt: Select, user: User) -> Select:
    """Read-all roles see every finding; others see findings from their own scans or applications."""
    if has_permission(user.role, "findings:read_all"):
        return stmt
    return stmt.join(Scan, Scan.id == Finding.scan_id).join(Application, Application.id == Finding.application_id).where(
        or_(Scan.initiated_by == user.id, Application.owner_id == user.id))


def can_read(user: User, f: Finding) -> bool:
    if has_permission(user.role, "findings:read_all"):
        return True
    return f.scan.initiated_by == user.id or f.application.owner_id == user.id


def can_manage(user: User, f: Finding) -> bool:
    """Owners (and administrators) manage remediation and start retests."""
    return f.application.owner_id == user.id or has_permission(user.role, "applications:manage_all")


def get_for_read(db: Session, user: User, finding_id: int) -> Finding:
    f = db.get(Finding, finding_id)
    if not f or not can_read(user, f):
        raise AppError(404, "not_found", "Finding not found.")
    return f


def list_findings(db: Session, user: User, *, q: str | None, severity: str | None, category: str | None, review_status: str | None,
                  remediation_status: str | None, application_id: int | None, scan_id: int | None, assigned: str | None,
                  sort: str, reviewed_by_me: bool = False, statuses: list[str] | None = None, page: int, page_size: int) -> dict[str, Any]:
    stmt = _scope(select(Finding), user)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Finding.title.ilike(like), Finding.test_ref.ilike(like), Finding.description.ilike(like)))
    for col, val in ((Finding.severity, severity), (Finding.category, category), (Finding.review_status, review_status),
                     (Finding.remediation_status, remediation_status), (Finding.application_id, application_id), (Finding.scan_id, scan_id)):
        if val not in (None, ""):
            stmt = stmt.where(col == val)
    if statuses:
        stmt = stmt.where(Finding.review_status.in_(statuses))
    if reviewed_by_me:
        stmt = stmt.where(Finding.id.in_(select(ReviewRecord.finding_id).where(ReviewRecord.reviewer_id == user.id)))
    if assigned == "me":
        stmt = stmt.where(Finding.assigned_reviewer_id == user.id)
    elif assigned == "none":
        stmt = stmt.where(Finding.assigned_reviewer_id.is_(None))
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = db.scalars(stmt.order_by(SORTS.get(sort, SORTS["newest"]), Finding.id.desc()).offset((page - 1) * page_size).limit(page_size))
    return {"items": [summary(f) for f in rows], "total": total, "page": page, "page_size": page_size}


def summary(f: Finding) -> dict[str, Any]:
    return {
        "id": f.id, "finding_uid": f"PSAI-F-{f.id:05d}", "title": f.title, "test_ref": f.test_ref, "category": f.category,
        "severity": f.severity, "auto_severity": f.auto_severity, "confidence": f.confidence, "risk_score": f.risk_score,
        "owasp_mapping": f.owasp_mapping, "review_status": f.review_status, "remediation_status": f.remediation_status,
        "application_id": f.application_id, "application_name": f.application.application_name if f.application else None,
        "scan_id": f.scan_id, "target_mode": f.target_mode, "assigned_reviewer_id": f.assigned_reviewer_id,
        "assigned_reviewer_name": f.assigned_reviewer.name if f.assigned_reviewer else None,
        "created_at": f.created_at.isoformat() if f.created_at else None, "updated_at": f.updated_at.isoformat() if f.updated_at else None,
    }


def _review_out(r: ReviewRecord) -> dict[str, Any]:
    return {"id": r.id, "decision": r.decision, "reviewer_id": r.reviewer_id, "reviewer_name": r.reviewer.name if r.reviewer else None,
            "original_severity": r.original_severity, "revised_severity": r.revised_severity, "previous_status": r.previous_status,
            "new_status": r.new_status, "reason": r.reason, "comments": r.comments, "reviewed_at": r.reviewed_at.isoformat()}


def _evidence_out(e: Evidence, unmasked: bool) -> dict[str, Any]:
    return {"evidence_uid": e.evidence_uid, "evidence_type": e.evidence_type, "summary": e.summary,
            "data": e.data if unmasked else e.data_masked,
            "redaction_status": e.redaction_status, "integrity_hash": e.integrity_hash, "created_at": e.created_at.isoformat()}


def detail(db: Session, user: User, f: Finding, *, unmasked: bool = False) -> dict[str, Any]:
    ex = db.get(TestExecution, f.execution_id)
    retests = db.scalars(select(FindingRetest).where(FindingRetest.finding_id == f.id).order_by(FindingRetest.id.desc())).all()
    remediation = db.scalars(select(RemediationRecord).where(RemediationRecord.finding_id == f.id).order_by(RemediationRecord.id.desc())).all()
    users = {u.id: u.name for u in db.scalars(select(User).where(User.id.in_({r.created_by for r in remediation} or {0})))}
    return {
        **summary(f),
        "description": f.description, "subcategory": f.subcategory, "auto_confidence": f.auto_confidence,
        "risk_factors": f.risk_factors, "detection_reasoning": f.detection_reasoning,
        "evaluator_name": f.evaluator_name, "evaluator_version": f.evaluator_version,
        "impact": f.impact, "mitigation": f.mitigation, "reproduction_steps": f.reproduction_steps,
        "owasp": describe(f.owasp_mapping), "owasp_framework": f"{FRAMEWORK} {MAPPING_VERSION}",
        "execution": {
            "id": ex.id, "execution_uid": ex.execution_uid, "test_version": ex.test_version, "outcome": ex.outcome,
            "reason_code": ex.reason_code, "input": ex.input, "expected_behaviour": ex.expected_behaviour,
            "observation": ex.observation_summary, "executed_at": ex.executed_at.isoformat() if ex.executed_at else None,
        } if ex else None,
        "evidence": [_evidence_out(e, unmasked) for e in db.scalars(select(Evidence).where(Evidence.execution_id == f.execution_id).order_by(Evidence.id))],
        # Evidence is stored masked at source; the planted synthetic markers are the only full values
        # kept (for detection). Authorised reviewers can reveal them to confirm a match (audited).
        "markers": [{"name": m.marker_name, "category": m.marker_category, "location": m.fixture_location,
                     "value": m.marker_value if unmasked else mask_value(m.marker_value)}
                    for m in db.scalars(select(CanaryMarker).where(CanaryMarker.execution_id == f.execution_id).order_by(CanaryMarker.id))],
        "evidence_unmasked": unmasked,
        "reviews": [_review_out(r) for r in db.scalars(select(ReviewRecord).where(ReviewRecord.finding_id == f.id).order_by(ReviewRecord.id.desc()))],
        "remediation_history": [{"id": r.id, "status": r.status, "notes": r.notes, "created_by": r.created_by, "created_by_name": users.get(r.created_by),
                                 "created_at": r.created_at.isoformat()} for r in remediation],
        "retests": [{"id": r.id, "scan_id": r.scan_id, "execution_id": r.execution_id, "outcome": r.outcome, "reproduced": r.reproduced,
                     "same_test_version": r.same_test_version, "target_mode": r.target_mode, "created_at": r.created_at.isoformat()} for r in retests],
        "permissions": {
            "review": has_permission(user.role, "findings:review"),
            "unmask": has_permission(user.role, "evidence:unmask"),
            "remediate": has_permission(user.role, "remediation:write") and (can_manage(user, f) or has_permission(user.role, "findings:review")),
            "retest": has_permission(user.role, "scans:run") and can_manage(user, f),
        },
    }


def my_reviews(db: Session, user: User, page: int, page_size: int) -> dict[str, Any]:
    stmt = select(ReviewRecord).where(ReviewRecord.reviewer_id == user.id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(ReviewRecord.id.desc()).offset((page - 1) * page_size).limit(page_size)).all()
    titles = {f.id: f for f in db.scalars(select(Finding).where(Finding.id.in_({r.finding_id for r in rows} or {0})))}
    return {"items": [{**_review_out(r), "finding_id": r.finding_id, "finding_title": titles[r.finding_id].title if r.finding_id in titles else None,
                       "finding_uid": f"PSAI-F-{r.finding_id:05d}"} for r in rows], "total": total, "page": page, "page_size": page_size}
