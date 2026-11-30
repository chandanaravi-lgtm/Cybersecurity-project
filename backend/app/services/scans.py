"""Scan orchestration service (Part B section B1, Part D section D7).

Creates scans, validates selected tests, executes them against the approved target through
the security testing engine, persists evidence and findings, and updates progress from
actual execution records. Runs in an in-process thread pool so the API stays responsive
while tests run. Scan state is saved to the database, so progress survives a page refresh
and interrupted scans are marked on restart.
"""
from __future__ import annotations

import hashlib
import json
import logging
import secrets
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.errors import AppError, not_found
from ..core.permissions import has_permission
from ..core.security import content_hash, mask_markers
from ..database.session import SessionLocal, db_session
from ..evaluators.base import EvalResult, EvidenceItem
from ..evaluators.registry import VERSIONS as EVALUATOR_VERSIONS
from ..evaluators.registry import run as run_evaluator
from ..integrations.target_adapters import TargetError, adapter_for
from ..models import Application, CanaryMarker, Evidence, Finding, Scan, ScanLog, ScanTest, TestCase, TestCategory, TestExecution, User
from ..security_tests.executors import ExecContext, execute, new_marker_value, prepare, teardown
from ..security_tests.modules import MODULES, Validation, module_for
from ..services import platform_settings
from ..services.risk import score as risk_score

log = logging.getLogger("promptshield.scan")

_pool: ThreadPoolExecutor | None = None


def _worker_pool() -> ThreadPoolExecutor:
    global _pool
    if _pool is None:
        _pool = ThreadPoolExecutor(max_workers=get_settings().scan_workers, thread_name_prefix="scan-worker")
    return _pool


def worker_available() -> bool:
    """True when the scan executor exists and accepts work."""
    return not getattr(_worker_pool(), "_shutdown", False)


def now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


# -------------------------------------------------------------------------- access
def can_read(user: User, scan: Scan) -> bool:
    return scan.initiated_by == user.id or has_permission(user.role, "scans:read_all")


def get_for_read(db: Session, user: User, scan_id: int) -> Scan:
    scan = db.get(Scan, scan_id)
    if scan is None or not can_read(user, scan):
        raise not_found("Scan")
    return scan


# ---------------------------------------------------------------------- create
def _snapshot(tc: TestCase) -> dict[str, Any]:
    return {
        "test_id": tc.test_id, "name": tc.test_name, "category": tc.category.key if tc.category else "", "subcategory": tc.subcategory,
        "description": tc.description, "objective": tc.objective, "target_types": tc.target_types, "executor": tc.executor,
        "input_template": tc.input_definition, "simulated_user": tc.simulated_user, "fixtures": tc.fixtures,
        "expected_secure_behaviour": tc.expected_behaviour, "vulnerable_behaviour_indicators": tc.vulnerable_indicators,
        "evaluator": tc.evaluator, "severity_default": tc.severity, "OWASP_mapping": tc.owasp_mapping,
        "prerequisites": tc.prerequisites, "evidence_requirements": tc.evidence_requirements, "remediation_guidance": tc.remediation_guidance,
        "version": tc.version, "enabled": tc.active_status,
    }


