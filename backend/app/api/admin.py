"""Administrator endpoints: searchable audit log and the e-mail delivery log."""
from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..core.deps import require
from ..database.session import get_db
from ..models import AuditEvent, OutboxMessage, User

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _event_out(e: AuditEvent) -> dict[str, Any]:
    return {
        "id": e.id, "timestamp": e.timestamp.isoformat(), "actor_id": e.actor_id, "actor_email": e.actor_email, "event_type": e.event_type,
        "entity_type": e.entity_type, "entity_id": e.entity_id, "outcome": e.outcome, "message": e.message, "details": e.details, "request_id": e.request_id,
    }


@router.get("/audit-logs")
def audit_logs(
    db: Session = Depends(get_db), _: User = Depends(require("audit:read")),
    q: str | None = Query(default=None, max_length=100), event_type: str | None = Query(default=None, max_length=48),
    outcome: str | None = Query(default=None, pattern="^(success|failure)$"),
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"), date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    page: int = Query(default=1, ge=1), page_size: int = Query(default=25, ge=1, le=100),
) -> dict[str, Any]:
    stmt = select(AuditEvent)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(AuditEvent.message).like(like), func.lower(AuditEvent.actor_email).like(like)))
    if event_type:
        stmt = stmt.where(AuditEvent.event_type.startswith(event_type))
    if outcome:
        stmt = stmt.where(AuditEvent.outcome == outcome)
    if date_from:
        stmt = stmt.where(AuditEvent.timestamp >= datetime.fromisoformat(date_from))
    if date_to:
        stmt = stmt.where(AuditEvent.timestamp < datetime.fromisoformat(date_to + "T23:59:59.999999"))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = db.scalars(stmt.order_by(AuditEvent.timestamp.desc(), AuditEvent.id.desc()).offset((page - 1) * page_size).limit(page_size))
    types = [t for (t,) in db.execute(select(AuditEvent.event_type).distinct().order_by(AuditEvent.event_type))]
    return {"items": [_event_out(e) for e in rows], "total": total, "page": page, "page_size": page_size, "event_types": types}


@router.get("/outbox")
def outbox(db: Session = Depends(get_db), _: User = Depends(require("users:manage")), page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100)) -> dict[str, Any]:
    """E-mail delivery log: recipient, template and real delivery status. Bodies (with links) are never stored."""
    from ..core.config import get_settings

    s = get_settings()
    total = db.scalar(select(func.count()).select_from(OutboxMessage)) or 0
    rows = db.scalars(select(OutboxMessage).order_by(OutboxMessage.id.desc()).offset((page - 1) * page_size).limit(page_size))
    by_status = dict(db.execute(select(OutboxMessage.status, func.count()).group_by(OutboxMessage.status)).all())
    return {
        "items": [{"id": m.id, "recipient_email": m.recipient_email, "subject": m.subject, "template": m.template, "status": m.status, "error": m.error,
                   "attempts": m.attempts, "sent_at": m.sent_at.isoformat() if m.sent_at else None, "created_at": m.created_at.isoformat()} for m in rows],
        "total": total, "page": page, "page_size": page_size, "by_status": by_status,
        "mail": {"configured": s.mail_configured, "mode": s.mail_mode, "host": s.smtp_host or None, "port": s.smtp_port if s.smtp_host else None,
                 "security": s.smtp_security if s.smtp_host else None, "from": s.mail_from or None},
    }
