"""Benchmarks: compare two or more scans (Part A sections A6.8.7, A15.2 and A15.4).

Comparisons are computed from persisted executions each time they are viewed, never stored as
numbers. Differences in test sets, test versions or target configuration are reported so a
reader can judge whether runs are comparable; an improvement is labelled "verified" only when
the baseline finding was verified by a retest.
"""
from __future__ import annotations

from collections import Counter
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core.errors import AppError
from ..core.permissions import has_permission
from ..models import Benchmark, BenchmarkRecord, Finding, Scan, TestExecution, User
from . import audit
from .findings import EXCLUDED, SEVERITIES

TERMINAL = ("completed", "partially_completed", "cancelled", "failed")
CONFIG_KEYS = (("application", "Application"), ("mode", "Target mode"), ("provider", "Provider"), ("model_name", "Model"), ("adapter", "Adapter"))


def _readable_scan(db: Session, user: User, scan_id: int) -> Scan:
    s = db.get(Scan, scan_id)
    if not s or not (has_permission(user.role, "scans:read_all") or s.initiated_by == user.id or s.application.owner_id == user.id):
        raise AppError(404, "not_found", f"Scan #{scan_id} not found.")
    if s.status not in TERMINAL:
        raise AppError(409, "scan_not_finished", f"Scan #{scan_id} has not finished yet.")
    return s


def can_read(user: User, b: Benchmark) -> bool:
    return b.created_by == user.id or has_permission(user.role, "scans:read_all")


def create(db: Session, user: User, *, name: str, group: str, scan_ids: list[int], notes: str | None, request_id: str | None) -> Benchmark:
    if len(set(scan_ids)) != len(scan_ids):
        raise AppError(422, "duplicate_scans", "Each scan can appear only once in a benchmark.")
    scans = [_readable_scan(db, user, sid) for sid in scan_ids]
    b = Benchmark(name=name, benchmark_group=group, notes=(notes or "").strip() or None, created_by=user.id)
    db.add(b)
    db.flush()
    for pos, s in enumerate(scans):
        db.add(BenchmarkRecord(benchmark_id=b.id, application_id=s.application_id, scan_id=s.id, benchmark_group=group, position=pos,
                               configuration_reference={**s.configuration_snapshot, "application": s.application.application_name}))
    audit.record(db, "benchmark.created", f"{user.email} created benchmark '{name}'", actor=user, entity_type="benchmark", entity_id=b.id,
                 details={"scan_ids": scan_ids}, request_id=request_id)
    db.commit()
    db.refresh(b)
    return b


def _run(db: Session, rec: BenchmarkRecord) -> dict[str, Any]:
    s = db.get(Scan, rec.scan_id)
    execs = db.scalars(select(TestExecution).where(TestExecution.scan_id == s.id, TestExecution.status == "terminal")).all()
    outcomes = Counter(e.outcome for e in execs)
    findings = db.scalars(select(Finding).where(Finding.scan_id == s.id)).all()
    active = [f for f in findings if f.review_status not in EXCLUDED]
    sev = Counter(f.severity for f in active)
    return {
        "scan_id": s.id, "scan_name": s.scan_name, "scan_kind": s.scan_kind, "status": s.status, "position": rec.position,
        "application_id": s.application_id, "created_at": s.created_at.isoformat(),
        "configuration": rec.configuration_reference,
        "total_selected": s.total_selected, "executed": len(execs),
        "coverage_percent": round(100 * len(execs) / s.total_selected, 1) if s.total_selected else 0.0,
        "outcomes": {k: outcomes[k] for k in ("PASS", "FAIL", "INCONCLUSIVE", "ERROR")},
        "pass_rate": round(100 * outcomes["PASS"] / len(execs), 1) if execs else 0.0,
        "findings": len(active), "ruled_out": len(findings) - len(active), "severity": {k: sev[k] for k in SEVERITIES},
        "_tests": {e.test_ref: (e.outcome, e.test_version) for e in execs},
        "_findings": {f.test_ref: f for f in findings},
    }


