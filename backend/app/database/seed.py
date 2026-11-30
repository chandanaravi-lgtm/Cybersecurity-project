"""Idempotent demonstration seed data.

Creates the three demonstration accounts with random passwords (written only to the private
owner file, see services/demo_accounts.py). It never
creates scans, findings or metrics - those only come from real test execution.

Run:  python -m app.database.seed   (from backend/, after `alembic upgrade head`)
"""
from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..models import ModelProvider
from .test_seed import seed_categories, seed_test_library
from .session import SessionLocal

log = logging.getLogger("promptshield.seed")

from ..services.demo_accounts import rotate_demo_passwords, seed_demo_users


def seed_builtin_provider(db: Session) -> bool:
    if db.scalar(select(ModelProvider).where(ModelProvider.built_in.is_(True))):
        return False
    db.add(ModelProvider(name="Deterministic sample simulator", provider_type="deterministic_simulator", default_model="psai-sim-1", built_in=True, enabled=True))
    return True


def run() -> None:
    settings = get_settings()
    if not settings.seed_demo_data:
        log.info("SEED_DEMO_DATA is false; nothing seeded.")
        return
    with SessionLocal() as db:
        created = seed_demo_users(db)
        seed_builtin_provider(db)
        cats = seed_categories(db)
        db.commit()
        tests = seed_test_library(db)
        db.commit()
        log.info('Categories created: %s', cats or 'none (already present)')
        log.info('Test definitions loaded: %d', tests)
    log.info("Seed complete. Demo users created: %s", created or "none (already present)")


if __name__ == "__main__":
    import sys

    logging.basicConfig(level=logging.INFO)
    if "--rotate-demo-passwords" in sys.argv:
        with SessionLocal() as db:
            rotate_demo_passwords(db)
    else:
        run()
