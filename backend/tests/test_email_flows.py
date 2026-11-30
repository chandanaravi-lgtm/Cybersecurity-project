"""E-mail verification, account-created e-mail, delivery honesty, demo accounts and owner file."""
from __future__ import annotations

import os
import re
import stat
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app.core.config import get_settings
from app.database.session import SessionLocal
from app.models import AuditEvent, OutboxMessage, RegistrationRequest, User
from app.services import demo_accounts

from .conftest import PASSWORDS, login, make_client

NEW = {"name": "Riya Example", "email": "riya@psai-test.example", "password": "Str0ngPassword!"}


def _token(mailbox, to, path="/verify-email"):
    msg = [m for m in mailbox if m["To"] == to][-1]
    return re.search(rf"{path}#token=([\w-]+)", msg.get_body(preferencelist=("plain",)).get_content()).group(1)


def test_account_is_created_only_after_verification(client, mailbox):
    r = client.post("/api/auth/register", json=NEW)
    assert r.status_code == 202
    with SessionLocal() as db:
        assert db.scalar(select(User).where(User.email == NEW["email"])) is None  # no account yet
    assert client.post("/api/auth/login", json={"email": NEW["email"], "password": NEW["password"]}).status_code == 401
    msg = mailbox[-1]
    assert msg["To"] == NEW["email"] and "Confirm your e-mail" in msg["Subject"]
    assert msg.get_body(preferencelist=("html",)) is not None  # branded HTML alternative
    token = _token(mailbox, NEW["email"])
    v = client.post("/api/auth/verify-email", json={"token": token})
    assert v.status_code == 200
    assert client.post("/api/auth/login", json={"email": NEW["email"], "password": NEW["password"]}).status_code == 200
    # Single use.
    again = client.post("/api/auth/verify-email", json={"token": token})
    assert again.status_code == 409 and again.json()["error"]["code"] == "verification_already_used"
    bogus = client.post("/api/auth/verify-email", json={"token": "x" * 43})
    assert bogus.status_code == 400 and bogus.json()["error"]["code"] == "invalid_verification_token"


def test_account_created_email_is_sent_once_with_required_content(client, mailbox):
    client.post("/api/auth/register", json=NEW)
    client.post("/api/auth/verify-email", json={"token": _token(mailbox, NEW["email"])})
    created = [m for m in mailbox if "has been created" in m["Subject"]]
    assert len(created) == 1
    text = created[0].get_body(preferencelist=("plain",)).get_content()
    html = created[0].get_body(preferencelist=("html",)).get_content()
    assert "PromptShield AI" in html and NEW["email"] in text and "http://testserver/login" in text and "never share your password" in text
    with SessionLocal() as db:
        row = db.scalar(select(OutboxMessage).where(OutboxMessage.template == "account_created"))
        assert row.status == "sent" and row.sent_at is not None and row.body == ""


def test_expired_and_superseded_verification_links(client, mailbox):
    client.post("/api/auth/register", json=NEW)
    first = _token(mailbox, NEW["email"])
    r = client.post("/api/auth/resend-verification", json={"email": NEW["email"]})
    assert r.status_code == 202
    second = _token(mailbox, NEW["email"])
    assert first != second
    old = client.post("/api/auth/verify-email", json={"token": first})
    assert old.status_code == 400 and old.json()["error"]["code"] == "verification_superseded"
    with SessionLocal() as db:
        for rec in db.scalars(select(RegistrationRequest)):
            rec.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    exp = client.post("/api/auth/verify-email", json={"token": second})
    assert exp.status_code == 410 and exp.json()["error"]["code"] == "verification_expired"