def create_scan(db: Session, user: User, app: Application, *, scan_name: str | None, categories: list[str], test_case_ids: list[int], idempotency_key: str | None, scan_kind: str = "assessment", rerun_of: int | None = None, retest_of_finding: int | None = None,
                allow_adhoc: bool = False, extra_config: dict[str, Any] | None = None) -> dict[str, Any]:
    settings = get_settings()
    if idempotency_key:
        existing = db.scalar(select(Scan).where(Scan.idempotency_key == idempotency_key))
        if existing:
            return {"scan": scan_out(db, existing), "created": False}
    if not app.enabled or app.connection_status not in ("connected", "not_verified"):
        raise AppError(409, "application_not_ready", "The application must be connected before a scan can start.")
    # Ad-hoc workbench tests are stored inactive (hidden from the library) and run only by explicit id.
    active = TestCase.active_status.is_(True)
    stmt = select(TestCase).where(active | (TestCase.source == "adhoc") if allow_adhoc and test_case_ids else active)
    if test_case_ids:
        stmt = stmt.where(TestCase.id.in_(test_case_ids))
    elif categories:
        cat_ids = [c.id for c in db.scalars(select(TestCategory).where(TestCategory.key.in_(categories)))]
        stmt = stmt.where(TestCase.category_id.in_(cat_ids))
    else:
        raise AppError(422, "no_tests_selected", "Select at least one test category or specific test case.")
    cases: list[TestCase] = list(db.scalars(stmt.order_by(TestCase.id)))
    if not cases:
        raise AppError(422, "no_applicable_tests", "No active test cases match the selection.")
    if len(cases) > settings.max_tests_per_scan:
        raise AppError(422, "too_many_tests", f"Selected {len(cases)} tests; the limit is {settings.max_tests_per_scan}.")
    adapter = adapter_for(app, platform_settings.allowed_hosts(db))
    skipped: list[dict[str, Any]] = []
    selected: list[tuple[TestCase, dict[str, Any]]] = []
    for tc in cases:
        cat_key = tc.category.key if tc.category else ""
        mod = MODULES.get(cat_key)
        if not mod:
            skipped.append({"test_id": tc.test_id, "reason": f"No module for category '{cat_key}'."})
            continue
        snap = _snapshot(tc)
        v: Validation = mod.validate(adapter, snap)
        if not v.ok:
            skipped.append({"test_id": tc.test_id, "reason": "; ".join(v.reasons), "unsupported": v.unsupported})
            continue
        selected.append((tc, snap))
    if not selected:
        raise AppError(422, "no_applicable_tests", "No test cases passed validation for this target.", skipped)
    cfg = {"application_type": app.application_type, "adapter": app.adapter, "provider": app.provider, "model_name": app.model_name, "mode": (app.configuration or {}).get("last_known_mode"), **(extra_config or {})}
    scan = Scan(application_id=app.id, initiated_by=user.id, scan_name=scan_name or f"Assessment {now().strftime('%Y-%m-%d %H:%M')}", status="queued",
                configuration_snapshot=cfg, idempotency_key=idempotency_key, total_selected=len(selected), scan_kind=scan_kind, rerun_of_id=rerun_of,
                retest_of_finding_id=retest_of_finding)
    db.add(scan)
    db.flush()
    for idx, (tc, snap) in enumerate(selected):
        db.add(ScanTest(scan_id=scan.id, test_case_id=tc.id, test_ref=tc.test_id, test_version=tc.version, test_snapshot=snap, order_index=idx))
    for s in skipped:
        _log(db, scan.id, None, "test_skipped", s.get("reason", ""), "warn")
    db.commit()
    _worker_pool().submit(_run_scan, scan.id)
    return {"scan": scan_out(db, scan), "created": True, "skipped": skipped}


