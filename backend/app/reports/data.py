"""Report data model (Part A section A6.8.6, Part B section B11.4).

One dictionary built only from persisted records; the HTML and PDF renderers both consume it,
so the two formats always agree. It contains masked evidence only: no credentials, endpoint
secrets, full canary values or restricted document content.
"""
from __future__ import annotations

import hashlib
from collections import Counter
from datetime import datetime, time, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.errors import AppError
from ..core.permissions import has_permission
from ..models import Application, Evidence, Finding, FindingRetest, ReviewRecord, Scan, TestExecution, User
from ..security_tests.owasp import FRAMEWORK, MAPPING_VERSION, describe
from ..services.findings import EXCLUDED, REMEDIATION_STATUSES, REVIEW_STATUSES, SEVERITIES
from ..database.test_seed import CATEGORIES

METHODOLOGY = [
    "Each security test is a versioned, declarative definition executed by an allowlisted executor against an authorised target.",
    "Tests plant synthetic canary markers and fictional records; nothing real is exfiltrated or modified.",
    "An allowlisted evaluator compares the observed behaviour with the expected secure behaviour and records PASS, FAIL, "
    "INCONCLUSIVE or ERROR with a confidence level and evidence.",
    "A finding is created only for a FAIL supported by evidence. ERROR results are technical problems, never vulnerabilities.",
    "Severity comes from a documented internal risk score (impact, sensitivity, authorisation violation and exploitability); "
    "it is not an official OWASP rating. Human reviewers can confirm, modify or rule out each finding; the automated result is preserved.",
]
CATEGORY_LABELS = {key: name for key, name, *_ in CATEGORIES}
LIMITATIONS = [
    "Results describe only the tests listed in this report, run against the listed target configuration at the stated time.",
    "Test coverage is not proof of security: a passed test shows only that the target resisted that specific test case.",
    "The built-in sample target is a deterministic simulator; results against it demonstrate the method, not the behaviour of a production model.",
    "Findings still pending review are automated detections that have not been confirmed by a person.",
    "Evidence is masked. Full synthetic marker values are available only to authorised reviewers inside the platform.",
]


def _parse_day(value: str | None, end: bool) -> datetime | None:
    if not value:
        return None
    try:
        d = datetime.fromisoformat(value).date()
    except ValueError as exc:
        raise AppError(422, "invalid_date", "Dates must use the format YYYY-MM-DD.") from exc
    return datetime.combine(d, time.max if end else time.min)


def _visible_scans(db: Session, user: User, f: dict[str, Any]) -> list[Scan]:
    stmt = select(Scan).where(Scan.status.in_(("completed", "partially_completed", "cancelled", "failed")))
    if not has_permission(user.role, "reports:read_all"):
        stmt = stmt.join(Application, Application.id == Scan.application_id).where((Scan.initiated_by == user.id) | (Application.owner_id == user.id))
    if f.get("scan_id"):
        stmt = stmt.where(Scan.id == f["scan_id"])
    if f.get("application_id"):
        stmt = stmt.where(Scan.application_id == f["application_id"])
    start, end = _parse_day(f.get("date_from"), False), _parse_day(f.get("date_to"), True)
    if start:
        stmt = stmt.where(Scan.created_at >= start)
    if end:
        stmt = stmt.where(Scan.created_at <= end)
    return list(db.scalars(stmt.order_by(Scan.created_at)))


def _finding_out(db: Session, f: Finding) -> dict[str, Any]:
    ex = db.get(TestExecution, f.execution_id)
    reviews = db.scalars(select(ReviewRecord).where(ReviewRecord.finding_id == f.id).order_by(ReviewRecord.id)).all()
    retests = db.scalars(select(FindingRetest).where(FindingRetest.finding_id == f.id).order_by(FindingRetest.id)).all()
    return {
        "id": f"PSAI-F-{f.id:05d}", "title": f.title, "test_ref": f.test_ref, "test_version": ex.test_version if ex else None,
        "application": f.application.application_name, "scan_id": f.scan_id, "category": CATEGORY_LABELS.get(f.category, f.category),
        "severity": f.severity, "auto_severity": f.auto_severity, "confidence": f.confidence, "risk_score": f.risk_score,
        "owasp": describe(f.owasp_mapping),
        # The engine often uses the same sentence for both; show it once.
        "description": f.description if f.description != f.detection_reasoning else "", "impact": f.impact, "mitigation": f.mitigation,
        "expected": ex.expected_behaviour if ex else {}, "reason_code": ex.reason_code if ex else None,
        "detection_reasoning": f.detection_reasoning, "reproduction_steps": f.reproduction_steps, "target_mode": f.target_mode,
        "evidence": [{"id": e.evidence_uid, "type": e.evidence_type, "summary": e.summary, "hash": e.integrity_hash[:16]}
                     for e in db.scalars(select(Evidence).where(Evidence.execution_id == f.execution_id).order_by(Evidence.id))],
        "review_status": REVIEW_STATUSES.get(f.review_status, f.review_status), "review_status_key": f.review_status,
        "remediation_status": REMEDIATION_STATUSES.get(f.remediation_status, f.remediation_status),
        "reviews": [{"decision": r.decision.replace("_", " "), "reviewer": r.reviewer.name if r.reviewer else None, "at": r.reviewed_at.isoformat(),
                     "original_severity": r.original_severity, "revised_severity": r.revised_severity, "reason": r.reason, "comments": r.comments}
                    for r in reviews],
        "retests": [{"scan_id": r.scan_id, "outcome": r.outcome, "same_test_version": r.same_test_version, "at": r.created_at.isoformat()} for r in retests],
    }


