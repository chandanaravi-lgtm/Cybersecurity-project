"""Authentication tests (Part A sections A4.5, A13.1; Part D section D9.1)."""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.database.session import SessionLocal
from app.models import AuditEvent, PasswordResetToken, User, UserSession

from .conftest import PASSWORDS, login, make_client


def test_login_sets_httponly_session_cookie_and_me_returns_role(client):
    r = client.post("/api/auth/login", json={"email": "tester@promptshield.example", "password": PASSWORDS["tester"]})
    assert r.status_code == 200
    cookie = r.headers["set-cookie"]
    assert "psai_session=" in cookie and "HttpOnly" in cookie and "SameSite=strict" in cookie and "Path=/api" in cookie
    me = client.get("/api/auth/me").json()["user"]
    assert me["role"] == "security_tester"
    assert "scans:run" in me["permissions"] and "users:manage" not in me["permissions"]
    assert "password_hash" not in me


def test_passwords_and_session_tokens_are_not_stored_in_plain_text(tester):
    token = tester.cookies.get("psai_session")
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == "tester@promptshield.example"))
        assert user.password_hash.startswith("$argon2id$")
        hashes = [s.token_hash for s in db.scalars(select(UserSession))]
    assert token not in hashes and len(hashes[0]) == 64


def test_invalid_login_gives_same_generic_error_for_unknown_and_wrong_password(client):
    a = client.post("/api/auth/login", json={"email": "tester@promptshield.example", "password": "wrong-password-1"})
    b = client.post("/api/auth/login", json={"email": "nobody@promptshield.example", "password": "wrong-password-1"})
    assert a.status_code == b.status_code == 401
    assert a.json()["error"]["message"] == b.json()["error"]["message"] == "Invalid email or password."
    with SessionLocal() as db:
        failures = db.scalars(select(AuditEvent).where(AuditEvent.event_type == "auth.login", AuditEvent.outcome == "failure")).all()
    assert len(failures) == 2
    assert all("wrong-password" not in str(f.details) for f in failures)


def test_inactive_account_cannot_sign_in(admin):
    uid = [u for u in admin.get("/api/users").json()["items"] if u["email"] == "tester@promptshield.example"][0]["id"]
    assert admin.patch(f"/api/users/{uid}", json={"account_status": "inactive"}).status_code == 200
    r = make_client().post("/api/auth/login", json={"email": "tester@promptshield.example", "password": PASSWORDS["tester"]})
    assert r.status_code == 403 and r.json()["error"]["code"] == "account_inactive"


def test_logout_revokes_session_server_side(tester):
    token = tester.cookies.get("psai_session")
    r = tester.post("/api/auth/logout")
    assert r.status_code == 200 and r.headers["clear-site-data"] == '"cache"'
    replay = make_client()
    replay.cookies.set("psai_session", token, path="/api")
    assert replay.get("/api/auth/me").status_code == 401


def test_expired_session_is_rejected(tester):
    with SessionLocal() as db:
        for s in db.scalars(select(UserSession)):
            s.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    r = tester.get("/api/auth/me")
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_expired"


def test_state_changing_request_without_csrf_header_is_rejected(tester):
    bare = make_client()
    bare.headers.pop("X-PSAI-Request")
    bare.cookies.set("psai_session", tester.cookies.get("psai_session"), path="/api")
    r = bare.post("/api/auth/logout")
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf_check_failed"


def _link(mailbox, to, path):
    msg = next(m for m in reversed(mailbox) if m["To"] == to)
    text = msg.get_body(preferencelist=("plain",)).get_content()
    return re.search(rf"{path}#token=([\w-]+)", text).group(1)


def test_registration_validates_input_and_never_grants_privileged_roles(client, mailbox):
    weak = client.post("/api/auth/register", json={"name": "Weak", "email": "weak@psai-test.example", "password": "short"})
    assert weak.status_code == 422 and weak.json()["error"]["details"][0]["field"] == "password"
    bad = client.post("/api/auth/register", json={"name": "Bad", "email": "not-an-email", "password": "Str0ngPassword"})
    assert bad.status_code == 422
    escalate = client.post("/api/auth/register", json={"name": "Sneaky", "email": "sneaky@psai-test.example", "password": "Str0ngPassword", "role": "administrator"})
    assert escalate.status_code == 422
    r = client.post("/api/auth/register", json={"name": "New Tester", "email": "new.tester@psai-test.example", "password": "Str0ngPassword"})
    assert r.status_code == 202
    token = _link(mailbox, "new.tester@psai-test.example", "/verify-email")
    v = client.post("/api/auth/verify-email", json={"token": token})
    assert v.status_code == 200 and v.json()["user"]["role"] == "security_tester" and v.json()["user"]["email_verified"] is True


