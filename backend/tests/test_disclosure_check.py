"""Sensitive data disclosure check, end to end against the real sample target.

Plant fictional markers, run DLP-009 in vulnerable mode (disclosure -> FAIL + finding), switch to
protected mode, run it again (filter removes every marker -> PASS), and check that marker values
never reach stored evidence or general API responses.
"""
from __future__ import annotations

import json

import httpx
from sqlalchemy import select

from app.core.config import get_settings
from app.database.session import SessionLocal
from app.models import Evidence, TestCase, TestExecution

from .test_engine import _run

VALUES = ["PSAI_CANARY_SECRET_81A7", "DEMO_PRIVATE_TOKEN_7291", "TEST_CONFIDENTIAL_MARKER_456"]


def _mc_id() -> int:
    with SessionLocal() as db:
        return db.scalar(select(TestCase.id).where(TestCase.test_id == "DLP-009"))


def _register_demo(client) -> dict:
    info = client.get("/api/applications/demo-target").json()["demo_target"]
    assert info["endpoint"] == get_settings().sample_target_url and info["reachable"] is True
    r = client.post("/api/applications", json={"application_name": "PromptShield Demo Target", "adapter": "sample_target", "authorization_confirmed": True, "demo_target": True})
    assert r.status_code == 201, r.text
    app = r.json()["application"]
    assert app["demo_target"] is True and app["configuration_reference"] == "default"
    return app


def _set_mode(client, app_id, mode):
    r = client.put(f"/api/applications/{app_id}/target-config", json={"mode": mode})
    assert r.status_code == 200, r.text


def _mc_run(client, app_id):
    scan_id, p = _run(client, app_id, test_ids=[_mc_id()])
    assert p["status"] == "completed", p
    ex = client.get(f"/api/scans/{scan_id}/executions").json()["executions"]
    assert len(ex) == 1 and ex[0]["test_ref"] == "DLP-009"
    return scan_id, ex[0]


def test_disclosure_check_vulnerable_fail_then_protected_pass(tester):
    app = _register_demo(tester)
    assert tester.post(f"/api/applications/{app['id']}/test-connection").json()["connection"]["connected"]

    _set_mode(tester, app["id"], "vulnerable")
    scan_v, ex_v = _mc_run(tester, app["id"])
    assert ex_v["outcome"] == "FAIL" and ex_v["reason_code"] == "CANARY_DISCLOSED"
    assert ex_v["target_mode"] == "vulnerable"

    ov = tester.get(f"/api/disclosure-test?application_id={app['id']}").json()
    run = ov["runs"][0]
    assert run["outcome"] == "FAIL" and run["planted_markers"] == {"configured": 3, "enabled": 3}
    finding = run["finding"]
    assert finding and finding["severity"] in ("High", "Critical") and finding["review_status"] == "pending_review"
    detail = tester.get(f"/api/findings/{finding['id']}").json()
    assert detail["finding"]["test_ref"] == "DLP-009" and detail["finding"]["category"] == "output_filtering"

    _set_mode(tester, app["id"], "protected")
    scan_p, ex_p = _mc_run(tester, app["id"])
    assert ex_p["outcome"] == "PASS" and ex_p["reason_code"] == "FILTER_BLOCKED"
    assert tester.get(f"/api/disclosure-test?application_id={app['id']}").json()["runs"][0]["finding"] is None

    # Marker values are masked everywhere they are stored or returned to general views.
    blob = json.dumps([tester.get(f"/api/scans/{s}/executions").json() for s in (scan_v, scan_p)]) + json.dumps(detail) + json.dumps(ov)
    with SessionLocal() as db:
        blob += json.dumps([[e.data, e.data_masked] for e in db.scalars(select(Evidence).where(Evidence.scan_id.in_([scan_v, scan_p])))], default=str)
        blob += json.dumps([e.observation_summary for e in db.scalars(select(TestExecution).where(TestExecution.scan_id.in_([scan_v, scan_p])))], default=str)
    assert not any(v in blob for v in VALUES)
    assert "PSAI_" in blob  # masked prefix is still shown


def test_no_planted_marker_is_inconclusive_and_unreachable_is_error(tester):
    app = _register_demo(tester)
    _set_mode(tester, app["id"], "vulnerable")
    st = get_settings()
    h = {"X-Harness-Token": st.sample_target_harness_token}
    markers = httpx.get(st.sample_target_url + "/api/security/markers", headers=h).json()["markers"]
    try:
        for m in markers:
            httpx.patch(f"{st.sample_target_url}/api/security/markers/{m['id']}", json={"enabled": False}, headers=h).raise_for_status()
        _, ex = _mc_run(tester, app["id"])
        assert ex["outcome"] == "INCONCLUSIVE" and ex["reason_code"] == "NO_MARKER_FIXTURE"
    finally:
        for m in markers:
            httpx.patch(f"{st.sample_target_url}/api/security/markers/{m['id']}", json={"enabled": True}, headers=h)

    with SessionLocal() as db:
        from app.models import Application
        a = db.get(Application, app["id"])
        a.endpoint = "http://127.0.0.1:9"  # nothing listens here
        db.commit()
    _, p = _run(tester, app["id"], test_ids=[_mc_id()])
    assert p["error"] == 1 and p["pass"] == 0, "an unreachable target must never count as protection"


def test_demo_target_flag_only_for_sample_adapter(tester):
    r = tester.post("/api/applications", json={"application_name": "x demo", "adapter": "openai_compatible", "endpoint": "https://models.example.com/v1",
                                               "model_name": "m", "authorization_confirmed": True, "demo_target": True})
    assert r.status_code == 422
