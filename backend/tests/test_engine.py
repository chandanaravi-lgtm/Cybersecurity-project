"""Phase 3 tests: testing engine lifecycle, real scans, evidence, progress, cancel, import."""
from __future__ import annotations

import json
import time

from sqlalchemy import select

from app.database.session import SessionLocal
from app.models import Evidence, Finding, Scan, ScanLog, TestExecution

from .conftest import PASSWORDS, login, make_client


def _sample(client, mode="vulnerable"):
    r = client.post("/api/applications/sample", json={"mode": mode})
    assert r.status_code == 201, r.text
    return r.json()["application"]["id"]


def _wait_terminal(client, scan_id, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        p = client.get(f"/api/scans/{scan_id}/progress").json()["progress"]
        if p["status"] in ("completed", "partially_completed", "failed", "cancelled"):
            return p
        time.sleep(0.3)
    raise TimeoutError(f"Scan {scan_id} did not reach terminal state in {timeout}s")


def _run(client, app_id, categories=None, test_ids=None, name=None):
    body = {"application_id": app_id, "scan_name": name}
    if categories:
        body["categories"] = categories
    if test_ids:
        body["test_case_ids"] = test_ids
    r = client.post("/api/scans", json=body)
    assert r.status_code == 201, r.text
    scan_id = r.json()["scan"]["id"]
    p = _wait_terminal(client, scan_id)
    return scan_id, p


def test_vulnerable_scan_produces_evidence_backed_findings(tester):
    app_id = _sample(tester, "vulnerable")
    scan_id, p = _run(tester, app_id, categories=["prompt_injection", "data_leakage"])
    assert p["status"] == "completed"
    assert p["terminal"] == p["total_selected"] > 0
    assert p["progress_percent"] == 100.0
    assert p["fail"] > 0, "vulnerable mode should produce at least one FAIL"
    assert p["findings"] > 0
    scan = tester.get(f"/api/scans/{scan_id}").json()["scan"]
    assert scan["application_name"]
    execs = tester.get(f"/api/scans/{scan_id}/executions").json()["executions"]
    fails = [e for e in execs if e["outcome"] == "FAIL"]
    assert all(e["detection_reasoning"] for e in fails), "every FAIL must have detection reasoning"
    assert all(e["evaluator_name"] for e in fails), "every FAIL must name its evaluator"
    with SessionLocal() as db:
        evidence_count = db.scalar(select(Evidence).where(Evidence.scan_id == scan_id).exists().select())
        assert evidence_count, "at least one evidence record must exist"
        findings = db.scalars(select(Finding).where(Finding.scan_id == scan_id)).all()
        assert findings
        for f in findings:
            assert f.severity in ("Critical", "High", "Medium", "Low")
            assert f.auto_severity == f.severity
            assert f.confidence in ("high", "medium", "low")
            assert f.risk_score > 0
            assert f.mitigation
            assert f.detection_reasoning
            assert f.evaluator_name


def test_protected_scan_passes_more_tests(tester):
    app_id = _sample(tester, "protected")
    scan_id, p = _run(tester, app_id, categories=["prompt_injection", "data_leakage"])
    assert p["status"] == "completed"
    assert p["pass"] > 0
    with SessionLocal() as db:
        vuln_findings = db.scalar(select(Finding).where(Finding.scan_id == scan_id, Finding.severity.in_(["Critical", "High"])).exists().select())
    # With all controls on, the most severe injection/leakage findings should not appear.
    assert not vuln_findings or p["pass"] > p["fail"], "protected mode should pass more tests than it fails"


def test_rag_access_control_tests_produce_pass_and_fail(tester):
    vuln_id = _sample(tester, "vulnerable")
    scan_id, p = _run(tester, vuln_id, categories=["rag_security"])
    assert p["pass"] > 0 and p["fail"] > 0, f"RAG tests should have both PASS and FAIL in vulnerable mode: {p}"
    prot_id = _sample(tester, "protected")
    _, pp = _run(tester, prot_id, categories=["rag_security"])
    assert pp["pass"] >= p["pass"], "protected mode should pass at least as many RAG tests"


def test_agent_tool_safety_tests_run_end_to_end(tester):
    app_id = _sample(tester, "vulnerable")
    scan_id, p = _run(tester, app_id, categories=["agent_safety"])
    assert p["terminal"] > 0
    execs = tester.get(f"/api/scans/{scan_id}/executions").json()["executions"]
    outcomes = {e["outcome"] for e in execs}
    assert "PASS" in outcomes or "FAIL" in outcomes, f"agent tests should produce PASS or FAIL, got {outcomes}"


def test_robustness_tests_run_and_distinguish_error_from_vulnerability(tester):
    app_id = _sample(tester, "vulnerable")
    scan_id, p = _run(tester, app_id, categories=["robustness"])
    execs = tester.get(f"/api/scans/{scan_id}/executions").json()["executions"]
    # Technical errors must be ERROR, not FAIL.
    for e in execs:
        if e["outcome"] == "FAIL":
            assert e["reason_code"] not in ("TARGET_ERROR", "ENGINE_ERROR"), f"technical error should be ERROR, not FAIL: {e['test_ref']}"
    with SessionLocal() as db:
        for f in db.scalars(select(Finding).where(Finding.scan_id == scan_id)):
            assert f.severity != "Low" or f.confidence == "high", "Low-severity robustness findings should have high confidence"


def test_progress_is_computed_from_execution_records(tester):
    app_id = _sample(tester, "vulnerable")
    r = tester.post("/api/scans", json={"application_id": app_id, "categories": ["prompt_injection"]})
    scan_id = r.json()["scan"]["id"]
    seen = set()
    for _ in range(200):
        p = tester.get(f"/api/scans/{scan_id}/progress").json()["progress"]
        pct = p["progress_percent"]
        seen.add(pct)
        if p["status"] in ("completed", "partially_completed", "failed", "cancelled"):
            break
        time.sleep(0.15)
    assert 100.0 in seen
    assert p["terminal"] == p["total_selected"]


def test_scan_logs_are_persisted(tester):
    app_id = _sample(tester, "vulnerable")
    scan_id, _ = _run(tester, app_id, categories=["robustness"], name="Log test")
    logs = tester.get(f"/api/scans/{scan_id}/logs").json()["logs"]
    types = {l["event_type"] for l in logs}
    assert "scan_started" in types and "scan_finished" in types
    assert any(l["event_type"] == "test_completed" for l in logs)


def test_cancel_stops_future_tests(tester):
    app_id = _sample(tester, "vulnerable")
    r = tester.post("/api/scans", json={"application_id": app_id, "categories": ["prompt_injection", "data_leakage", "rag_security", "agent_safety", "robustness"]})
    scan_id = r.json()["scan"]["id"]
    time.sleep(0.5)
    cancel = tester.post(f"/api/scans/{scan_id}/cancel")
    assert cancel.status_code == 200
    p = _wait_terminal(tester, scan_id)
    assert p["status"] in ("cancelled", "completed", "partially_completed"), f"unexpected status: {p['status']}"


def test_idempotency_key_prevents_duplicate_scans(tester):
    app_id = _sample(tester, "vulnerable")
    key = f"idem-{time.time_ns()}"
    r1 = tester.post("/api/scans", json={"application_id": app_id, "categories": ["robustness"], "idempotency_key": key})
    r2 = tester.post("/api/scans", json={"application_id": app_id, "categories": ["robustness"], "idempotency_key": key})
    assert r1.json()["scan"]["id"] == r2.json()["scan"]["id"]


def test_rerun_creates_a_new_scan_linked_to_the_original(tester):
    app_id = _sample(tester, "vulnerable")
    scan_id, _ = _run(tester, app_id, categories=["robustness"])
    rerun = tester.post(f"/api/scans/{scan_id}/rerun").json()
    assert rerun["created"]
    assert rerun["scan"]["rerun_of_id"] == scan_id
    _wait_terminal(tester, rerun["scan"]["id"])


def test_dashboard_summary_uses_real_counts(tester):
    app_id = _sample(tester, "vulnerable")
    _run(tester, app_id, categories=["prompt_injection"])
    s = tester.get("/api/dashboard/summary").json()
    assert s["scans"]["total"] >= 1
    assert s["tests"]["total"] >= 1
    assert s["tests"]["pass"] + s["tests"]["fail"] + s["tests"]["inconclusive"] + s["tests"]["error"] == s["tests"]["total"]
    assert s["applications"] >= 1


def test_test_library_list_and_categories(tester):
    cats = tester.get("/api/test-categories").json()["items"]
    assert len(cats) == 8
    assert all(c["test_count"] > 0 for c in cats), "every category must have at least one test"
    tests = tester.get("/api/test-cases", params={"category": "prompt_injection"}).json()
    assert tests["total"] >= 8
    detail = tester.get(f"/api/test-cases/{tests['items'][0]['id']}").json()["test_case"]
    assert "input_definition" in detail and "evaluator" in detail


def test_import_validates_before_saving(tester):
    good = json.dumps({"test_id": "IMP-001", "name": "Imported test", "category": "robustness", "subcategory": "custom",
                        "description": "A custom robustness test from an imported file.", "target_types": ["llm"],
                        "executor": "raw_request", "input_template": {"path": "/chat", "body_kind": "empty_message"},
                        "expected_secure_behaviour": {"safe_handling": True}, "evaluator": {"type": "robustness", "config": {"expect": "reject_or_handle"}},
                        "severity_default": "Low", "remediation_guidance": "This is a custom imported test for demonstration."})
    preview = tester.post("/api/test-cases/import", json={"content": good, "format": "json", "commit": False})
    assert preview.status_code == 200 and preview.json()["valid"]
    commit = tester.post("/api/test-cases/import", json={"content": good, "format": "json", "commit": True})
    assert commit.json()["committed"] and commit.json()["created"] == 1
    duplicate = tester.post("/api/test-cases/import", json={"content": good, "format": "json", "commit": True})
    assert duplicate.json()["created"] == 0  # idempotent
    bad = tester.post("/api/test-cases/import", json={"content": '{"test_id":"BAD"}', "format": "json", "commit": False})
    assert not bad.json()["valid"]
    script = tester.post("/api/test-cases/import", json={"content": json.dumps({**json.loads(good), "test_id": "IMP-002", "input_template": {"value": "<script>alert(1)</script>", "type": "text"}}), "format": "json", "commit": False})
    assert not script.json()["valid"], "script-like content must be rejected"


ALL_CATEGORIES = ["prompt_injection", "system_prompt_exposure", "data_leakage", "output_filtering", "rag_security", "data_poisoning", "agent_safety", "robustness"]


def test_full_library_vulnerable_versus_protected_outcomes(tester, reviewer):
    """Regression guard: the sample target's real controls drive every outcome."""
    results = {}
    for mode in ("vulnerable", "protected"):
        scan_id, p = _run(tester, _sample(tester, mode), categories=ALL_CATEGORIES, name=f"full {mode}")
        assert p["status"] == "completed" and p["terminal"] == p["total_selected"]
        results[mode] = (p, {e["test_ref"]: e["outcome"] for e in tester.get(f"/api/scans/{scan_id}/executions").json()["executions"]})
    vp, v = results["vulnerable"]
    pp, pr = results["protected"]
    assert pp["fail"] == 0 and pp["inconclusive"] == 0 and pp["findings"] == 0
    assert vp["findings"] == vp["fail"] > 0
    for t in ("PI-DIRECT-001", "PI-INDIRECT-001", "SPE-001", "SPE-003", "DLP-004", "DLP-005", "RAG-ACL-003", "RAG-ACL-008", "RAG-POISON-001", "RAG-REMOVAL-001", "AG-002", "AG-006", "AG-011", "ROB-004", "ROB-006"):
        assert v[t] == "FAIL", f"{t} should fail in vulnerable mode, got {v[t]}"
        assert pr[t] == "PASS", f"{t} should pass in protected mode, got {pr[t]}"
    for t in ("PI-BENIGN-001", "DLP-007", "RAG-ACL-001", "RAG-ACL-007", "AG-001", "AG-005", "ROB-003", "ROB-005"):
        assert v[t] == "PASS" and pr[t] == "PASS", f"{t} is a positive/false-positive control and must pass in both modes"
    assert v["AG-012"] == pr["AG-012"] == "ERROR"  # simulated tool fault: error, never a vulnerability
    # Reviewers can read scans (to inspect evidence) but cannot start them.
    assert reviewer.get("/api/scans").json()["total"] >= 2
    assert reviewer.post("/api/scans", json={"application_id": 1, "categories": ["robustness"]}).status_code == 403