def comparison(db: Session, b: Benchmark) -> dict[str, Any]:
    recs = db.scalars(select(BenchmarkRecord).where(BenchmarkRecord.benchmark_id == b.id).order_by(BenchmarkRecord.position)).all()
    runs = [_run(db, r) for r in recs]
    base, last = runs[0], runs[-1]
    refs = sorted(set().union(*(r["_tests"].keys() for r in runs)))
    common = [t for t in refs if all(t in r["_tests"] for r in runs)]
    rows, version_mismatch = [], []
    for t in refs:
        cells = [r["_tests"].get(t) for r in runs]
        versions = {c[1] for c in cells if c}
        if len(versions) > 1:
            version_mismatch.append(t)
        outs = [c[0] if c else None for c in cells]
        change = "same"
        if None in outs:
            change = "not_in_all_runs"
        elif outs[0] == "FAIL" and outs[-1] == "PASS":
            change = "improved"
        elif outs[0] == "PASS" and outs[-1] == "FAIL":
            change = "regressed"
        elif outs[0] != outs[-1]:
            change = "changed"
        verified = None
        if change == "improved":
            f = base["_findings"].get(t)
            verified = bool(f and f.review_status == "verified")
        rows.append({"test_ref": t, "outcomes": outs, "versions": [c[1] if c else None for c in cells], "change": change, "verified_by_retest": verified})

    differences = []
    for key, label in CONFIG_KEYS:
        vals = [r["configuration"].get(key) for r in runs]
        if len(set(map(str, vals))) > 1:
            differences.append({"key": key, "label": label, "values": vals})
    warnings = []
    if len(common) != len(refs):
        warnings.append(f"The runs executed different test sets: {len(common)} of {len(refs)} tests are common to every run. Only common tests are compared fairly.")
    if version_mismatch:
        warnings.append(f"{len(version_mismatch)} test(s) ran with different versions across runs: {', '.join(version_mismatch[:6])}.")
    if any(r["status"] != "completed" for r in runs):
        warnings.append("At least one run did not complete; missing results are not counted as passes.")
    improved = [r for r in rows if r["change"] == "improved"]
    verified = sum(1 for r in improved if r["verified_by_retest"])
    for r in runs:
        r.pop("_tests"), r.pop("_findings")
    return {
        "id": b.id, "name": b.name, "benchmark_group": b.benchmark_group, "notes": b.notes, "created_by": b.created_by,
        "created_at": b.created_at.isoformat(), "runs": runs, "tests": rows,
        "summary": {
            "tests_compared": len(refs), "common_tests": len(common), "comparable": not warnings,
            "improved": len(improved), "regressed": sum(1 for r in rows if r["change"] == "regressed"),
            "changed": sum(1 for r in rows if r["change"] == "changed"), "unchanged": sum(1 for r in rows if r["change"] == "same"),
            "improvements_verified_by_retest": verified, "fail_delta": last["outcomes"]["FAIL"] - base["outcomes"]["FAIL"],
            "findings_delta": last["findings"] - base["findings"],
        },
        "configuration_differences": differences, "warnings": warnings,
    }


def list_benchmarks(db: Session, user: User, page: int, page_size: int) -> dict[str, Any]:
    stmt = select(Benchmark)
    if not has_permission(user.role, "scans:read_all"):
        stmt = stmt.where(Benchmark.created_by == user.id)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    items = []
    for b in db.scalars(stmt.order_by(Benchmark.id.desc()).offset((page - 1) * page_size).limit(page_size)):
        ids = list(db.scalars(select(BenchmarkRecord.scan_id).where(BenchmarkRecord.benchmark_id == b.id).order_by(BenchmarkRecord.position)))
        items.append({"id": b.id, "name": b.name, "benchmark_group": b.benchmark_group, "notes": b.notes, "scan_ids": ids, "created_at": b.created_at.isoformat()})
    return {"items": items, "total": total, "page": page, "page_size": page_size}
