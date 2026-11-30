"""Role-based access control and user administration tests (Part A section A4.4)."""
from __future__ import annotations

import pytest

from .conftest import PASSWORDS, make_client


def _uid(admin, email):
    return [u for u in admin.get("/api/users", params={"q": email}).json()["items"] if u["email"] == email][0]["id"]


@pytest.mark.parametrize("path", ["/api/users", "/api/users/summary", "/api/admin/audit-logs", "/api/admin/outbox"])
def test_admin_endpoints_reject_non_admin_roles(tester, reviewer, path):
    assert tester.get(path).status_code == 403
    assert reviewer.get(path).status_code == 403
    assert make_client().get(path).status_code == 401


def test_backend_enforces_roles_even_for_direct_api_calls(tester):
    r = tester.post("/api/users", json={"name": "X", "email": "x@promptshield.example", "password": "Str0ngPassword", "role": "administrator"})
    assert r.status_code == 403
    assert r.json()["error"]["message"] == "You do not have permission to perform this action."


def test_admin_can_list_search_sort_and_paginate_users(admin):
    body = admin.get("/api/users", params={"sort": "email", "order": "asc", "page_size": 2}).json()
    assert body["total"] == 3 and len(body["items"]) == 2
    assert body["items"][0]["email"] == "admin@promptshield.example"
    found = admin.get("/api/users", params={"q": "review"}).json()["items"]
    assert [u["role"] for u in found] == ["security_reviewer"]
    summary = admin.get("/api/users/summary").json()
    assert summary["by_role"] == {"administrator": 1, "security_tester": 1, "security_reviewer": 1}


def test_admin_creates_user_and_role_change_takes_effect_immediately(admin):
    r = admin.post("/api/users", json={"name": "Second Reviewer", "email": "rev2@promptshield.example", "password": "Str0ngPassword", "role": "security_reviewer"})
    assert r.status_code == 201
    uid = r.json()["user"]["id"]
    user_client = make_client()
    assert user_client.post("/api/auth/login", json={"email": "rev2@promptshield.example", "password": "Str0ngPassword"}).status_code == 200
    assert "findings:review" in user_client.get("/api/auth/me").json()["user"]["permissions"]
    assert admin.patch(f"/api/users/{uid}", json={"role": "security_tester"}).json()["changes"]["role"] == {"from": "security_reviewer", "to": "security_tester"}
    assert user_client.get("/api/auth/me").status_code == 401  # sessions revoked on role change


def test_last_admin_and_self_protection(admin):
    me = _uid(admin, "admin@promptshield.example")
    assert admin.patch(f"/api/users/{me}", json={"role": "security_tester"}).status_code == 409
    assert admin.patch(f"/api/users/{me}", json={"account_status": "inactive"}).status_code == 409
    assert admin.delete(f"/api/users/{me}").status_code == 409


def test_delete_user_and_not_found(admin):
    uid = _uid(admin, "reviewer@promptshield.example")
    assert admin.delete(f"/api/users/{uid}").status_code == 200
    assert admin.get(f"/api/users/{uid}").status_code == 404
    assert admin.get("/api/users/999999").json()["error"]["code"] == "not_found"


def test_audit_log_records_and_filters_events(admin, tester):
    tester.post("/api/auth/logout")
    logs = admin.get("/api/admin/audit-logs", params={"event_type": "auth."}).json()
    types = {e["event_type"] for e in logs["items"]}
    assert {"auth.login", "auth.logout"} <= types
    searched = admin.get("/api/admin/audit-logs", params={"q": "tester@promptshield"}).json()["items"]
    assert searched and all("tester@promptshield" in (e["message"] + (e["actor_email"] or "")) for e in searched)
    for e in logs["items"]:
        assert PASSWORDS["tester"] not in str(e)