def test_duplicates_and_enumeration_are_prevented(client, mailbox):
    existing = client.post("/api/auth/register", json={**NEW, "email": "TESTER@promptshield.example"})
    fresh = client.post("/api/auth/register", json=NEW)
    assert existing.status_code == fresh.status_code == 202 and existing.json() == fresh.json()  # same response
    notice = [m for m in mailbox if m["To"] == "tester@promptshield.example"]
    assert len(notice) == 1 and "already exists" in notice[0].get_body(preferencelist=("plain",)).get_content()
    with SessionLocal() as db:
        assert db.scalar(select(User).where(User.email == "tester@promptshield.example")).name == "Demo Security Tester"  # untouched
    # Two pending sign-ups for the same address still produce one account.
    client.post("/api/auth/register", json={**NEW, "name": "Second Try"})
    token = _token(mailbox, NEW["email"])
    assert client.post("/api/auth/verify-email", json={"token": token}).status_code == 200
    with SessionLocal() as db:
        assert len(db.scalars(select(User).where(User.email == NEW["email"])).all()) == 1


def test_verification_resend_is_rate_limited_per_address(client, mailbox):
    for _ in range(5):
        assert client.post("/api/auth/register", json=NEW).status_code == 202
    for _ in range(3):
        assert client.post("/api/auth/resend-verification", json={"email": NEW["email"]}).status_code == 202
    sent = [m for m in mailbox if m["To"] == NEW["email"]]
    assert len(sent) == get_settings().verification_resend_per_hour


def test_delivery_failure_and_missing_configuration_are_recorded_honestly(client, mailbox, monkeypatch, admin):
    s = get_settings()
    monkeypatch.setattr(s, "smtp_port", 9)  # nothing listens here
    client.post("/api/auth/forgot-password", json={"email": "tester@promptshield.example"})
    monkeypatch.setattr(s, "smtp_host", "")
    client.post("/api/auth/forgot-password", json={"email": "reviewer@promptshield.example"})
    log = admin.get("/api/admin/outbox").json()
    statuses = {i["recipient_email"]: (i["status"], i["error"]) for i in log["items"]}
    assert statuses["tester@promptshield.example"][0] == "failed" and "mail server" in statuses["tester@promptshield.example"][1]
    assert statuses["reviewer@promptshield.example"][0] == "not_configured"
    assert mailbox == [] and log["mail"]["configured"] is False
    assert all("body" not in i for i in log["items"])  # links are never stored or exposed


def test_demo_accounts_have_correct_roles_and_hashed_passwords():
    with SessionLocal() as db:
        roles = {u.email: u.role for u in db.scalars(select(User))}
        hashes = [u.password_hash for u in db.scalars(select(User))]
    assert roles == {"admin@promptshield.example": "administrator", "tester@promptshield.example": "security_tester",
                     "reviewer@promptshield.example": "security_reviewer"}
    assert all(h.startswith("$argon2") for h in hashes) and not any(p in "".join(hashes) for p in PASSWORDS.values())


def test_generated_passwords_are_strong_and_rotation_writes_private_file(tmp_path, monkeypatch):
    pw = {demo_accounts.generate_password() for _ in range(20)}
    assert len(pw) == 20 and all(len(p) >= 20 and re.search(r"[A-Z]", p) and re.search(r"[a-z]", p) and re.search(r"\d", p) for p in pw)
    monkeypatch.setattr(get_settings(), "private_dir", tmp_path / "private")
    with SessionLocal() as db:
        path = demo_accounts.rotate_demo_passwords(db)
    text = path.read_text()
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600 and stat.S_IMODE(os.stat(path.parent).st_mode) == 0o700
    for label in ("Administrator", "Security Tester", "Security Reviewer", "http://testserver/login", "Security instructions"):
        assert label in text
    new_admin = re.search(r"admin@promptshield\.example \| `([^`]+)`", text).group(1)
    assert make_client().post("/api/auth/login", json={"email": "admin@promptshield.example", "password": new_admin}).status_code == 200
    assert make_client().post("/api/auth/login", json={"email": "admin@promptshield.example", "password": PASSWORDS["admin"]}).status_code == 401


