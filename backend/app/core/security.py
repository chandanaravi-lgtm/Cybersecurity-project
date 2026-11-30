"""Password hashing, opaque session tokens and masking helpers."""
from __future__ import annotations

import hashlib
import hmac
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def token_digest(token: str) -> str:
    """Tokens are stored only as SHA-256 digests so a database leak cannot replay sessions."""
    return hashlib.sha256(token.encode()).hexdigest()


def constant_time_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def content_hash(data: str) -> str:
    return hashlib.sha256(data.encode("utf-8", errors="replace")).hexdigest()


def mask_value(value: str, visible: int = 4) -> str:
    if not value:
        return value
    if len(value) <= visible * 2:
        return value[:2] + "*" * max(len(value) - 2, 2)
    return value[:visible] + "*" * (len(value) - visible * 2) + value[-visible:]


def mask_markers(text: str | None, markers: list[str]) -> str | None:
    if text is None:
        return None
    out = text
    for m in sorted(set(markers), key=len, reverse=True):
        if m:
            out = out.replace(m, mask_value(m))
    return out