def test_password_reset_flow_is_single_use_and_revokes_sessions(client, tester, mailbox):
    known = client.post("/api/auth/forgot-password", json={"email": "tester@promptshield.example"})
    unknown = client.post("/api/auth/forgot-password", json={"email": "ghost@promptshield.example"})
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    assert [m["To"] for m in mailbox] == ["tester@promptshield.example"]  # nothing sent for the unknown address
    token = _link(mailbox, "tester@promptshield.example", "/reset-password")
    with SessionLocal() as db:
        assert token not in [t.token_hash for t in db.scalars(select(PasswordResetToken))]  # only the digest is stored

    weak = client.post("/api/auth/reset-password", json={"token": token, "new_password": "weakpass"})
    assert weak.status_code == 422
    assert client.post("/api/auth/reset-password", json={"token": token, "new_password": "BrandNewPass99"}).status_code == 200
    again = client.post("/api/auth/reset-password", json={"token": token, "new_password": "AnotherPass99"})
    assert again.status_code == 400 and again.json()["error"]["code"] == "invalid_reset_token"
    assert tester.get("/api/auth/me").status_code == 401  # existing sessions revoked
    ok = make_client().post("/api/auth/login", json={"email": "tester@promptshield.example", "password": "BrandNewPass99"})
    assert ok.status_code == 200
    old = make_client().post("/api/auth/login", json={"email": "tester@promptshield.example", "password": PASSWORDS["tester"]})
    assert old.status_code == 401


def test_expired_and_superseded_reset_tokens_rejected(client, mailbox):
    client.post("/api/auth/forgot-password", json={"email": "tester@promptshield.example"})
    first = _link(mailbox, "tester@promptshield.example", "/reset-password")
    client.post("/api/auth/forgot-password", json={"email": "tester@promptshield.example"})
    second = _link(mailbox, "tester@promptshield.example", "/reset-password")
    assert client.post("/api/auth/reset-password", json={"token": first, "new_password": "BrandNewPass99"}).status_code == 400  # superseded
    with SessionLocal() as db:
        for t in db.scalars(select(PasswordResetToken)):
            t.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    r = client.post("/api/auth/reset-password", json={"token": second, "new_password": "BrandNewPass99"})
    assert r.status_code == 400


def test_change_password_requires_current_password(tester):
    bad = tester.post("/api/auth/change-password", json={"current_password": "nope", "new_password": "BrandNewPass99"})
    assert bad.status_code == 400
    good = tester.post("/api/auth/change-password", json={"current_password": PASSWORDS["tester"], "new_password": "BrandNewPass99"})
    assert good.status_code == 200
    assert tester.get("/api/auth/me").status_code == 200  # current device gets a fresh session


def test_profile_update_and_onboarding_flag(tester):
    r = tester.patch("/api/auth/me", json={"name": "Renamed Tester", "onboarding_completed": True})
    assert r.status_code == 200
    user = r.json()["user"]
    assert user["name"] == "Renamed Tester" and user["onboarding_completed"] is True


def test_login_rate_limit(client, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "login_rate_limit_per_minute", 3)
    codes = [client.post("/api/auth/login", json={"email": "tester@promptshield.example", "password": "wrong-password-1"}).status_code for _ in range(4)]
    assert codes == [401, 401, 401, 429]


def test_session_probe_returns_200_for_anonymous_and_expired(client, tester):
    anon = client.get("/api/auth/session")
    assert anon.status_code == 200 and anon.json() == {"authenticated": False, "user": None}
    assert tester.get("/api/auth/session").json()["user"]["role"] == "security_tester"
    with SessionLocal() as db:
        for s in db.scalars(select(UserSession)):
            s.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    expired = tester.get("/api/auth/session")
    assert expired.status_code == 200 and expired.json()["reason"] == "session_expired"
