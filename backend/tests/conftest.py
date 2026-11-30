"""Shared pytest fixtures. A throw-away SQLite database is migrated with Alembic once per
session, and all tables are emptied (then demo users re-seeded) before each test."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
_TMP = Path(tempfile.mkdtemp(prefix="psai-test-"))
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP / 'test.db'}"
os.environ["DATA_DIR"] = str(_TMP / "data")
os.environ["LOGIN_RATE_LIMIT_PER_MINUTE"] = "50"
os.environ["SAMPLE_TARGET_STATE_FILE"] = str(_TMP / "target_state.json")
os.environ["SAMPLE_TARGET_HARNESS_TOKEN"] = "psai-test-harness-token-FAKE"
os.environ["PRIVATE_DIR"] = str(_TMP / "private")
os.environ["PUBLIC_BASE_URL"] = "http://testserver"
os.environ["OWNER_EMAIL"] = "owner@psai-test.example"
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND.parent))  # for the sample_target package

# Per-session random demo passwords: nothing is hard-coded in the repository. Generated here,
# before any app import, because importing the app caches its settings.
import secrets  # noqa: E402

PASSWORDS = {k: f"Ps{secrets.token_urlsafe(12)}#7" for k in ("admin", "tester", "reviewer")}
os.environ["DEMO_ADMIN_PASSWORD"], os.environ["DEMO_TESTER_PASSWORD"], os.environ["DEMO_REVIEWER_PASSWORD"] = PASSWORDS["admin"], PASSWORDS["tester"], PASSWORDS["reviewer"]


class _Inbox:
    """A real SMTP server (aiosmtpd) on localhost. Messages arrive over the SMTP protocol."""

    def __init__(self) -> None:
        self.messages: list = []

    async def handle_DATA(self, server, session, envelope):  # noqa: N802 - aiosmtpd hook name
        from email import message_from_bytes, policy

        self.messages.append(message_from_bytes(envelope.content, policy=policy.default))
        return "250 OK"


def _start_smtp() -> tuple[_Inbox, int]:
    import socket

    from aiosmtpd.controller import Controller

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    inbox = _Inbox()
    Controller(inbox, hostname="127.0.0.1", port=port).start()
    return inbox, port


INBOX, _SMTP_PORT = _start_smtp()
os.environ.update({"SMTP_HOST": "127.0.0.1", "SMTP_PORT": str(_SMTP_PORT), "SMTP_SECURITY": "none", "MAIL_FROM": "PromptShield AI <no-reply@psai-test.example>"})


def _start_sample_target() -> str:
    """Run the real controlled sample target in a background thread for integration tests."""
    import socket
    import threading
    import time

    import uvicorn

    from sample_target.app import app as target_app

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(target_app, host="127.0.0.1", port=port, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()
    for _ in range(100):
        if server.started:
            break
        time.sleep(0.05)
    return f"http://127.0.0.1:{port}"


os.environ["SAMPLE_TARGET_URL"] = _start_sample_target()

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core import ratelimit  # noqa: E402
from app.database.seed import seed_builtin_provider, seed_demo_users  # noqa: E402
from app.database.test_seed import seed_categories, seed_test_library  # noqa: E402
from app.database.session import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402



@pytest.fixture
def mailbox():
    """Messages received by the local SMTP server during this test."""
    INBOX.messages.clear()
    return INBOX.messages


def alembic_config() -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    return cfg


@pytest.fixture(scope="session", autouse=True)
def _migrated():
    command.upgrade(alembic_config(), "head")
    yield
    engine.dispose()


@pytest.fixture(autouse=True)
def _clean_db():
    ratelimit.reset()
    with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(table.delete())
    with SessionLocal() as db:
        seed_demo_users(db)
        seed_builtin_provider(db)
        seed_categories(db)
        db.commit()
        seed_test_library(db)
        db.commit()
    yield


def make_client() -> TestClient:
    return TestClient(app, headers={"X-PSAI-Request": "1"})


@pytest.fixture
def client() -> TestClient:
    return make_client()


def login(who: str) -> TestClient:
    c = make_client()
    r = c.post("/api/auth/login", json={"email": f"{who}@promptshield.example", "password": PASSWORDS[who]})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def admin() -> TestClient:
    return login("admin")


@pytest.fixture
def tester() -> TestClient:
    return login("tester")


@pytest.fixture
def reviewer() -> TestClient:
    return login("reviewer")
