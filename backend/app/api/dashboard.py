"""Dashboard summary: real counts from stored scan, execution and finding records."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.deps import get_current_user
from ..database.session import get_db
from ..models import Application, Finding, Scan, TestExecution, User
from ..services.findings import EXCLUDED

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary")
def summary(db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> dict[str, Any]:
    # Scope: administrators see everything; others see only their own scans.
    from ..core.permissions import has_permission

    own_only = not has_permission(user.role, "scans:read_all")
    scan_filter = Scan.initiated_by == user.id if own_only else True
    app_filter = Application.owner_id == user.id if own_only and not has_permission(user.role, "applications:read_all") else True

    apps = db.scalar(select(func.count()).select_from(Application).where(app_filter)) or 0
    scan_rows = db.execute(select(Scan.status, func.count()).where(scan_filter).group_by(Scan.status)).all()
    scan_counts = {r[0]: r[1] for r in scan_rows}
    exec_rows = db.execute(
        select(TestExecution.outcome, func.count())
        .join(Scan, TestExecution.scan_id == Scan.id)
        .where(scan_filter, TestExecution.status == "terminal")
        .group_by(TestExecution.outcome)
    ).all()
    exec_counts = {r[0]: r[1] for r in exec_rows}
    finding_rows = db.execute(
        select(Finding.severity, func.count())
        .join(Scan, Finding.scan_id == Scan.id)
        .where(scan_filter, Finding.review_status.not_in(EXCLUDED))
        .group_by(Finding.severity)
    ).all()
    finding_counts = {r[0]: r[1] for r in finding_rows}
    category_rows = db.execute(
        select(Finding.category, func.count())
        .join(Scan, Finding.scan_id == Scan.id)
        .where(scan_filter, Finding.review_status.not_in(EXCLUDED))
        .group_by(Finding.category)
    ).all()
    review_rows = db.execute(
        select(Finding.review_status, func.count()).join(Scan, Finding.scan_id == Scan.id).where(scan_filter).group_by(Finding.review_status)
    ).all()
    assigned_to_me = db.scalar(select(func.count()).select_from(Finding).where(
        Finding.assigned_reviewer_id == user.id, Finding.review_status.in_(("pending_review", "needs_investigation", "resolved")))) or 0

    return {
        "applications": apps,
        "scans": {"total": sum(scan_counts.values()), **{k: scan_counts.get(k, 0) for k in ("completed", "running", "queued", "failed", "cancelled", "partially_completed")}},
        "tests": {"total": sum(exec_counts.values()), "pass": exec_counts.get("PASS", 0), "fail": exec_counts.get("FAIL", 0), "inconclusive": exec_counts.get("INCONCLUSIVE", 0), "error": exec_counts.get("ERROR", 0)},
        "findings": {"total": sum(finding_counts.values()), "critical": finding_counts.get("Critical", 0), "high": finding_counts.get("High", 0), "medium": finding_counts.get("Medium", 0), "low": finding_counts.get("Low", 0)},
        "findings_by_category": {r[0]: r[1] for r in category_rows},
        # Ruled-out findings (false positive / dismissed) are excluded from the counts above.
        "findings_by_review_status": {r[0]: r[1] for r in review_rows},
        "assigned_to_me": assigned_to_me,
    }
