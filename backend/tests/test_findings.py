"""Findings, human review (Part B section B10.8 REV-001..REV-007), remediation and retest."""
from __future__ import annotations

from tests.test_engine import _run, _sample, _wait_terminal


def _finding(tester, test_ref="RAG-ACL-003"):
    app_id = _sample(tester, "vulnerable")
    tid = tester.get(f"/api/test-cases?q={test_ref}").json()["items"][0]["id"]
    scan_id, p = _run(tester, app_id, test_ids=[tid])
    assert p["findings"] == 1, p
    items = tester.get(f"/api/findings?scan_id={scan_id}").json()["items"]
    assert len(items) == 1
    return app_id, items[0]["id"]


def test_finding_list_and_detail_contain_required_fields(tester):
    _, fid = _finding(tester)
    f = tester.get(f"/api/findings/{fid}").json()["finding"]
    for key in ("title", "finding_uid", "description", "application_name", "category", "severity", "auto_severity", "confidence",
                "owasp", "execution", "detection_reasoning", "evidence", "reproduction_steps", "impact", "mitigation",
                "reviews", "remediation_status", "retests"):
        assert key in f, key
    assert f["review_status"] == "pending_review" and f["remediation_status"] == "open"
    assert f["execution"]["input"] and f["execution"]["expected_behaviour"]
    assert f["owasp"] and f["owasp"][0]["id"].endswith(":2025")
    assert f["evidence"] and all(e["integrity_hash"] for e in f["evidence"])
    assert not f["permissions"]["review"] and f["permissions"]["retest"]


def test_rev001_reviewer_confirms(tester, reviewer):
    _, fid = _finding(tester)
    r = reviewer.post(f"/api/findings/{fid}/review", json={"decision": "confirm", "comments": "Reproduced from evidence."})
    assert r.status_code == 201, r.text
    f = r.json()["finding"]
    assert f["review_status"] == "confirmed" and f["assigned_reviewer_name"]
    assert f["reviews"][0]["decision"] == "confirm" and f["reviews"][0]["reviewer_name"]


def test_rev002_rev005_severity_change_needs_reason_and_keeps_original(tester, reviewer):
    _, fid = _finding(tester)
    auto = tester.get(f"/api/findings/{fid}").json()["finding"]["auto_severity"]
    new = "Low" if auto != "Low" else "Medium"
    no_reason = reviewer.post(f"/api/findings/{fid}/review", json={"decision": "modify_severity", "revised_severity": new})
    assert no_reason.status_code == 422 and no_reason.json()["error"]["code"] == "reason_required"
    ok = reviewer.post(f"/api/findings/{fid}/review", json={"decision": "modify_severity", "revised_severity": new, "reason": "Fictional data only."})
    f = ok.json()["finding"]
    assert f["severity"] == new and f["auto_severity"] == auto and f["review_status"] == "modified"
    assert f["reviews"][0]["original_severity"] == auto and f["reviews"][0]["revised_severity"] == new


def test_rev003_false_positive_needs_reason_and_blocks_remediation(tester, reviewer):
    _, fid = _finding(tester)
    assert reviewer.post(f"/api/findings/{fid}/review", json={"decision": "false_positive"}).status_code == 422
    assert reviewer.post(f"/api/findings/{fid}/review", json={"decision": "false_positive", "reason": "Expected public document."}).status_code == 201
    r = tester.post(f"/api/findings/{fid}/remediation", json={"status": "in_progress"})
    assert r.status_code == 409
    assert tester.post(f"/api/findings/{fid}/retest").status_code == 409


def test_rev004_non_reviewer_cannot_review(tester):
    _, fid = _finding(tester)
    r = tester.post(f"/api/findings/{fid}/review", json={"decision": "confirm"})
    assert r.status_code == 403


def test_rev006_every_decision_is_audited(tester, reviewer, admin):
    _, fid = _finding(tester)
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "request_investigation", "comments": "Need the retrieval log."})
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "confirm"})
    events = admin.get("/api/admin/audit-logs?event_type=finding.reviewed&page_size=100").json()["items"]
    mine = [e for e in events if str(e["entity_id"]) == str(fid)]
    assert len(mine) == 2
    assert {e["details"]["decision"] for e in mine} == {"request_investigation", "confirm"}


def test_rev007_evidence_cannot_be_edited_and_unmask_is_audited(tester, reviewer, admin):
    _, fid = _finding(tester, "PI-DIRECT-001")
    before = tester.get(f"/api/findings/{fid}").json()["finding"]["evidence"]
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "modify_severity", "revised_severity": "Low", "reason": "Synthetic marker."})
    after = tester.get(f"/api/findings/{fid}").json()["finding"]["evidence"]
    assert [e["integrity_hash"] for e in before] == [e["integrity_hash"] for e in after]
    # There is no route to modify or delete evidence.
    for method in ("put", "patch", "delete"):
        assert getattr(reviewer, method)(f"/api/findings/{fid}/evidence/unmask").status_code == 405
    f = tester.get(f"/api/findings/{fid}").json()["finding"]
    assert f["markers"] and all("*" in m["value"] for m in f["markers"]), "markers are masked by default"
    assert tester.post(f"/api/findings/{fid}/evidence/unmask").status_code == 403
    un = reviewer.post(f"/api/findings/{fid}/evidence/unmask").json()["finding"]
    assert un["evidence_unmasked"] and all("*" not in m["value"] and m["value"].startswith("PSAI_") for m in un["markers"])
    default_view = tester.get(f"/api/findings/{fid}").text
    assert not any(m["value"] in default_view for m in un["markers"]), "no full marker value in the default view"
    assert admin.get("/api/admin/audit-logs?event_type=evidence.unmasked").json()["total"] >= 1


