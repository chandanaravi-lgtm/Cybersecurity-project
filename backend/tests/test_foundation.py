"""Phase 1 foundation tests: migrations, health/readiness, middleware and error model."""
from __future__ import annotations

import os
import sqlite3
import tempfile

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import create_engine

from app.database.session import Base

from .conftest import alembic_config


def test_migrations_run_from_clean_database_and_match_models():
    path = os.path.join(tempfile.mkdtemp(), "fresh.db")
    old = os.environ["DATABASE_URL"]
    os.environ["DATABASE_URL"] = f"sqlite:///{path}"
    from app.core.config import get_settings

    get_settings.cache_clear()
    try:
        command.upgrade(alembic_config(), "head")
        tables = {r[0] for r in sqlite3.connect(path).execute("select name from sqlite_master where type='table'")}
        for required in ("users", "applications", "test_categories", "test_cases", "scans", "test_executions", "vulnerability_findings",
                         "review_records", "documents", "canary_markers", "scan_logs", "benchmark_records", "remediation_records", "evidence", "audit_events"):
            assert required in tables
        eng = create_engine(f"sqlite:///{path}")
        with eng.connect() as conn:
            diff = compare_metadata(MigrationContext.configure(conn), Base.metadata)
        assert diff == [], f"models and migrations differ: {diff}"
        command.downgrade(alembic_config(), "base")
        command.upgrade(alembic_config(), "head")
    finally:
        os.environ["DATABASE_URL"] = old
        get_settings.cache_clear()


def test_liveness(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


def test_readiness_reports_components_honestly(client, monkeypatch):
    r = client.get("/api/health/ready")
    body = r.json()
    assert body["components"]["database"] == "ok"
    assert body["components"]["sample_target"] == "ok"
    assert body["components"]["scan_worker"] == "ok"
    assert "sqlite" not in r.text.lower()
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "sample_target_url", "http://127.0.0.1:9")  # nothing listens here
    down = client.get("/api/health/ready").json()
    assert down["components"]["sample_target"] == "unavailable"  # reported, not hidden


def test_api_responses_are_not_cacheable_and_have_security_headers(client):
    r = client.get("/api/health")
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["x-content-type-options"] == "nosniff"
    assert r.headers["x-frame-options"] == "DENY"
    assert r.headers["x-request-id"]


def test_consistent_error_format(client):
    r = client.get("/api/auth/me")
    assert r.status_code == 401
    err = r.json()["error"]
    assert set(err) == {"code", "message", "details", "request_id"}
    assert err["code"] == "not_authenticated"


def test_validation_errors_list_fields(client):
    r = client.post("/api/auth/login", json={"email": "not-an-email", "password": "x"})
    assert r.status_code == 422
    fields = [d["field"] for d in r.json()["error"]["details"]]
    assert "email" in fields


def test_oversized_request_rejected(client):
    r = client.post("/api/auth/login", content=b"x" * 1_100_000, headers={"Content-Type": "application/json"})
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "payload_too_large"
