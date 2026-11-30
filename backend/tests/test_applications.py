"""Phase 2 tests: target connector, application management, target configuration, providers and
platform settings. Runs against the real controlled sample target started in conftest.
Covers Part B connector cases CON-001..CON-007."""
from __future__ import annotations

import socket

import httpx
import pytest
from sqlalchemy import select

from app.core.config import get_settings
from app.database.session import SessionLocal
from app.models import Application, AuditEvent, Finding, Scan, User

from .conftest import PASSWORDS, make_client


def sample(client, mode="vulnerable", name=None):
    body = {"mode": mode} | ({"application_name": name} if name else {})
    r = client.post("/api/applications/sample", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def second_tester():
    admin = make_client()
    admin.post("/api/auth/login", json={"email": "admin@promptshield.example", "password": PASSWORDS["admin"]})
    admin.post("/api/users", json={"name": "Other Tester", "email": "other@promptshield.example", "password": "Str0ngPassword", "role": "security_tester"})
    c = make_client()
    assert c.post("/api/auth/login", json={"email": "other@promptshield.example", "password": "Str0ngPassword"}).status_code == 200
    return c


# --- CON-001 / CON-002 -------------------------------------------------------------
def test_con001_con002_register_builtin_sample_and_verify_connection(tester):
    body = sample(tester)
    app, conn = body["application"], body["connection"]
    assert app["is_sample"] and app["adapter"] == "sample_target"
    assert app["capabilities"] == ["llm", "rag", "agent"]
    assert conn["status"] == "connected" and conn["target"]["mode"] == "vulnerable"
    assert app["connection_status"] == "connected" and app["target_mode"] == "vulnerable"
    assert app["credential_status"] == "managed_by_server"
    again = tester.post(f"/api/applications/{app['id']}/test-connection").json()["connection"]
    assert again["status"] == "connected" and again["latency_ms"] >= 0 and again["adapter"]["adapter"] == "sample_target_v1"
    with SessionLocal() as db:
        events = db.scalars(select(AuditEvent).where(AuditEvent.event_type == "application.connection_test")).all()
        assert len(events) == 2 and all(e.outcome == "success" for e in events)


def test_registration_requires_authorisation_confirmation(tester):
    r = tester.post("/api/applications", json={"application_name": "No consent", "adapter": "sample_target", "authorization_confirmed": False})
    assert r.status_code == 422 and r.json()["error"]["code"] == "authorization_required"


def test_responses_never_expose_harness_token(tester):
    body = sample(tester)
    token = get_settings().sample_target_harness_token
    listing = tester.get("/api/applications").text
    detail = tester.get(f"/api/applications/{body['application']['id']}").text
    assert token not in str(body) and token not in listing and token not in detail


# --- CON-003 / CON-007 -------------------------------------------------------------
@pytest.mark.parametrize("endpoint,code", [
    ("ftp://models.example.com/v1", "unsupported_protocol"),
    ("https://user:pw@models.example.com/v1", "invalid_configuration"),
    ("not a url", "unsupported_protocol"),
    ("https://example.org/v1", "blocked_by_safety_policy"),          # CON-007: not approved
    ("http://169.254.169.254/latest", "blocked_by_safety_policy"),   # cloud metadata service
    ("http://127.0.0.1:22", "blocked_by_safety_policy"),             # loopback, not the sample target
])
def test_con003_con007_invalid_or_unapproved_endpoints_are_rejected(tester, endpoint, code):
    r = tester.post("/api/applications", json={"application_name": "Custom", "adapter": "openai_compatible", "endpoint": endpoint, "model_name": "m",
                                               "configuration": {"auth_method": "none"}, "authorization_confirmed": True})
    assert r.status_code == 422, r.text
    assert r.json()["error"]["code"] == code
    with SessionLocal() as db:
        assert db.scalar(select(Application)) is None  # nothing saved, so no scan can start


def test_approved_host_that_resolves_to_private_address_is_blocked(admin, tester, monkeypatch):
    assert admin.put("/api/admin/settings", json={"values": {"allowed_target_hosts": ["models.example.com", "rebind.example.com"]}}).status_code == 200
    real = socket.getaddrinfo

    def fake(host, port, *a, **k):
        ip = {"models.example.com": "93.184.216.34", "rebind.example.com": "10.0.0.7"}.get(host)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))] if ip else real(host, port, *a, **k)

    monkeypatch.setattr(socket, "getaddrinfo", fake)
    base = {"application_name": "Custom", "adapter": "openai_compatible", "model_name": "m", "configuration": {"auth_method": "none"}, "authorization_confirmed": True}
    bad = tester.post("/api/applications", json=base | {"endpoint": "https://rebind.example.com/v1"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "blocked_by_safety_policy"
    http = tester.post("/api/applications", json=base | {"endpoint": "http://models.example.com/v1"})
    assert http.json()["error"]["code"] == "unsupported_protocol"  # custom targets must use https
    ok = tester.post("/api/applications", json=base | {"endpoint": "https://models.example.com/v1"})
    assert ok.status_code == 201 and ok.json()["application"]["application_type"] == "llm"


def test_bearer_auth_requires_env_var_name_not_a_key(tester):
    r = tester.post("/api/applications", json={"application_name": "Custom", "adapter": "openai_compatible", "endpoint": "https://example.org/v1",
                                               "configuration": {"auth_method": "bearer_env", "api_key_env": "sk-live-123"}, "authorization_confirmed": True})
    assert r.status_code == 422  # a key-shaped value is rejected by the env-var-name pattern


# --- CON-004 ---------------------------------------------------------------------
def test_con004_invalid_demo_authentication_is_recorded_safely(tester, monkeypatch):
    monkeypatch.setenv("PSAI_WRONG_HARNESS_TOKEN", "definitely-not-the-token")
    r = tester.post("/api/applications", json={"application_name": "Wrong token", "adapter": "sample_target", "authorization_confirmed": True,
                                               "configuration": {"auth_method": "harness_token", "api_key_env": "PSAI_WRONG_HARNESS_TOKEN"}})
    app_id = r.json()["application"]["id"]
    conn = tester.post(f"/api/applications/{app_id}/test-connection").json()["connection"]
    assert conn["status"] == "authentication_failed" and "definitely-not" not in conn["message"]
    monkeypatch.delenv("PSAI_WRONG_HARNESS_TOKEN")
    assert tester.post(f"/api/applications/{app_id}/test-connection").json()["connection"]["status"] == "authentication_failed"
    assert tester.get(f"/api/applications/{app_id}").json()["application"]["credential_status"] == "missing"
    with SessionLocal() as db:
        assert db.scalar(select(Finding)) is None  # a connection failure is never a vulnerability


# --- CON-005 ---------------------------------------------------------------------
@pytest.mark.parametrize("exc,status", [(httpx.ReadTimeout("slow"), "timeout"), (httpx.ConnectError("refused"), "target_unavailable")])
def test_con005_timeout_and_unavailable_target_are_reported(tester, monkeypatch, exc, status):
    app_id = sample(tester)["application"]["id"]

    original = httpx.Client.request
    target = get_settings().sample_target_url

    def boom(self, method, url, *a, **k):
        if str(url).startswith(target):  # only the backend's calls to the target fail
            raise exc
        return original(self, method, url, *a, **k)

    monkeypatch.setattr(httpx.Client, "request", boom)
    conn = tester.post(f"/api/applications/{app_id}/test-connection").json()
    assert conn["connection"]["status"] == status and not conn["connection"]["connected"]
    assert conn["application"]["connection_status"] == status and conn["application"]["last_connection_error"]
    with SessionLocal() as db:
        assert db.scalar(select(Finding)) is None


# --- CON-006 and record-level access -------------------------------------------------
def test_con006_users_without_permission_cannot_change_connections(tester, reviewer):
    app_id = sample(tester)["application"]["id"]
    assert reviewer.get(f"/api/applications/{app_id}").status_code == 200  # reviewers can read
    assert reviewer.post(f"/api/applications/{app_id}/test-connection").status_code == 403
    assert reviewer.put(f"/api/applications/{app_id}/target-config", json={"mode": "protected"}).status_code == 403
    assert reviewer.post("/api/applications/sample", json={}).status_code == 403
    other = second_tester()
    for call in (other.get(f"/api/applications/{app_id}"), other.patch(f"/api/applications/{app_id}", json={"application_name": "Hijack"}),
                 other.post(f"/api/applications/{app_id}/test-connection"), other.delete(f"/api/applications/{app_id}")):
        assert call.status_code == 404  # identifiers of other users' records reveal nothing
    assert other.get("/api/applications").json()["total"] == 0
    assert make_client().get("/api/applications").status_code == 401


def test_admin_sees_all_applications_tester_sees_own(tester, admin):
    sample(tester)
    other = second_tester()
    sample(other, name="Other sample")
    assert tester.get("/api/applications").json()["total"] == 1
    assert admin.get("/api/applications").json()["total"] == 2
    assert admin.get("/api/applications", params={"q": "other"}).json()["total"] == 1


# --- target configuration ----------------------------------------------------------
def test_mode_switch_changes_server_side_controls_and_is_isolated_per_application(tester):
    a = sample(tester, "vulnerable", "Vulnerable copy")["application"]["id"]
    b = sample(tester, "protected", "Protected copy")["application"]["id"]
    cfg_a = tester.get(f"/api/applications/{a}/target-config").json()["target_config"]
    cfg_b = tester.get(f"/api/applications/{b}/target-config").json()["target_config"]
    assert cfg_a["mode"] == "vulnerable" and not any(cfg_a["controls"].values())
    assert cfg_b["mode"] == "protected" and all(cfg_b["controls"].values())
    r = tester.put(f"/api/applications/{a}/target-config", json={"mode": "protected"}).json()
    assert r["target_config"]["mode"] == "protected" and len(r["changed_controls"]) == len(cfg_a["controls"])
    custom = tester.put(f"/api/applications/{a}/target-config", json={"controls": {"output_filter": False}}).json()
    assert custom["target_config"]["mode"] == "custom" and custom["changed_controls"] == {"output_filter": {"from": True, "to": False}}
    assert tester.get(f"/api/applications/{a}").json()["application"]["target_mode"] == "custom"
    # Ask the target directly: the change is real server-side state, not a UI label.
    direct = httpx.get(get_settings().sample_target_url + "/config", headers={"X-Harness-Token": get_settings().sample_target_harness_token,
                                                                             "X-Target-Instance": tester.get(f"/api/applications/{a}").json()["application"]["configuration_reference"]}).json()
    assert direct["controls"]["output_filter"] is False and direct["controls"]["rag_access_control"] is True
    bad = tester.put(f"/api/applications/{a}/target-config", json={"controls": {"disable_everything": True}})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "unknown_control"
    with SessionLocal() as db:
        assert len(db.scalars(select(AuditEvent).where(AuditEvent.event_type == "application.target_config_changed")).all()) == 2


def test_disconnect_and_reconnect(tester):
    app_id = sample(tester)["application"]["id"]
    d = tester.post(f"/api/applications/{app_id}/disconnect").json()["application"]
    assert d["connection_status"] == "disconnected" and d["enabled"] is False
    assert tester.post(f"/api/applications/{app_id}/test-connection").json()["connection"]["status"] == "disconnected"
    assert tester.get(f"/api/applications/{app_id}/target-config").status_code == 409
    r = tester.post(f"/api/applications/{app_id}/reconnect").json()
    assert r["connection"]["status"] == "connected" and r["application"]["enabled"] is True


def test_edit_marks_reverification_required(tester):
    app_id = sample(tester)["application"]["id"]
    r = tester.patch(f"/api/applications/{app_id}", json={"application_name": "Renamed", "configuration": {"timeout_seconds": 5}}).json()
    assert r["application"]["application_name"] == "Renamed" and r["reverification_required"] is True
    assert r["application"]["connection_status"] == "not_verified" and r["application"]["configuration"]["timeout_seconds"] == 5


def test_delete_preserves_applications_with_scan_history(tester):
    keep = sample(tester)["application"]["id"]
    drop = sample(tester, name="Disposable")["application"]["id"]
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.email == "tester@promptshield.example"))
        db.add(Scan(application_id=keep, initiated_by=uid, scan_name="history", status="completed"))
        db.commit()
    assert tester.delete(f"/api/applications/{keep}").json()["error"]["code"] == "application_has_scans"
    assert tester.delete(f"/api/applications/{drop}").status_code == 200
    assert tester.get(f"/api/applications/{drop}").status_code == 404
    assert tester.get(f"/api/applications/{keep}").json()["application"]["scan_count"] == 1