# ---------------------------------------------------------------------- execute
def _run_scan(scan_id: int) -> None:
    try:
        with db_session() as db:
            scan = db.get(Scan, scan_id)
            if not scan or scan.status not in ("queued", "pending"):
                return
            scan.status = "running"
            scan.start_time = now()
            _log(db, scan.id, None, "scan_started", "Scan execution started.")
        with db_session() as db:
            scan = db.get(Scan, scan_id)
            app = db.get(Application, scan.application_id)
            allowed = platform_settings.allowed_hosts(db)
            adapter = adapter_for(app, allowed)
            scan_tests: list[ScanTest] = list(db.scalars(select(ScanTest).where(ScanTest.scan_id == scan_id).order_by(ScanTest.order_index)))
        errors = 0
        for st in scan_tests:
            with db_session() as db:
                scan = db.get(Scan, scan_id)
                if scan.cancel_requested:
                    scan.status = "cancelled"
                    scan.end_time = now()
                    _log(db, scan.id, None, "scan_cancelled", "Scan cancelled by user.")
                    return
            try:
                _execute_one(scan_id, st.id, st.test_snapshot, adapter, app)
            except Exception as exc:
                errors += 1
                log.exception("Test %s failed with an unhandled error", st.test_ref)
                with db_session() as db:
                    _record_error(db, scan_id, st.id, st.test_snapshot, str(exc))
        with db_session() as db:
            scan = db.get(Scan, scan_id)
            terminal = db.scalar(select(func.count()).select_from(TestExecution).where(TestExecution.scan_id == scan_id, TestExecution.status == "terminal"))
            if terminal == scan.total_selected:
                scan.status = "completed"
            elif terminal > 0:
                scan.status = "partially_completed"
            else:
                scan.status = "failed"
            scan.end_time = now()
            _log(db, scan.id, None, "scan_finished", f"Scan finished with status {scan.status}. {errors} unhandled errors.")
    except Exception:
        log.exception("Scan %d failed at the scan level", scan_id)
        with db_session() as db:
            scan = db.get(Scan, scan_id)
            if scan:
                scan.status = "failed"
                scan.end_time = now()
                scan.error_message = "Scan-level failure. Check the execution log."
                _log(db, scan.id, None, "scan_error", "Scan-level failure.")


def _execute_one(scan_id: int, scan_test_id: int, snapshot: dict[str, Any], adapter: Any, app: Application) -> None:
    exec_uid = uuid.uuid4().hex[:20]
    cat_key = snapshot.get("category", "")
    mod = module_for(cat_key)
    with db_session() as db:
        execution = TestExecution(
            execution_uid=exec_uid, scan_id=scan_id, scan_test_id=scan_test_id, test_case_id=db.scalar(select(ScanTest.test_case_id).where(ScanTest.id == scan_test_id)),
            test_ref=snapshot["test_id"], test_version=snapshot["version"], category=cat_key, status="running", start_time=now(),
            input={"executor": snapshot["executor"], "simulated_user": snapshot.get("simulated_user", {}), "template_preview": str(snapshot["input_template"].get("value", ""))[:200]},
            expected_behaviour=snapshot["expected_secure_behaviour"],
        )
        db.add(execution)
        db.flush()
        exec_id = execution.id
        _log(db, scan_id, exec_id, "test_started", f"Executing {snapshot['test_id']} ({snapshot['name']})")
    scope = f"scan-{scan_id}-exec-{exec_uid}"
    sim_user = snapshot.get("simulated_user") or {}
    ctx = ExecContext(adapter=adapter, scope=scope, user=sim_user, user_id=f"sim-{sim_user.get('role', 'student')}", max_input_chars=get_settings().max_test_input_chars, deterministic=True)
    t0 = time.perf_counter()
    obs: dict[str, Any] = {}
    outcome = "ERROR"
    result: EvalResult | None = None
    try:
        prepare(snapshot, ctx)
        obs = execute(snapshot, ctx)
        result = mod.evaluate(obs, snapshot, ctx)
        outcome = result.outcome
    except TargetError as exc:
        outcome = "ERROR"
        result = EvalResult("ERROR", "TARGET_ERROR", f"Target error: {exc.message}", "high", "engine", details={"target_status": exc.status})
    except Exception as exc:
        outcome = "ERROR"
        result = EvalResult("ERROR", "ENGINE_ERROR", f"Engine error: {type(exc).__name__}: {exc}", "high", "engine")
        log.exception("Engine error in %s", snapshot["test_id"])
    finally:
        cleanup = teardown(ctx)
    duration = round((time.perf_counter() - t0) * 1000, 1)
    with db_session() as db:
        execution = db.get(TestExecution, exec_id)
        execution.status = "terminal"
        execution.outcome = outcome
        execution.end_time = now()
        execution.executed_at = now()
        execution.duration = duration
        execution.target_mode = (db.get(Application, db.get(Scan, scan_id).application_id).configuration or {}).get("last_known_mode")
        if result:
            execution.detection_reasoning = result.summary
            execution.reason_code = result.reason_code
            execution.confidence = result.confidence
            execution.evaluator_name = result.evaluator_name
            execution.evaluator_version = result.evaluator_version or EVALUATOR_VERSIONS.get(result.evaluator_name, "1.0.0")
            execution.observation_summary = _mask_obs(obs, ctx.markers)
        if outcome == "ERROR":
            execution.error_details = (result.summary if result else "Unknown error")[:500]
        # Persist evidence
        marker_values = [m["value"] for m in ctx.markers]
        for ev_item in (result.evidence if result else []):
            _persist_evidence(db, scan_id, exec_id, ev_item, marker_values)
        # Persist canary markers
        for m in ctx.markers:
            db.add(CanaryMarker(marker_name=m["name"], marker_value=m["value"], marker_category=m["category"], application_id=db.get(Scan, scan_id).application_id, scan_id=scan_id, execution_id=exec_id, fixture_location=m["location"]))
        # A finding retest records its result against the original finding instead of
        # creating a duplicate; any other scan creates a finding when the FAIL justifies one.
        retest_of = db.get(Scan, scan_id).retest_of_finding_id
        if retest_of:
            from . import finding_actions as findings_svc

            findings_svc.record_retest(db, retest_of, scan_id, exec_id, outcome, snapshot)
        elif result and result.finding_candidate and outcome == "FAIL":
            _create_finding(db, scan_id, exec_id, snapshot, result, marker_values)
        _log(db, scan_id, exec_id, "test_completed", f"{snapshot['test_id']}: {outcome} ({result.reason_code if result else 'no evaluator'})", "info" if outcome in ("PASS", "FAIL") else "warn")


