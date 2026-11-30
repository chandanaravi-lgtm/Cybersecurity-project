"""Role-based permissions. The backend enforces these on every protected route."""
from __future__ import annotations

ROLES = ("administrator", "security_tester", "security_reviewer")

PERMISSIONS: dict[str, set[str]] = {
    "administrator": {
        "users:manage", "settings:manage", "providers:manage", "applications:manage_all", "applications:write", "applications:read",
        "tests:manage", "tests:read", "scans:read_all", "scans:run", "findings:read_all", "findings:review",
        "evidence:unmask", "reports:generate", "reports:read_all", "benchmarks:run", "audit:read", "rag:manage",
        "agents:manage", "remediation:write",
    },
    "security_tester": {
        "applications:write", "applications:read", "tests:read", "tests:manage_own", "tests:manage", "scans:run", "reports:generate", "benchmarks:run",
        "rag:manage", "agents:manage", "remediation:write", "findings:submit",
    },
    "security_reviewer": {
        "applications:read", "applications:read_all", "tests:read", "findings:read_all", "findings:review", "evidence:unmask", "scans:read_all", "reports:read_all",
        "reports:generate", "remediation:write",
    },
}


def has_permission(role: str, permission: str) -> bool:
    return permission in PERMISSIONS.get(role, set())


def permissions_for(role: str) -> list[str]:
    return sorted(PERMISSIONS.get(role, set()))