def test_only_the_verified_owner_can_download_the_account_file(client, mailbox, admin, tester, reviewer):
    assert demo_accounts.account_file().is_file()  # written by the seed
    for who in (admin, tester, reviewer):
        r = who.get("/api/owner/demo-accounts")
        assert r.status_code == 404 and "password" not in r.text.lower()
        assert who.get("/api/auth/me").json()["user"]["is_owner"] is False
    assert make_client().get("/api/owner/demo-accounts").status_code == 401
    # The owner must verify their mailbox first: a pending sign-up grants nothing.
    owner = {"name": "Project Owner", "email": get_settings().owner_email, "password": "OwnerStr0ngPass!"}
    client.post("/api/auth/register", json=owner)
    assert client.post("/api/auth/login", json={"email": owner["email"], "password": owner["password"]}).status_code == 401
    client.post("/api/auth/verify-email", json={"token": _token(mailbox, owner["email"])})
    o = make_client()
    o.post("/api/auth/login", json={"email": owner["email"], "password": owner["password"]})
    assert o.get("/api/auth/me").json()["user"]["is_owner"] is True
    d = o.get("/api/owner/demo-accounts")
    assert d.status_code == 200 and "attachment" in d.headers["content-disposition"] and d.headers["cache-control"] == "no-store"
    assert "admin@promptshield.example" in d.text and "Security Reviewer" in d.text
    with SessionLocal() as db:
        events = [e.event_type for e in db.scalars(select(AuditEvent))]
    assert events.count("owner.demo_accounts_denied") == 3 and "owner.demo_accounts_downloaded" in events
    # The file is outside the repository and outside the public frontend.
    repo = get_settings().frontend_dist.parent.parent
    assert repo not in demo_accounts.account_file().parents


def test_login_page_source_contains_no_demo_credentials():
    root = get_settings().frontend_dist.parent / "src"
    text = "".join(p.read_text(encoding="utf-8") for p in root.rglob("*.ts*") if "test" not in p.parts)
    assert "@promptshield.example" not in text and "Demo2026" not in text
    assert all(p not in text for p in PASSWORDS.values())


def test_ordinary_users_cannot_reach_admin_functionality(tester, reviewer):
    for who in (tester, reviewer):
        assert who.get("/api/users").status_code == 403
        assert who.get("/api/admin/outbox").status_code == 403
        assert who.get("/api/admin/audit-logs").status_code == 403
        assert who.post("/api/users", json={"name": "X", "email": "x@psai-test.example", "password": "Str0ngPassword", "role": "administrator"}).status_code == 403
    assert login("admin").get("/api/users").status_code == 200


def test_reset_link_reaches_registered_address_regardless_of_case(client, mailbox):
    client.post("/api/auth/register", json=NEW)
    client.post("/api/auth/verify-email", json={"token": _token(mailbox, NEW["email"])})
    mailbox.clear()
    r = client.post("/api/auth/forgot-password", json={"email": "  " + NEW["email"].upper()})
    assert r.status_code == 200 and r.json()["email_delivery"]["delivers"] is True
    msgs = [m for m in mailbox if m["To"] == NEW["email"]]
    assert len(msgs) == 1 and "Reset your PromptShield AI password" in msgs[0]["Subject"]
    assert re.search(r"/reset-password#token=[\w-]+", msgs[0].get_body(preferencelist=("plain",)).get_content())
    with SessionLocal() as db:
        row = db.scalars(select(OutboxMessage).where(OutboxMessage.template == "password_reset")).all()[-1]
        assert row.status == "sent" and row.recipient_email == NEW["email"]


def test_test_relay_is_reported_as_captured_not_sent(client, mailbox, monkeypatch, admin):
    monkeypatch.setattr(get_settings(), "mail_test_relay", True)
    status = client.get("/api/auth/mail-status").json()
    assert status == {"mode": "test_relay", "delivers": False, "notice": status["notice"]} and "not delivered" in status["notice"]
    client.post("/api/auth/register", json=NEW)
    with SessionLocal() as db:
        row = db.scalars(select(OutboxMessage).where(OutboxMessage.recipient_email == NEW["email"])).all()[-1]
        assert row.status == "captured" and "not delivered" in row.error
    assert admin.get("/api/admin/outbox").json()["mail"]["mode"] == "test_relay"
    monkeypatch.setattr(get_settings(), "mail_test_relay", False)
    assert client.get("/api/auth/mail-status").json()["mode"] == "smtp"