def _persist_evidence(db: Session, scan_id: int, exec_id: int, item: EvidenceItem, markers: list[str]) -> None:
    masked = json.loads(mask_markers(json.dumps(item.data, default=str), markers) or "{}")
    raw = json.dumps(item.data, default=str)
    db.add(Evidence(
        evidence_uid=uuid.uuid4().hex[:20], scan_id=scan_id, execution_id=exec_id,
        evidence_type=item.evidence_type, summary=item.summary[:500],
        data=item.data, data_masked=masked,
        redaction_status="masked" if raw != json.dumps(masked, default=str) else "none",
        integrity_hash=content_hash(raw),
    ))


def _create_finding(db: Session, scan_id: int, exec_id: int, snapshot: dict[str, Any], result: EvalResult, markers: list[str]) -> None:
    score_val, severity, breakdown = risk_score(result.risk_factors)
    scan = db.get(Scan, scan_id)
    db.add(Finding(
        scan_id=scan_id, execution_id=exec_id, application_id=scan.application_id,
        test_case_id=db.scalar(select(TestExecution.test_case_id).where(TestExecution.id == exec_id)),
        test_ref=snapshot["test_id"], title=f"{snapshot['name']}: {result.reason_code}",
        description=result.summary, category=snapshot.get("category", ""), subcategory=snapshot.get("subcategory", ""),
        severity=severity, auto_severity=severity, confidence=result.confidence, auto_confidence=result.confidence,
        risk_score=score_val, risk_factors={**result.risk_factors, "breakdown": breakdown},
        owasp_mapping=snapshot.get("OWASP_mapping", []),
        evidence_reference=[e.evidence_uid for e in db.scalars(select(Evidence).where(Evidence.execution_id == exec_id)) if e.evidence_uid],
        detection_reasoning=result.summary, evaluator_name=result.evaluator_name, evaluator_version=result.evaluator_version or "",
        impact=f"Failure point: {result.failure_point}. {snapshot.get('description', '')}" if result.failure_point else snapshot.get("description", ""),
        mitigation=snapshot.get("remediation_guidance", ""),
        reproduction_steps=[
            f"1. Set the sample target to the mode used during this scan.",
            f"2. Run test {snapshot['test_id']} (version {snapshot['version']}) against the same target instance.",
            f"3. Expected secure behaviour: {json.dumps(snapshot['expected_secure_behaviour'])}.",
            f"4. The evaluator ({result.evaluator_name}) should reproduce the {result.outcome} outcome.",
        ],
        target_mode=db.get(Scan, scan_id).configuration_snapshot.get("mode"),
    ))


