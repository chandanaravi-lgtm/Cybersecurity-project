"""Structured, searchable audit logging persisted to the audit_events table.

Never pass credentials, tokens, canary values or raw model output to these helpers.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from sqlalchemy.orm import Session

from ..models import AuditEvent, User

log = logging.getLogger("promptshield.audit")

_SENSITIVE_KEYS = {"password", "token", "api_key", "secret", "authorization", "marker_value", "raw_output", "new_password"}


def _scrub(details: dict[str, Any] | None) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    for k, v in (details or {}).items():
        if any(s in k.lower() for s in _SENSITIVE_KEYS):
            clean[k] = "[omitted]"
        elif isinstance(v, dict):
            clean[k] = _scrub(v)
        else:
            clean[k] = v
    return clean


def record(
    db: Session,
    event_type: str,
    message: str,
    *,
    actor: User | None = None,
    entity_type: str | None = None,
    entity_id: Any = None,
    outcome: str = "success",
    details: dict[str, Any] | None = None,
    request_id: str | None = None,
    commit: bool = False,
) -> AuditEvent:
    ev = AuditEvent(
        actor_id=actor.id if actor else None,
        actor_email=actor.email if actor else None,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        outcome=outcome,
        message=message[:1000],
        details=_scrub(details),
        request_id=request_id,
    )
    db.add(ev)
    log.info(json.dumps({"event": event_type, "outcome": outcome, "entity": entity_type, "entity_id": ev.entity_id, "actor": ev.actor_id, "message": ev.message}))
    if commit:
        db.commit()
    return ev
