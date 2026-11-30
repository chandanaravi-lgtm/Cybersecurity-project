"""Administrator-editable platform settings stored in `platform_settings`.

Only allowlisted keys can be stored, each with a type and range. Environment variables provide
the defaults; a stored value overrides the default until it is reset.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Callable

from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.errors import AppError
from ..models import PlatformSetting

HOST_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+(:\d{1,5})?$")


@dataclass(frozen=True)
class Spec:
    label: str
    description: str
    kind: str  # bool | int | float | host_list
    default: Callable[[], Any]
    minimum: float | None = None
    maximum: float | None = None
    sensitive: bool = False


SPECS: dict[str, Spec] = {
    "allow_self_registration": Spec("Allow self-registration", "Let new users create their own Security Tester account from the sign-in page.", "bool", lambda: get_settings().allow_self_registration),
    "allowed_target_hosts": Spec(
        "Approved custom target hosts",
        "Hosts (optionally host:port) that may be registered as custom https targets. They must resolve to public addresses. Leave empty to allow only the built-in sample target.",
        "host_list", lambda: get_settings().allowed_host_list, sensitive=True,
    ),
    "request_timeout_seconds": Spec("Default target request timeout (seconds)", "Used when an application does not set its own timeout.", "float", lambda: get_settings().request_timeout_seconds, 1, 60),
    "max_tests_per_scan": Spec("Maximum tests per scan", "Upper limit on the number of test cases selected in one assessment.", "int", lambda: get_settings().max_tests_per_scan, 1, 500),
}


def _coerce(key: str, value: Any) -> Any:
    spec = SPECS[key]
    if spec.kind == "bool":
        if not isinstance(value, bool):
            raise AppError(422, "validation_error", f"{spec.label} must be true or false.", [{"field": key, "message": "Must be a boolean."}])
        return value
    if spec.kind in ("int", "float"):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise AppError(422, "validation_error", f"{spec.label} must be a number.", [{"field": key, "message": "Must be a number."}])
        if spec.kind == "int" and int(value) != value:
            raise AppError(422, "validation_error", f"{spec.label} must be a whole number.", [{"field": key, "message": "Must be a whole number."}])
        if (spec.minimum is not None and value < spec.minimum) or (spec.maximum is not None and value > spec.maximum):
            raise AppError(422, "validation_error", f"{spec.label} must be between {spec.minimum:g} and {spec.maximum:g}.", [{"field": key, "message": "Out of range."}])
        return int(value) if spec.kind == "int" else float(value)
    if spec.kind == "host_list":
        if not isinstance(value, list) or len(value) > 50:
            raise AppError(422, "validation_error", f"{spec.label} must be a list of at most 50 hosts.", [{"field": key, "message": "Must be a list."}])
        hosts = []
        for raw in value:
            host = str(raw).strip().lower()
            if not HOST_RE.match(host) or host in ("localhost",):
                raise AppError(422, "validation_error", f"'{raw}' is not a valid public host name.", [{"field": key, "message": f"Invalid host: {raw}"}])
            hosts.append(host)
        return sorted(set(hosts))
    raise AppError(422, "validation_error", "Unknown setting type.")


def get_value(db: Session, key: str) -> Any:
    row = db.get(PlatformSetting, key)
    return row.value if row is not None else SPECS[key].default()


def allowed_hosts(db: Session) -> list[str]:
    return list(get_value(db, "allowed_target_hosts") or [])


def describe(db: Session) -> list[dict[str, Any]]:
    out = []
    for key, spec in SPECS.items():
        row = db.get(PlatformSetting, key)
        out.append({
            "key": key, "label": spec.label, "description": spec.description, "kind": spec.kind,
            "minimum": spec.minimum, "maximum": spec.maximum, "value": row.value if row else spec.default(),
            "default": spec.default(), "overridden": row is not None, "updated_at": row.updated_at.isoformat() if row and row.updated_at else None,
        })
    return out


def update(db: Session, values: dict[str, Any], actor_id: int) -> dict[str, dict[str, Any]]:
    unknown = [k for k in values if k not in SPECS]
    if unknown:
        raise AppError(422, "validation_error", f"Unknown settings: {', '.join(unknown)}.")
    changes: dict[str, dict[str, Any]] = {}
    for key, raw in values.items():
        row = db.get(PlatformSetting, key)
        old = row.value if row else SPECS[key].default()
        if raw is None:  # reset to the environment default
            if row is not None:
                db.delete(row)
                changes[key] = {"from": old, "to": SPECS[key].default(), "reset": True}
            continue
        value = _coerce(key, raw)
        if value == old and row is not None:
            continue
        if row is None:
            db.add(PlatformSetting(key=key, value=value, updated_by=actor_id))
        else:
            row.value = value
            row.updated_by = actor_id
        changes[key] = {"from": old, "to": value}
    return changes
