"""Demonstration accounts and the private owner-only account file.

The three demonstration accounts get strong random passwords. Only Argon2 hashes are stored in
the database; the initial plaintext passwords are written once to a file in PRIVATE_DIR, which
lives outside the repository and the public frontend, and is served only to the verified
project owner (OWNER_EMAIL). Passwords are never logged.
"""
from __future__ import annotations

import logging
import os
import secrets
import string
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.security import hash_password
from ..models import User

log = logging.getLogger("promptshield.accounts")

DEMO_USERS = (
    ("Demo Administrator", "admin@promptshield.example", "administrator", "demo_admin_password"),
    ("Demo Security Tester", "tester@promptshield.example", "security_tester", "demo_tester_password"),
    ("Demo Security Reviewer", "reviewer@promptshield.example", "security_reviewer", "demo_reviewer_password"),
)
ROLE_LABELS = {"administrator": "Administrator", "security_tester": "Security Tester", "security_reviewer": "Security Reviewer"}
FILE_NAME = "demo-accounts.md"


def generate_password(length: int = 20) -> str:
    """A random password that satisfies the platform's password policy."""
    pools = [string.ascii_lowercase, string.ascii_uppercase, string.digits, "!#%*+-=?@^_"]
    chars = [secrets.choice(p) for p in pools] + [secrets.choice("".join(pools)) for _ in range(length - len(pools))]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def account_file() -> Path:
    return Path(get_settings().private_dir) / FILE_NAME


def _write_file(entries: list[dict[str, str]]) -> Path:
    s = get_settings()
    folder = Path(s.private_dir)
    folder.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(folder, 0o700)
    except OSError:
        pass
    login = f"{s.public_base_url.rstrip('/')}/login"
    lines = [
        f"# {s.app_name} — demonstration account credentials", "",
        "**PRIVATE. Do not commit, share or publish this file.**", "",
        f"- Application: {s.app_name}",
        f"- Login page: {login}",
        f"- Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}", "",
        "| Role | Login e-mail | Initial password |", "|---|---|---|",
        *[f"| {e['role']} | {e['email']} | `{e['password']}` |" for e in entries], "",
        "## Security instructions", "",
        "1. Keep this file outside the Git repository and outside any public or shared folder.",
        "2. Change each password after first sign-in (Settings → Change password).",
        "3. These are demonstration accounts on a controlled environment; never reuse these passwords elsewhere.",
        "4. The database stores only Argon2 password hashes; this file is the only copy of the initial passwords.",
        "5. To issue new passwords (for example if this file is lost or exposed), run "
        "`python -m app.database.seed --rotate-demo-passwords` in `backend/`; this also signs out existing sessions.",
        "",
    ]
    path = folder / FILE_NAME
    tmp = folder / f".{FILE_NAME}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))
    os.replace(tmp, path)
    return path


def _password_for(setting: str) -> str:
    fixed = getattr(get_settings(), setting, "")
    return fixed or generate_password()


def seed_demo_users(db: Session) -> list[str]:
    """Create missing demonstration accounts and record their initial passwords in the private file."""
    created: list[dict[str, str]] = []
    for name, email, role, setting in DEMO_USERS:
        if db.scalar(select(User).where(User.email == email)):
            continue
        password = _password_for(setting)
        db.add(User(name=name, email=email, role=role, password_hash=hash_password(password), email_verified_at=datetime.now(timezone.utc)))
        created.append({"role": ROLE_LABELS[role], "email": email, "password": password})
    if created:
        path = _write_file(created)
        log.info("Demonstration account passwords written to the private account file %s (owner download only).", path)
    elif not account_file().exists():
        log.warning("Demonstration accounts exist but the private account file is missing. Run with --rotate-demo-passwords to issue new passwords.")
    return [c["email"] for c in created]


def rotate_demo_passwords(db: Session) -> Path:
    from ..services.auth import revoke_all_sessions

    entries = []
    for name, email, role, _ in DEMO_USERS:
        user = db.scalar(select(User).where(User.email == email))
        password = generate_password()
        if user is None:
            user = User(name=name, email=email, role=role, password_hash="", email_verified_at=datetime.now(timezone.utc))
            db.add(user)
            db.flush()
        user.password_hash = hash_password(password)
        revoke_all_sessions(db, user.id)
        entries.append({"role": ROLE_LABELS[role], "email": email, "password": password})
    db.commit()
    path = _write_file(entries)
    log.info("Demonstration passwords rotated; new passwords are only in the private account file %s.", path)
    return path


def is_owner(user: User) -> bool:
    owner = get_settings().owner_email.strip().lower()
    return bool(owner) and user.email.lower() == owner and user.email_verified_at is not None and user.account_status == "active"