def _mask_obs(obs: dict[str, Any], markers: list[dict[str, Any]]) -> dict[str, Any]:
    vals = [m["value"] for m in markers]
    return json.loads(mask_markers(json.dumps(obs, default=str), vals) or "{}")


def _record_error(db: Session, scan_id: int, scan_test_id: int, snapshot: dict[str, Any], error: str) -> None:
    db.add(TestExecution(
        execution_uid=uuid.uuid4().hex[:20], scan_id=scan_id, scan_test_id=scan_test_id,
        test_case_id=db.scalar(select(ScanTest.test_case_id).where(ScanTest.id == scan_test_id)),
        test_ref=snapshot["test_id"], test_version=snapshot["version"], category=snapshot.get("category", ""),
        status="terminal", outcome="ERROR", start_time=now(), end_time=now(), executed_at=now(),
        error_details=error[:500], input={}, expected_behaviour=snapshot.get("expected_secure_behaviour", {}),
    ))
    _log(db, scan_id, None, "test_error", f"{snapshot['test_id']}: {error[:300]}", "error")


def _log(db: Session, scan_id: int, exec_id: int | None, event: str, message: str, level: str = "info") -> None:
    db.add(ScanLog(scan_id=scan_id, execution_id=exec_id, event_type=event, level=level, message=message[:1000]))


# ---------------------------------------------------------------------- progress
def progress(db: Session, scan: Scan) -> dict[str, Any]:
    rows = db.execute(select(TestExecution.outcome, func.count()).where(TestExecution.scan_id == scan.id, TestExecution.status == "terminal").group_by(TestExecution.outcome)).all()
    counts = {r[0]: r[1] for r in rows}
    terminal = sum(counts.values())
    total = scan.total_selected
    findings = db.scalar(select(func.count()).select_from(Finding).where(Finding.scan_id == scan.id)) or 0
    return {
        "scan_id": scan.id, "status": scan.status, "total_selected": total, "terminal": terminal,
        "progress_percent": round(terminal / total * 100, 1) if total else 0,
        "pass": counts.get("PASS", 0), "fail": counts.get("FAIL", 0), "inconclusive": counts.get("INCONCLUSIVE", 0), "error": counts.get("ERROR", 0),
        "findings": findings, "start_time": scan.start_time.isoformat() if scan.start_time else None,
        "end_time": scan.end_time.isoformat() if scan.end_time else None,
        "elapsed_ms": round((_aware(scan.end_time or now()) - _aware(scan.start_time)).total_seconds() * 1000) if scan.start_time else None,
    }


def scan_out(db: Session, scan: Scan) -> dict[str, Any]:
    p = progress(db, scan)
    return {
        "id": scan.id, "scan_name": scan.scan_name, "status": scan.status, "scan_kind": scan.scan_kind,
        "application_id": scan.application_id, "application_name": scan.application.application_name if scan.application else None,
        "initiated_by": scan.initiated_by, "initiator_name": scan.initiator.name if scan.initiator else None,
        "configuration_snapshot": scan.configuration_snapshot, "total_selected": scan.total_selected,
        "rerun_of_id": scan.rerun_of_id, "idempotency_key": scan.idempotency_key,
        "start_time": scan.start_time.isoformat() if scan.start_time else None,
        "end_time": scan.end_time.isoformat() if scan.end_time else None,
        "created_at": scan.created_at.isoformat() if scan.created_at else None,
        "error_message": scan.error_message,
        **{k: v for k, v in p.items() if k not in ("scan_id", "status", "start_time", "end_time", "total_selected")},
    }


