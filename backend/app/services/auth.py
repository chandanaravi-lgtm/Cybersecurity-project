"""Authentication domain logic: sessions, login checks and password reset."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..core.errors import AppError
from ..core.permissions import permissions_for
from ..core.security import hash_password, new_token, token_digest, verify_password
from ..models import PasswordResetToken, RegistrationRequest, User, UserSession
from . import mailer

# Verified against when the e-mail is unknown, so response time does not reveal which accounts exist.
_DUMMY_HASH = hash_password("timing-equaliser-not-a-real-password-1")


def now() -> datetime:
    return datetime.now(timezone.utc)


def user_out(u: User, include_permissions: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": u.id,
        "name": u.name,
        "email": u.email,
        "role": u.role,
        "account_status": u.account_status,
        "email_verified": u.email_verified_at is not None,
        "onboarding_completed": u.onboarding_completed,
        "created_at": u.created_at.isoformat() if u.created_at else None,
        "updated_at": u.updated_at.isoformat() if u.updated_at else None,
    }
    if include_permissions:
        from .demo_accounts import is_owner

        data["permissions"] = permissions_for(u.role)
        data["is_owner"] = is_owner(u)
    return data


def authenticate(db: Session, email: str, password: str) -> User:
    user = db.scalar(select(User).where(func.lower(User.email) == email.strip().lower()))
    if user is None:
        verify_password(password, _DUMMY_HASH)
        raise AppError(401, "invalid_credentials", "Invalid email or password.")
    if not verify_password(password, user.password_hash):
        user.failed_login_count += 1
        db.commit()
        raise AppError(401, "invalid_credentials", "Invalid email or password.")
    if user.account_status != "active":
        raise AppError(403, "account_inactive", "This account has been deactivated. Contact an administrator.")
    user.failed_login_count = 0
    return user


def create_session(db: Session, user: User, user_agent: str | None) -> str:
    token = new_token()
    ttl = timedelta(minutes=get_settings().session_ttl_minutes)
    db.add(UserSession(user_id=user.id, token_hash=token_digest(token), expires_at=now() + ttl, user_agent=(user_agent or "")[:255]))
    return token


def revoke_session(db: Session, session_id: int) -> None:
    db.execute(update(UserSession).where(UserSession.id == session_id, UserSession.revoked_at.is_(None)).values(revoked_at=now()))


def revoke_all_sessions(db: Session, user_id: int) -> None:
    db.execute(update(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None)).values(revoked_at=now()))


Delivery = tuple[int, tuple[str, str, str]]  # (delivery-log id, rendered message) to send after commit


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _link(base_url: str, path: str, token: str) -> str:
    # The token travels in the URL fragment, which browsers never send to servers, so it cannot
    # appear in web-server or proxy access logs.
    return f"{base_url}{path}#token={token}"


def _recent_requests(db: Session, email: str, minutes: int) -> int:
    since = now() - timedelta(minutes=minutes)
    return db.scalar(select(func.count()).select_from(RegistrationRequest).where(RegistrationRequest.email == email, RegistrationRequest.created_at >= since)) or 0


def _issue_registration(db: Session, email: str, name: str, password_hash: str, base_url: str) -> Delivery:
    s = get_settings()
    db.execute(update(RegistrationRequest).where(RegistrationRequest.email == email, RegistrationRequest.used_at.is_(None),
                                                 RegistrationRequest.superseded_at.is_(None)).values(superseded_at=now()))
    token = new_token()
    db.add(RegistrationRequest(email=email, name=name, password_hash=password_hash, token_hash=token_digest(token),
                               expires_at=now() + timedelta(minutes=s.email_verification_ttl_minutes)))
    return mailer.queue(db, "verify_email", email, {"name": name, "link": _link(base_url, "/verify-email", token), "ttl_minutes": s.email_verification_ttl_minutes})


def start_registration(db: Session, name: str, email: str, password: str, base_url: str) -> list[Delivery]:
    """Create a pending registration and e-mail a verification link.

    The caller returns the same response in every case, so the API never reveals whether an
    address is registered. An existing account owner receives a notice instead of a new link.
    Per-address requests are limited to VERIFICATION_RESEND_PER_HOUR.
    """
    email = email.lower()
    existing = db.scalar(select(User).where(User.email == email))
    if _recent_requests(db, email, 60) >= get_settings().verification_resend_per_hour:
        hash_password(password)  # keep timing similar
        return []
    if existing is not None:
        hash_password(password)
        # Count the attempt so the notice cannot be used to flood the owner's inbox.
        db.add(RegistrationRequest(email=email, name=name[:120], password_hash="-", token_hash=token_digest(new_token()),
                                   expires_at=now(), superseded_at=now()))
        return [mailer.queue(db, "account_exists", email, {"base_url": base_url}, user_id=existing.id)]
    return [_issue_registration(db, email, name, hash_password(password), base_url)]


def resend_verification(db: Session, email: str, base_url: str) -> list[Delivery]:
    email = email.lower()
    if db.scalar(select(User.id).where(User.email == email)) or _recent_requests(db, email, 60) >= get_settings().verification_resend_per_hour:
        return []
    last = db.scalar(select(RegistrationRequest).where(RegistrationRequest.email == email, RegistrationRequest.used_at.is_(None),
                                                       RegistrationRequest.password_hash != "-").order_by(RegistrationRequest.id.desc()).limit(1))
    if last is None:
        return []
    return [_issue_registration(db, email, last.name, last.password_hash, base_url)]


def verify_email(db: Session, token: str, base_url: str) -> tuple[User, list[Delivery]]:
    rec = db.scalar(select(RegistrationRequest).where(RegistrationRequest.token_hash == token_digest(token)))
    if rec is None or rec.password_hash == "-":
        raise AppError(400, "invalid_verification_token", "This verification link is not valid. Check that you copied the whole link, or sign up again.")
    if rec.used_at is not None:
        raise AppError(409, "verification_already_used", "This verification link has already been used. Your account is active: sign in.")
    if rec.superseded_at is not None:
        raise AppError(400, "verification_superseded", "A newer verification link was sent to this address. Use the most recent e-mail.")
    if _aware(rec.expires_at) < now():
        raise AppError(410, "verification_expired", "This verification link has expired. Request a new one below.")
    if db.scalar(select(User.id).where(User.email == rec.email)):
        rec.used_at = now()
        raise AppError(409, "verification_already_used", "An account for this address is already active: sign in.")
    rec.used_at = now()
    user = User(name=rec.name, email=rec.email, password_hash=rec.password_hash, role="security_tester", account_status="active", email_verified_at=now())
    db.add(user)
    db.flush()  # the unique e-mail constraint makes a duplicate account impossible even under races
    return user, [mailer.queue(db, "account_created", user.email, {"name": user.name, "email": user.email, "base_url": base_url}, user_id=user.id)]


def request_password_reset(db: Session, email: str, base_url: str) -> list[Delivery]:
    """Create a single-use, time-limited token and e-mail the reset link.

    The API response is identical whether or not the account exists.
    """
    user = db.scalar(select(User).where(func.lower(User.email) == email.strip().lower()))
    if user is None or user.account_status != "active":
        return []
    db.execute(update(PasswordResetToken).where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None)).values(used_at=now()))
    token = new_token()
    ttl = get_settings().password_reset_ttl_minutes
    db.add(PasswordResetToken(user_id=user.id, token_hash=token_digest(token), expires_at=now() + timedelta(minutes=ttl)))
    return [mailer.queue(db, "password_reset", user.email, {"name": user.name, "link": _link(base_url, "/reset-password", token), "ttl_minutes": ttl}, user_id=user.id)]


def reset_password(db: Session, token: str, new_password: str) -> User:
    rec = db.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == token_digest(token)))
    expires = rec.expires_at if rec and rec.expires_at.tzinfo else (rec.expires_at.replace(tzinfo=timezone.utc) if rec else None)
    if rec is None or rec.used_at is not None or expires is None or expires < now():
        raise AppError(400, "invalid_reset_token", "This reset link is invalid or has expired. Request a new one.")
    user = db.get(User, rec.user_id)
    if user is None or user.account_status != "active":
        raise AppError(400, "invalid_reset_token", "This reset link is invalid or has expired. Request a new one.")
    rec.used_at = now()
    user.password_hash = hash_password(new_password)
    user.failed_login_count = 0
    revoke_all_sessions(db, user.id)
    return user