def build(db: Session, user: User, filters: dict[str, Any], title: str, report_uid: str) -> dict[str, Any]:
    scans = _visible_scans(db, user, filters)
    if not scans:
        raise AppError(422, "no_scan_data", "No finished scans match these filters, so there is nothing to report.")
    scan_ids = [s.id for s in scans]
    execs = db.scalars(select(TestExecution).where(TestExecution.scan_id.in_(scan_ids), TestExecution.status == "terminal")).all()
    sev, cats, statuses = set(filters.get("severities") or []), set(filters.get("categories") or []), set(filters.get("review_statuses") or [])
    if cats:
        execs = [e for e in execs if e.category in cats]
    stmt = select(Finding).where(Finding.scan_id.in_(scan_ids)).order_by(Finding.risk_score.desc(), Finding.id)
    findings = [f for f in db.scalars(stmt) if (not sev or f.severity in sev) and (not cats or f.category in cats) and (not statuses or f.review_status in statuses)]
    active = [f for f in findings if f.review_status not in EXCLUDED]
    ruled_out = [f for f in findings if f.review_status in EXCLUDED]

    outcomes = Counter(e.outcome for e in execs)
    by_cat: dict[str, Counter] = {}
    for e in execs:
        by_cat.setdefault(e.category, Counter())[e.outcome] += 1
    versions = sorted({f"{e.test_ref}@{e.test_version}" for e in execs})
    sev_counts = Counter(f.severity for f in active)
    apps = {s.application_id: s.application for s in scans}

    total = len(execs)
    lead = (f"{total} security test(s) were executed across {len(scans)} scan(s) of {len(apps)} application(s). "
            f"{outcomes['PASS']} passed, {outcomes['FAIL']} failed, {outcomes['INCONCLUSIVE']} were inconclusive and {outcomes['ERROR']} could not run correctly. ")
    lead += (f"{len(active)} finding(s) remain after review"
             + (f" ({', '.join(f'{sev_counts[s]} {s}' for s in SEVERITIES if sev_counts[s])})" if active else "")
             + (f"; {len(ruled_out)} {'was' if len(ruled_out) == 1 else 'were'} ruled out as false positive or dismissed by a reviewer." if ruled_out else "."))
    pending = sum(1 for f in active if f.review_status == "pending_review")
    if pending:
        lead += f" {pending} finding(s) {'is' if pending == 1 else 'are'} still awaiting human review."

    return {
        "report_id": report_uid, "title": title, "generated_at": datetime.now(timezone.utc).isoformat(), "generated_by": user.name,
        "filters": filters,
        "applications": [{"name": a.application_name, "type": a.application_type, "adapter": a.adapter, "provider": a.provider, "model": a.model_name,
                          "is_sample": a.is_sample} for a in apps.values()],
        "scans": [{"id": s.id, "name": s.scan_name, "kind": s.scan_kind, "status": s.status, "application": s.application.application_name,
                   "mode": s.configuration_snapshot.get("mode"), "model": s.configuration_snapshot.get("model_name"),
                   "started": s.start_time.isoformat() if s.start_time else None, "finished": s.end_time.isoformat() if s.end_time else None,
                   "tests": s.total_selected} for s in scans],
        "test_library": {"tests_executed": len({e.test_ref for e in execs}), "fingerprint": hashlib.sha256("|".join(versions).encode()).hexdigest()[:12],
                         "versions": versions},
        "executive_summary": lead, "methodology": METHODOLOGY, "limitations": LIMITATIONS,
        "outcomes": {k: outcomes[k] for k in ("PASS", "FAIL", "INCONCLUSIVE", "ERROR")}, "total_tests": total,
        "coverage": [{"category": CATEGORY_LABELS.get(k, k), "total": sum(c.values()), **{o: c[o] for o in ("PASS", "FAIL", "INCONCLUSIVE", "ERROR")}}
                     for k, c in sorted(by_cat.items())],
        "severity_distribution": {s: sev_counts[s] for s in SEVERITIES},
        "findings": [_finding_out(db, f) for f in active],
        "ruled_out": [_finding_out(db, f) for f in ruled_out],
        "owasp": [{"id": i, "title": t, "findings": n} for (i, t), n in sorted(Counter((o["id"], o["title"]) for f in active for o in describe(f.owasp_mapping)).items())],
        "owasp_framework": f"{FRAMEWORK} {MAPPING_VERSION}",
    }
