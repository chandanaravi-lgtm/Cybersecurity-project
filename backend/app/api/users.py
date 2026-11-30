"""User management endpoints (administrator only, Part A sections A4.1 and A10.2)."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..core.deps import require
from ..core.errors import AppError, conflict, not_found
from ..core.security import hash_password
from ..database.session import get_db
from ..models import Application, AuditEvent, Report, Scan, User
from ..schemas import UserCreateIn, UserUpdateIn
from ..services import audit
from ..services.auth import revoke_all_sessions, user_out

router = APIRouter(prefix="/api/users", tags=["users"])
admin_only = require("users:manage")


def _active_admins(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(User).where(User.role == "administrator", User.account_status == "active")) or 0


@router.get("")
def list_users(
    db: Session = Depends(get_db), _: User = Depends(admin_only),
    q: str | None = Query(default=None, max_length=100), role: str | None = Query(default=None, pattern="^(administrator|security_tester|security_reviewer)$"),
    status: str | None = Query(default=None, pattern="^(active|inactive)$"), sort: str = Query(default="created_at", pattern="^(name|email|role|created_at)$"),
    order: str = Query(default="desc", pattern="^(asc|desc)$"), page: int = Query(default=1, ge=1), page_size: int = Query(default=20, ge=1, le=100),
) -> dict[str, Any]:
    stmt = select(User)
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where(or_(func.lower(User.name).like(like), func.lower(User.email).like(like)))
    if role:
        stmt = stmt.where(User.role == role)
    if status:
        stmt = stmt.where(User.account_status == status)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    col = getattr(User, sort)
    stmt = stmt.order_by(col.asc() if order == "asc" else col.desc()).offset((page - 1) * page_size).limit(page_size)
    return {"items": [user_out(u) for u in db.scalars(stmt)], "total": total, "page": page, "page_size": page_size}


@router.get("/summary")
def users_summary(db: Session = Depends(get_db), _: User = Depends(admin_only)) -> dict[str, Any]:
    rows = db.execute(select(User.role, User.account_status, func.count()).group_by(User.role, User.account_status)).all()
    by_role: dict[str, int] = {}
    by_status: dict[str, int] = {}
    for role, status, n in rows:
        by_role[role] = by_role.get(role, 0) + n
        by_status[status] = by_status.get(status, 0) + n
    return {"total": sum(by_role.values()), "by_role": by_role, "by_status": by_status}


@router.get("/{user_id}")
def get_user(user_id: int, db: Session = Depends(get_db), _: User = Depends(admin_only)) -> dict[str, Any]:
    u = db.get(User, user_id)
    if u is None:
        raise not_found("User")
    return {"user": user_out(u)}


@router.post("", status_code=201)
def create_user(body: UserCreateIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)) -> dict[str, Any]:
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise conflict("An account with this email already exists.")
    u = User(name=body.name, email=email, password_hash=hash_password(body.password), role=body.role,
             email_verified_at=datetime.now(timezone.utc))  # created by an administrator
    db.add(u)
    db.flush()
    audit.record(db, "user.created", f"{admin.email} created {email} as {body.role}", actor=admin, entity_type="user", entity_id=u.id, details={"role": body.role}, request_id=request.state.request_id)
    db.commit()
    return {"user": user_out(u)}


@router.patch("/{user_id}")
def update_user(user_id: int, body: UserUpdateIn, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)) -> dict[str, Any]:
    u = db.get(User, user_id)
    if u is None:
        raise not_found("User")
    changes: dict[str, Any] = {}
    losing_admin = u.role == "administrator" and u.account_status == "active" and (
        (body.role is not None and body.role != "administrator") or body.account_status == "inactive")
    if losing_admin and _active_admins(db) <= 1:
        raise AppError(409, "last_administrator", "At least one active administrator must remain.")
    if u.id == admin.id and (body.account_status == "inactive" or (body.role and body.role != "administrator")):
        raise AppError(409, "self_lockout", "You cannot deactivate or demote your own account.")
    if body.name is not None and body.name != u.name:
        changes["name"] = body.name
        u.name = body.name
    if body.role is not None and body.role != u.role:
        changes["role"] = {"from": u.role, "to": body.role}
        u.role = body.role
    if body.account_status is not None and body.account_status != u.account_status:
        changes["account_status"] = {"from": u.account_status, "to": body.account_status}
        u.account_status = body.account_status
    if "role" in changes or "account_status" in changes:
        revoke_all_sessions(db, u.id)  # permissions take effect immediately
    if changes:
        audit.record(db, "user.updated", f"{admin.email} updated {u.email}", actor=admin, entity_type="user", entity_id=u.id, details=changes, request_id=request.state.request_id)
    db.commit()
    return {"user": user_out(u), "changes": changes}


@router.delete("/{user_id}")
def delete_user(user_id: int, request: Request, db: Session = Depends(get_db), admin: User = Depends(admin_only)) -> dict[str, Any]:
    u = db.get(User, user_id)
    if u is None:
        raise not_found("User")
    if u.id == admin.id:
        raise AppError(409, "self_lockout", "You cannot delete your own account.")
    if u.role == "administrator" and u.account_status == "active" and _active_admins(db) <= 1:
        raise AppError(409, "last_administrator", "At least one active administrator must remain.")
    owns_records = any(
        db.scalar(select(func.count()).select_from(model).where(col == u.id))
        for model, col in ((Application, Application.owner_id), (Scan, Scan.initiated_by), (Report, Report.generated_by))
    )
    if owns_records:
        raise AppError(409, "user_has_records", "This user owns assessment records that must be preserved. Deactivate the account instead.")
    email = u.email
    db.query(AuditEvent).filter(AuditEvent.actor_id == u.id).update({AuditEvent.actor_id: None})
    db.delete(u)
    audit.record(db, "user.deleted", f"{admin.email} deleted {email}", actor=admin, entity_type="user", entity_id=user_id, request_id=request.state.request_id)
    db.commit()
    return {"deleted": user_id}
