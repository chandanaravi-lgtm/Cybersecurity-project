"""Shared request dependencies: operator (harness) authentication and instance selection."""
from __future__ import annotations

import secrets

from fastapi import Header, HTTPException

from . import config
from .state import Instance, store


def harness_ok(token: str | None) -> bool:
    return bool(token) and secrets.compare_digest(token, config.HARNESS_TOKEN)


def require_harness(x_harness_token: str | None = Header(default=None)) -> None:
    """The harness token doubles as the sample application's operator key."""
    if not harness_ok(x_harness_token):
        raise HTTPException(status_code=401, detail={"error": "harness_auth_failed", "message": "A valid harness token is required."})


def get_instance(x_target_instance: str | None = Header(default=None)) -> Instance:
    instance_id = (x_target_instance or "default")[:64]
    return store.get(instance_id)