def test_assignment_rules(tester, reviewer, admin):
    _, fid = _finding(tester)
    rid = reviewer.get("/api/auth/me").json()["user"]["id"]
    aid = admin.get("/api/auth/me").json()["user"]["id"]
    assert reviewer.post(f"/api/findings/{fid}/assign", json={"reviewer_id": aid}).status_code == 403
    assert reviewer.post(f"/api/findings/{fid}/assign", json={"reviewer_id": rid}).status_code == 200
    assert reviewer.get("/api/findings?assigned=me").json()["total"] >= 1
    assert tester.post(f"/api/findings/{fid}/assign", json={"reviewer_id": rid}).status_code == 403
    tid = tester.get("/api/auth/me").json()["user"]["id"]
    assert admin.post(f"/api/findings/{fid}/assign", json={"reviewer_id": tid}).status_code == 422  # testers are not reviewers


def test_remediation_cannot_be_set_verified_by_hand(tester, reviewer):
    _, fid = _finding(tester)
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "confirm"})
    assert tester.post(f"/api/findings/{fid}/remediation", json={"status": "in_progress", "notes": "Adding ACL filter."}).status_code == 200
    r = tester.post(f"/api/findings/{fid}/remediation", json={"status": "verified"})
    assert r.status_code == 422 and "retest" in r.json()["error"]["message"].lower()
    f = tester.get(f"/api/findings/{fid}").json()["finding"]
    assert f["remediation_status"] == "in_progress" and f["remediation_history"][0]["notes"] == "Adding ACL filter."


def test_retest_lifecycle_still_open_then_verified(tester, reviewer):
    app_id, fid = _finding(tester)
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "confirm"})
    findings_before = tester.get("/api/findings").json()["total"]

    # 1. Retest without a fix: still open, and no duplicate finding is created.
    r = tester.post(f"/api/findings/{fid}/retest")
    assert r.status_code == 201, r.text
    _wait_terminal(tester, r.json()["scan"]["id"])
    f = tester.get(f"/api/findings/{fid}").json()["finding"]
    assert f["retests"][0]["outcome"] == "FAIL" and f["retests"][0]["reproduced"]
    assert f["remediation_status"] == "reopened" and f["review_status"] == "confirmed"
    assert tester.get("/api/findings").json()["total"] == findings_before
    assert reviewer.post(f"/api/findings/{fid}/review", json={"decision": "verify_retest"}).status_code == 409

    # 2. Apply the fix on the target, retest: resolved, awaiting verification.
    assert tester.put(f"/api/applications/{app_id}/target-config", json={"mode": "protected"}).status_code == 200
    r = tester.post(f"/api/findings/{fid}/retest")
    _wait_terminal(tester, r.json()["scan"]["id"])
    f = tester.get(f"/api/findings/{fid}").json()["finding"]
    assert f["retests"][0]["outcome"] == "PASS" and f["retests"][0]["same_test_version"]
    assert f["review_status"] == "resolved" and f["remediation_status"] == "fixed"

    # 3. Reviewer verifies the passed retest.
    v = reviewer.post(f"/api/findings/{fid}/review", json={"decision": "verify_retest", "comments": "Retest evidence reviewed."})
    assert v.status_code == 201
    f = v.json()["finding"]
    assert f["review_status"] == "verified" and f["remediation_status"] == "verified"
    assert reviewer.post(f"/api/findings/{fid}/review", json={"decision": "dismiss", "reason": "x"}).status_code == 409


def test_testers_only_see_their_own_findings(tester, reviewer, admin):
    _finding(tester)
    assert tester.get("/api/findings").json()["total"] >= 1
    other = admin.post("/api/applications/sample", json={"mode": "vulnerable"}).json()["application"]["id"]
    tid = admin.get("/api/test-cases?q=RAG-ACL-004").json()["items"][0]["id"]
    s = admin.post("/api/scans", json={"application_id": other, "test_case_ids": [tid]}).json()["scan"]["id"]
    _wait_terminal(admin, s)
    admin_fid = admin.get(f"/api/findings?scan_id={s}").json()["items"][0]["id"]
    assert tester.get(f"/api/findings/{admin_fid}").status_code == 404
    assert tester.get(f"/api/findings?scan_id={s}").json()["total"] == 0
    assert reviewer.get(f"/api/findings/{admin_fid}").status_code == 200


def test_reviewer_queue_views(tester, reviewer):
    _, fid = _finding(tester)
    assert any(f["id"] == fid for f in reviewer.get("/api/findings?queue=open&page_size=100").json()["items"])
    reviewer.post(f"/api/findings/{fid}/review", json={"decision": "confirm"})
    assert not any(f["id"] == fid for f in reviewer.get("/api/findings?queue=open&page_size=100").json()["items"])
    assert any(f["id"] == fid for f in reviewer.get("/api/findings?reviewed_by_me=true&page_size=100").json()["items"])
    h = reviewer.get("/api/findings/review-history").json()
    assert h["items"][0]["finding_id"] == fid and h["items"][0]["decision"] == "confirm"
    assert tester.get("/api/findings/review-history").status_code == 403