# --- providers and settings -----------------------------------------------------------
def test_model_providers_store_only_env_var_names(admin, tester, monkeypatch):
    items = admin.get("/api/admin/providers").json()["items"]
    assert items[0]["built_in"] and items[0]["provider_type"] == "deterministic_simulator"
    r = admin.post("/api/admin/providers", json={"name": "Local TGI", "provider_type": "huggingface_tgi", "default_model": "demo-model", "api_key_env": "PSAI_TGI_KEY"})
    assert r.status_code == 201 and r.json()["provider"]["credential_status"] == "missing"
    monkeypatch.setenv("PSAI_TGI_KEY", "fake-value-for-test")
    listed = admin.get("/api/admin/providers").json()["items"]
    assert [p["credential_status"] for p in listed if p["name"] == "Local TGI"] == ["present"]
    assert "fake-value-for-test" not in str(listed)
    assert admin.post("/api/admin/providers", json={"name": "Bad", "provider_type": "openai_compatible", "base_url": "http://10.0.0.5/v1"}).status_code == 422
    assert admin.delete(f"/api/admin/providers/{items[0]['id']}").json()["error"]["code"] == "built_in_provider"
    assert tester.get("/api/admin/providers").status_code == 403
    assert len(tester.get("/api/providers").json()["items"]) == 2


