"""Human review, assignment, remediation and retest workflow for findings.

Lifecycle (Part A section A8.2): Detected -> Pending review -> Confirmed / Modified / False positive
-> Remediation -> Retest -> Verified / Still open. A finding is marked verified only when a retest
of the same test version passed and a reviewer verified that retest (Part B section B10.6).
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.errors import AppError
from ..core.permissions import has_permission
from ..models import Finding, FindingRetest, RemediationRecord, ReviewRecord, Scan, User
from . import audit
from .findings import EXCLUDED, SEVERITIES, can_manage

# decision -> resulting review status (None keeps the current status)
DECISIONS: dict[str, str | None] = {
    "confirm": "confirmed",
    "modify_severity": "modified",
    "false_positive": "false_positive",
    "dismiss": "dismissed",
    "request_investigation": "needs_investigation",
    "verify_retest": "verified",
    "comment": None,
}
REASON_REQUIRED = {"modify_severity", "false_positive", "dismiss"}
# Remediation states an authorised user may set by hand; "verified" only follows a verified retest.
MANUAL_REMEDIATION = {"open", "in_progress", "fixed", "retest_required", "reopened"}


def _latest_retest(db: Session, finding_id: int) -> FindingRetest | None:
    return db.scalar(select(FindingRetest).where(FindingRetest.finding_id == finding_id).order_by(FindingRetest.id.desc()).limit(1))


def review(db: Session, user: User, f: Finding, *, decision: str, revised_severity: str | None, reason: str | None,
           comments: str | None, request_id: str | None) -> ReviewRecord:
    if not has_permission(user.role, "findings:review"):
        raise AppError(403, "forbidden", "Only security reviewers and administrators can review findings.")
    if decision not in DECISIONS:
        raise AppError(422, "invalid_decision", "Unknown review decision.")
    reason = (reason or "").strip() or None
    comments = (comments or "").strip() or None
    if decision in REASON_REQUIRED and not reason:
        raise AppError(422, "reason_required", "A reason is required to change severity, dismiss or mark a false positive.",
                       [{"field": "reason", "message": "Enter the reason for this decision."}])
    if decision == "comment" and not comments:
        raise AppError(422, "comment_required", "Enter a comment.", [{"field": "comments", "message": "Enter a comment."}])
    if f.review_status == "verified" and decision != "comment":
        raise AppError(409, "already_verified", "This finding is verified after retesting; only comments can be added.")
    if decision == "modify_severity":
        if revised_severity not in SEVERITIES:
            raise AppError(422, "invalid_severity", "Choose the revised severity.", [{"field": "revised_severity", "message": "Choose a severity."}])
        if revised_severity == f.severity:
            raise AppError(422, "severity_unchanged", "The revised severity is the same as the current severity.",
                           [{"field": "revised_severity", "message": "Choose a different severity."}])
    if decision == "verify_retest":
        last = _latest_retest(db, f.id)
        if not last or last.outcome != "PASS" or not last.same_test_version:
            raise AppError(409, "retest_not_passed", "A finding can be verified only after a retest of the same test version passed.")

    previous_status, original_severity = f.review_status, f.severity
    new_status = DECISIONS[decision] or f.review_status
    rec = ReviewRecord(finding_id=f.id, reviewer_id=user.id, decision=decision, original_severity=original_severity,
                       revised_severity=revised_severity if decision == "modify_severity" else None,
                       previous_status=previous_status, new_status=new_status, comments=comments, reason=reason)
    db.add(rec)
    f.review_status = new_status
    if decision == "modify_severity":
        f.severity = revised_severity  # auto_severity keeps the automated value
    if decision == "verify_retest":
        _set_remediation(db, f, user, "verified", f"Verified by reviewer from retest scan #{_latest_retest(db, f.id).scan_id}.")
    if f.assigned_reviewer_id is None and decision != "comment":
        f.assigned_reviewer_id = user.id
    audit.record(db, "finding.reviewed", f"{user.email} recorded '{decision}' on finding {f.id}", actor=user, entity_type="finding", entity_id=f.id,
                 details={"decision": decision, "previous_status": previous_status, "new_status": new_status,
                          "original_severity": original_severity, "revised_severity": rec.revised_severity, "reason": reason},
                 request_id=request_id)
    db.commit()
    db.refresh(rec)
    return rec


def assign(db: Session, user: User, f: Finding, reviewer_id: int | None, request_id: str | None) -> None:
    if not has_permission(user.role, "findings:review"):
        raise AppError(403, "forbidden", "Only reviewers and administrators can assign findings.")
    if reviewer_id is not None:
        target = db.get(User, reviewer_id)
        if not target or target.account_status != "active" or not has_permission(target.role, "findings:review"):
            raise AppError(422, "invalid_reviewer", "Choose an active reviewer.")
        if reviewer_id != user.id and user.role != "administrator":
            raise AppError(403, "forbidden", "Reviewers can assign findings only to themselves.")
    elif f.assigned_reviewer_id not in (None, user.id) and user.role != "administrator":
        raise AppError(403, "forbidden", "Only an administrator can unassign another reviewer.")
    previous = f.assigned_reviewer_id
    f.assigned_reviewer_id = reviewer_id
    audit.record(db, "finding.assigned", f"{user.email} assigned finding {f.id} to {reviewer_id or 'nobody'}", actor=user, entity_type="finding",
                 entity_id=f.id, details={"previous": previous, "assigned_to": reviewer_id}, request_id=request_id)
    db.commit()


def _set_remediation(db: Session, f: Finding, user: User | None, status: str, notes: str | None) -> None:
    f.remediation_status = status
    db.add(RemediationRecord(finding_id=f.id, status=status, notes=notes, created_by=user.id if user else f.scan.initiated_by,
                             assigned_to=None))


def remediate(db: Session, user: User, f: Finding, *, status: str, notes: str | None, request_id: str | None) -> None:
    if not has_permission(user.role, "remediation:write") or not (can_manage(user, f) or has_permission(user.role, "findings:review")):
        raise AppError(403, "forbidden", "You cannot update remediation for this finding.")
    if status not in MANUAL_REMEDIATION:
        msg = "Verified is set only when a reviewer verifies a passed retest." if status == "verified" else "Unknown remediation status."
        raise AppError(422, "invalid_status", msg, [{"field": "status", "message": msg}])
    if f.review_status in EXCLUDED:
        raise AppError(409, "not_a_vulnerability", "Remediation does not apply to a finding ruled a false positive or dismissed.")
    if f.review_status == "verified":
        raise AppError(409, "already_verified", "This finding is already verified after retesting.")
    notes = (notes or "").strip() or None
    if status == f.remediation_status and not notes:
        raise AppError(422, "no_change", "Choose a different status or add a note.")
    previous = f.remediation_status
    _set_remediation(db, f, user, status, notes)
    audit.record(db, "finding.remediation_updated", f"{user.email} set remediation of finding {f.id} to {status}", actor=user, entity_type="finding",
                 entity_id=f.id, details={"previous": previous, "status": status}, request_id=request_id)
    db.commit()


def start_retest(db: Session, user: User, f: Finding, request_id: str | None) -> dict[str, Any]:
    from . import scans as scans_svc

    if not has_permission(user.role, "scans:run") or not can_manage(user, f):
        raise AppError(403, "forbidden", "Only the application owner or an administrator can retest this finding.")
    if f.review_status in EXCLUDED:
        raise AppError(409, "not_a_vulnerability", "A finding ruled a false positive or dismissed is not retested.")
    if f.review_status == "verified":
        raise AppError(409, "already_verified", "This finding is already verified after retesting.")
    running = db.scalar(select(Scan.id).where(Scan.retest_of_finding_id == f.id, Scan.status.in_(("queued", "running", "pending"))))
    if running:
        raise AppError(409, "retest_running", f"A retest of this finding is already running (scan #{running}).", {"scan_id": running})
    result = scans_svc.create_scan(db, user, f.application, scan_name=f"Retest of {f.test_ref} (finding #{f.id})", categories=[],
                                   test_case_ids=[f.test_case_id], idempotency_key=None, scan_kind="retest", retest_of_finding=f.id, allow_adhoc=True)
    audit.record(db, "finding.retest_started", f"{user.email} started a retest of finding {f.id}", actor=user, entity_type="finding",
                 entity_id=f.id, details={"scan_id": result["scan"]["id"]}, request_id=request_id)
    db.commit()
    return result


def record_retest(db: Session, finding_id: int, scan_id: int, exec_id: int, outcome: str, snapshot: dict[str, Any]) -> None:
    """Called by the engine when a retest execution reaches a terminal outcome."""
    f = db.get(Finding, finding_id)
    if not f:
        return
    from ..models import TestExecution

    original_version = db.scalar(select(TestExecution.test_version).where(TestExecution.id == f.execution_id))
    same = original_version == snapshot.get("version")
    scan = db.get(Scan, scan_id)
    db.add(FindingRetest(finding_id=f.id, scan_id=scan_id, execution_id=exec_id, outcome=outcome, reproduced=outcome == "FAIL",
                         same_test_version=same, target_mode=scan.configuration_snapshot.get("mode")))
    if outcome == "PASS" and same:
        f.review_status = "resolved"
        _set_remediation(db, f, None, "fixed", f"Retest scan #{scan_id} passed; awaiting reviewer verification.")
    elif outcome == "PASS":
        _set_remediation(db, f, None, "retest_required", f"Retest scan #{scan_id} passed with a different test version ({original_version} -> {snapshot.get('version')}); retest with the original version to verify.")
    elif outcome == "FAIL":
        if f.review_status == "resolved":
            f.review_status = "confirmed"
        _set_remediation(db, f, None, "reopened", f"Retest scan #{scan_id} reproduced the weakness: still open.")
    else:
        _set_remediation(db, f, None, "retest_required", f"Retest scan #{scan_id} was {outcome}; it neither verifies nor reproduces the finding.")
