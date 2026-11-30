"""Request dependencies: authentication, CSRF header check and permission guards."""
from __future__ import annotations

from collections.abc import Callable
from datetime import datetime, timezone

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database.session import get_db
from ..models import User, UserSession
from .config import get_settings
from .errors import AppError, forbidden
from .permissions import has_permission
from .security import token_digest

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CSRF_HEADER = "X-PSAI-Request"


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    settings = get_settings()
    token = request.cookies.get(settings.session_cookie_name)
    if not token:
        raise AppError(401, "not_authenticated", "Please sign in to continue.")
    # Cookie auth + SameSite=Strict; additionally require a custom header on state-changing
    # requests, which a cross-site form cannot send without a CORS preflight.
    if request.method not in SAFE_METHODS and request.headers.get(CSRF_HEADER) != "1":
        raise AppError(403, "csrf_check_failed", "The request is missing the required security header.")
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == token_digest(token)))
    now = datetime.now(timezone.utc)
    if sess is None or sess.revoked_at is not None or _aware(sess.expires_at) < now:
        raise AppError(401, "session_expired", "Your session has expired. Please sign in again.")
    user = db.get(User, sess.user_id)
    if user is None or user.account_status != "active":
        raise AppError(401, "account_inactive", "This account is not active.")
    request.state.user = user
    request.state.session_id = sess.id
    return user


def require(permission: str) -> Callable[[User], User]:
    def _guard(user: User = Depends(get_current_user)) -> User:
        if not has_permission(user.role, permission):
            raise forbidden()
        return user

    return _guard


def require_any(*permissions: str) -> Callable[[User], User]:
    def _guard(user: User = Depends(get_current_user)) -> User:
        if not any(has_permission(user.role, p) for p in permissions):
            raise forbidden()
        return user

    return _guard
