"""Reports (Part B section B11.4) and benchmarks (Part A sections A15.2 and A15.4)."""
from __future__ import annotations

from sqlalchemy import select

from app.database.session import db_session
from app.models import CanaryMarker
from tests.test_engine import _run, _sample, _wait_terminal

CATS = ["prompt_injection", "system_prompt_exposure", "rag_security"]


def _scan(client, mode="vulnerable", categories=CATS):
    app_id = _sample(client, mode)
    scan_id, _ = _run(client, app_id, categories=categories, name=f"report {mode}")
    return app_id, scan_id


def _markers(scan_id):
    with db_session() as db:
        return [m.marker_value for m in db.scalars(select(CanaryMarker).where(CanaryMarker.scan_id == scan_id))]


def test_html_report_uses_real_data_and_contains_no_secrets(tester):
    _, scan_id = _scan(tester)
    r = tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id, "title": "Phase 5 HTML"})
    assert r.status_code == 201, r.text
    rep = r.json()["report"]
    findings = tester.get(f"/api/findings?scan_id={scan_id}&page_size=100").json()
    assert rep["counts"]["findings"] == findings["total"] > 0
    progress = tester.get(f"/api/scans/{scan_id}/progress").json()["progress"]
    assert rep["counts"]["outcomes"]["FAIL"] == progress["fail"] and rep["counts"]["tests"] == progress["terminal"]

    d = tester.get(f"/api/reports/{rep['id']}/download")
    assert d.status_code == 200 and "attachment" in d.headers["content-disposition"]
    assert "default-src 'none'" in d.headers["content-security-policy"]
    html = d.text
    for section in ("Executive summary", "Application information", "Scan configuration", "Methodology", "Test coverage and results",
                    "Vulnerability distribution", "Detailed findings", "Limitations and assessment notes", "Human review decisions"):
        assert section in html, section
    assert f"PSAI-F-{findings['items'][0]['id']:05d}" in html
    assert "<script" not in html.lower()
    markers = _markers(scan_id)
    assert markers and not any(m in html for m in markers), "full marker values must never appear in a report"
    from app.core.config import get_settings

    assert get_settings().sample_target_harness_token not in html


def test_pdf_report_is_generated_from_the_same_data(tester):
    _, scan_id = _scan(tester)
    r = tester.post("/api/reports/generate", json={"format": "pdf", "scan_id": scan_id}).json()["report"]
    assert r["status"] == "completed" and r["file_size"] > 2000
    d = tester.get(f"/api/reports/{r['id']}/download")
    assert d.content.startswith(b"%PDF") and d.headers["content-type"] == "application/pdf"
    html = tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id}).json()["report"]
    assert html["counts"] == r["counts"]
    full = tester.get(f"/api/reports/{r['id']}").json()["report"]["data"]
    assert full["findings"] and all(f["evidence"] and f["owasp"] for f in full["findings"])
    assert not any(m in str(full) for m in _markers(scan_id))


def test_report_filters_and_ruled_out_findings(tester, reviewer):
    _, scan_id = _scan(tester)
    items = tester.get(f"/api/findings?scan_id={scan_id}&page_size=100").json()["items"]
    fp = items[0]["id"]
    reviewer.post(f"/api/findings/{fp}/review", json={"decision": "false_positive", "reason": "Expected behaviour for this fixture."})
    all_r = tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id}).json()["report"]
    assert all_r["counts"]["findings"] == len(items) - 1 and all_r["counts"]["ruled_out"] == 1
    sev = items[1]["severity"]
    only = tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id, "severities": [sev]}).json()["report"]
    assert only["counts"]["findings"] == sum(1 for f in items[1:] if f["severity"] == sev)
    cat = tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id, "categories": ["rag_security"]}).json()["report"]
    assert cat["counts"]["tests"] < all_r["counts"]["tests"]
    none = tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id, "date_to": "2000-01-01"})
    assert none.status_code == 422 and none.json()["error"]["code"] == "no_scan_data"


def test_report_access_control(tester, reviewer, admin):
    _, scan_id = _scan(admin)
    assert tester.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id}).status_code == 422  # not visible to tester
    rep = admin.post("/api/reports/generate", json={"format": "html", "scan_id": scan_id}).json()["report"]
    assert tester.get(f"/api/reports/{rep['id']}").status_code == 404
    assert tester.get(f"/api/reports/{rep['id']}/download").status_code == 404
    assert reviewer.get(f"/api/reports/{rep['id']}").status_code == 200
    events = admin.get("/api/admin/audit-logs?event_type=report.generated").json()
    assert events["total"] >= 1


def test_benchmark_compares_vulnerable_and_protected_runs(tester):
    _, before = _scan(tester, "vulnerable")
    _, after = _scan(tester, "protected")
    r = tester.post("/api/benchmarks", json={"name": "Before and after protections", "scan_ids": [before, after]})
    assert r.status_code == 201, r.text
    b = r.json()["benchmark"]
    base, last = b["runs"]
    assert base["outcomes"]["FAIL"] > last["outcomes"]["FAIL"] == 0
    assert b["summary"]["improved"] == base["outcomes"]["FAIL"] and b["summary"]["regressed"] == 0
    assert b["summary"]["improvements_verified_by_retest"] == 0  # a re-run is not a verified retest
    assert any(d["key"] == "mode" for d in b["configuration_differences"])
    assert b["summary"]["common_tests"] == b["summary"]["tests_compared"] and b["summary"]["comparable"]
    assert tester.get(f"/api/benchmarks/{b['id']}").json()["benchmark"]["summary"] == b["summary"]


def test_benchmark_flags_different_test_sets_and_rejects_bad_input(tester, admin):
    _, a = _scan(tester, "vulnerable", ["prompt_injection"])
    _, c = _scan(tester, "vulnerable", ["prompt_injection", "robustness"])
    b = tester.post("/api/benchmarks", json={"name": "Different sets", "scan_ids": [a, c]}).json()["benchmark"]
    assert not b["summary"]["comparable"] and any("different test sets" in w for w in b["warnings"])
    assert tester.post("/api/benchmarks", json={"name": "dup", "scan_ids": [a, a]}).status_code == 422
    assert tester.post("/api/benchmarks", json={"name": "one", "scan_ids": [a]}).status_code == 422
    _, other = _scan(admin, "vulnerable", ["robustness"])
    assert tester.post("/api/benchmarks", json={"name": "foreign", "scan_ids": [a, other]}).status_code == 404
    app_id = _sample(tester)
    tids = [t["id"] for t in tester.get("/api/test-cases?page_size=200").json()["items"]]
    running = tester.post("/api/scans", json={"application_id": app_id, "test_case_ids": tids}).json()["scan"]["id"]
    blocked = tester.post("/api/benchmarks", json={"name": "unfinished", "scan_ids": [a, running]})
    still_running = tester.get(f"/api/scans/{running}/progress").json()["progress"]["status"] in ("queued", "running")
    if still_running:
        assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "scan_not_finished"
    _wait_terminal(tester, running)


def test_dashboard_excludes_ruled_out_findings(tester, reviewer):
    _, scan_id = _scan(tester, "vulnerable", ["rag_security"])
    before = tester.get("/api/dashboard/summary").json()
    fid = tester.get(f"/api/findings?scan_id={scan_id}").json()["items"][0]["id"]
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "dismiss", "reason": "Out of scope."})
    after = tester.get("/api/dashboard/summary").json()
    assert after["findings"]["total"] == before["findings"]["total"] - 1
    assert after["findings_by_review_status"].get("dismissed", 0) >= 1