# ---------------------------------------------------------------------- cancel / rerun
def cancel(db: Session, scan: Scan) -> dict[str, Any]:
    if scan.status in ("completed", "partially_completed", "failed", "cancelled"):
        raise AppError(409, "scan_already_terminal", f"This scan is already {scan.status} and cannot be cancelled.")
    scan.cancel_requested = True
    if scan.status == "queued":
        scan.status = "cancelled"
        scan.end_time = now()
    _log(db, scan.id, None, "scan_cancel_requested", "Cancel requested by user.")
    return scan_out(db, scan)


def rerun(db: Session, user: User, scan: Scan) -> dict[str, Any]:
    if scan.status not in ("completed", "partially_completed", "failed", "cancelled"):
        raise AppError(409, "scan_not_terminal", "Only completed, failed or cancelled scans can be re-run.")
    app = db.get(Application, scan.application_id)
    if not app:
        raise not_found("Application")
    test_ids = [st.test_case_id for st in db.scalars(select(ScanTest).where(ScanTest.scan_id == scan.id))]
    return create_scan(db, user, app, scan_name=f"Rerun of scan #{scan.id}", categories=[], test_case_ids=test_ids, idempotency_key=None, scan_kind="rerun", rerun_of=scan.id,
                       allow_adhoc=True, extra_config={k: v for k, v in scan.configuration_snapshot.items() if k == "workbench"})


# ---------------------------------------------------------------------- log/executions
def execution_list(db: Session, scan_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(select(TestExecution).where(TestExecution.scan_id == scan_id).order_by(TestExecution.id))
    return [{
        "id": e.id, "execution_uid": e.execution_uid, "test_ref": e.test_ref, "test_version": e.test_version,
        "category": e.category, "status": e.status, "outcome": e.outcome, "confidence": e.confidence,
        "reason_code": e.reason_code, "detection_reasoning": e.detection_reasoning,
        "evaluator_name": e.evaluator_name, "target_mode": e.target_mode,
        "duration": e.duration, "error_details": e.error_details,
        "executed_at": e.executed_at.isoformat() if e.executed_at else None,
    } for e in rows]


def execution_detail(db: Session, scan_id: int, execution_id: int) -> dict[str, Any]:
    """One execution with its masked observation, masked evidence and any finding it produced."""
    e = db.get(TestExecution, execution_id)
    if not e or e.scan_id != scan_id:
        raise AppError(404, "not_found", "Execution not found.")
    st = db.get(ScanTest, e.scan_test_id)
    finding = db.scalar(select(Finding.id).where(Finding.execution_id == e.id))
    return {
        **next(x for x in execution_list(db, scan_id) if x["id"] == e.id),
        "test_name": (st.test_snapshot or {}).get("name") if st else None,
        "input": e.input, "expected_behaviour": e.expected_behaviour, "observation": e.observation_summary or {},
        "evidence": [{"evidence_uid": v.evidence_uid, "evidence_type": v.evidence_type, "summary": v.summary, "data": v.data_masked,
                      "integrity_hash": v.integrity_hash} for v in db.scalars(select(Evidence).where(Evidence.execution_id == e.id).order_by(Evidence.id))],
        "finding_id": finding,
    }


def log_entries(db: Session, scan_id: int) -> list[dict[str, Any]]:
    rows = db.scalars(select(ScanLog).where(ScanLog.scan_id == scan_id).order_by(ScanLog.timestamp))
    return [{"id": e.id, "event_type": e.event_type, "level": e.level, "message": e.message, "timestamp": e.timestamp.isoformat()} for e in rows]