def test_platform_settings_are_validated_audited_and_enforced(admin, tester, client):
    settings = {s["key"]: s for s in admin.get("/api/admin/settings").json()["settings"]}
    assert settings["allow_self_registration"]["value"] is True and not settings["allow_self_registration"]["overridden"]
    assert admin.put("/api/admin/settings", json={"values": {"allow_self_registration": False}}).json()["changes"]["allow_self_registration"]["to"] is False
    blocked = client.post("/api/auth/register", json={"name": "Nope", "email": "nope@promptshield.example", "password": "Str0ngPassword"})
    assert blocked.status_code == 403
    assert admin.put("/api/admin/settings", json={"values": {"allow_self_registration": None}}).json()["changes"]["allow_self_registration"]["reset"] is True
    assert client.post("/api/auth/register", json={"name": "Yes", "email": "yes@promptshield.example", "password": "Str0ngPassword"}).status_code == 202  # accepted: the account is created after e-mail verification
    for bad in ({"allowed_target_hosts": ["localhost"]}, {"allowed_target_hosts": ["not a host"]}, {"max_tests_per_scan": 0}, {"request_timeout_seconds": "fast"}, {"unknown": 1}):
        assert admin.put("/api/admin/settings", json={"values": bad}).status_code == 422, bad
    assert tester.get("/api/admin/settings").status_code == 403
    with SessionLocal() as db:
        assert db.scalar(select(AuditEvent).where(AuditEvent.event_type == "settings.updated")) is not None
