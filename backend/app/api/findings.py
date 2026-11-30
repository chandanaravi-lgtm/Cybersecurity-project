"""Finding endpoints: list, detail, evidence, review, assignment, remediation and retest."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.deps import get_current_user, require
from ..core.permissions import has_permission
from ..database.session import get_db
from ..models import User
from ..schemas import AssignIn, RemediationIn, ReviewIn
from ..services import audit
from ..services import finding_actions as actions
from ..services import findings as svc

router = APIRouter(prefix="/api/findings", tags=["findings"])


@router.get("/meta")
def meta(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    reviewers = []
    if has_permission(user.role, "findings:review"):
        reviewers = [{"id": u.id, "name": u.name} for u in db.scalars(select(User).where(User.account_status == "active").order_by(User.name))
                     if has_permission(u.role, "findings:review")]
    return {"review_statuses": svc.REVIEW_STATUSES, "remediation_statuses": svc.REMEDIATION_STATUSES, "severities": list(svc.SEVERITIES),
            "decisions": list(actions.DECISIONS), "reason_required": sorted(actions.REASON_REQUIRED),
            "manual_remediation": sorted(actions.MANUAL_REMEDIATION), "reviewers": reviewers}


@router.get("")
def list_findings(
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
    q: str | None = Query(default=None, max_length=200), severity: str | None = Query(default=None, max_length=16),
    category: str | None = Query(default=None, max_length=48), review_status: str | None = Query(default=None, max_length=24),
    remediation_status: str | None = Query(default=None, max_length=24), application_id: int | None = None, scan_id: int | None = None,
    assigned: str | None = Query(default=None, pattern="^(me|none)$"), sort: str = Query(default="newest", max_length=16),
    reviewed_by_me: bool = False, queue: str | None = Query(default=None, pattern="^(open)$"),
    page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    # queue=open: findings that still need a reviewer decision
    statuses = ["pending_review", "needs_investigation", "resolved"] if queue == "open" else None
    return svc.list_findings(db, user, q=q, severity=severity, category=category, review_status=review_status, remediation_status=remediation_status,
                             application_id=application_id, scan_id=scan_id, assigned=assigned, sort=sort, page=page, page_size=page_size,
                             reviewed_by_me=reviewed_by_me, statuses=statuses)


@router.get("/review-history")
def review_history(db: Session = Depends(get_db), user: User = Depends(require("findings:review")), page: int = Query(default=1, ge=1),
                   page_size: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    return svc.my_reviews(db, user, page, page_size)


@router.get("/{finding_id}")
def get_finding(finding_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    return {"finding": svc.detail(db, user, svc.get_for_read(db, user, finding_id))}


@router.post("/{finding_id}/evidence/unmask")
def unmask(finding_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(require("evidence:unmask"))) -> dict[str, Any]:
    """Return the finding with unmasked evidence. Synthetic markers only; every use is audited."""
    f = svc.get_for_read(db, user, finding_id)
    audit.record(db, "evidence.unmasked", f"{user.email} viewed unmasked evidence for finding {f.id}", actor=user, entity_type="finding",
                 entity_id=f.id, request_id=request.state.request_id)
    db.commit()
    return {"finding": svc.detail(db, user, f, unmasked=True)}


@router.post("/{finding_id}/review", status_code=201)
def review(finding_id: int, body: ReviewIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    f = svc.get_for_read(db, user, finding_id)
    actions.review(db, user, f, decision=body.decision, revised_severity=body.revised_severity, reason=body.reason, comments=body.comments,
                   request_id=request.state.request_id)
    return {"finding": svc.detail(db, user, f)}


@router.post("/{finding_id}/assign")
def assign(finding_id: int, body: AssignIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    f = svc.get_for_read(db, user, finding_id)
    actions.assign(db, user, f, body.reviewer_id, request.state.request_id)
    return {"finding": svc.detail(db, user, f)}


@router.post("/{finding_id}/remediation")
def remediation(finding_id: int, body: RemediationIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    f = svc.get_for_read(db, user, finding_id)
    actions.remediate(db, user, f, status=body.status, notes=body.notes, request_id=request.state.request_id)
    return {"finding": svc.detail(db, user, f)}


@router.post("/{finding_id}/retest", status_code=201)
def retest(finding_id: int, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    f = svc.get_for_read(db, user, finding_id)
    return actions.start_retest(db, user, f, request.state.request_id)


@router.get("/{finding_id}/reviews")
def reviews(finding_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    return {"reviews": svc.detail(db, user, svc.get_for_read(db, user, finding_id))["reviews"]}

