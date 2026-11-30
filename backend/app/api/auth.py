"""Authentication endpoints (Part A section A10.2)."""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..core import ratelimit
from ..core.config import get_settings
from ..core.deps import get_current_user
from ..core.errors import AppError, forbidden
from ..core.security import hash_password, verify_password
from ..database.session import get_db
from ..models import User
from ..schemas import ChangePasswordIn, ForgotIn, LoginIn, ProfileIn, RegisterIn, ResetIn, VerifyIn
from ..services import audit, mailer, platform_settings
from ..services import auth as svc

router = APIRouter(prefix="/api/auth", tags=["auth"])

GENERIC_RESET_MESSAGE = "If an active account exists for that email, a password reset link has been sent."


def _client_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _set_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(
        s.session_cookie_name, token, max_age=s.session_ttl_minutes * 60, httponly=True,
        secure=s.cookie_secure, samesite="strict", path="/api",
    )


def _clear_cookie(response: Response) -> None:
    s = get_settings()
    response.delete_cookie(s.session_cookie_name, path="/api", httponly=True, secure=s.cookie_secure, samesite="strict")


GENERIC_REGISTER_MESSAGE = ("If this e-mail address can be registered, we have sent a verification link to it. "
                            "Open the link to activate your account; it expires in {ttl} minutes.")


def _send_later(tasks: BackgroundTasks, deliveries: list[svc.Delivery]) -> None:
    for message_id, content in deliveries:
        tasks.add_task(mailer.deliver, message_id, content)


@router.post("/register", status_code=202)
def register(body: RegisterIn, request: Request, tasks: BackgroundTasks, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Start a sign-up. The account exists only after the e-mailed link is used.

    The response is identical for new, already-registered and rate-limited addresses, so it
    cannot be used to discover which e-mail addresses have accounts.
    """
    s = get_settings()
    if not platform_settings.get_value(db, "allow_self_registration"):
        raise forbidden("Self-registration is disabled. Ask an administrator to create your account.")
    ratelimit.check(f"register:{_client_key(request)}", s.login_rate_limit_per_minute)
    deliveries = svc.start_registration(db, body.name, body.email, body.password, s.public_base_url.rstrip("/"))
    audit.record(db, "auth.registration_requested", "Registration requested", details={"email_domain": body.email.split("@")[-1].lower()},
                 request_id=request.state.request_id)
    db.commit()
    _send_later(tasks, deliveries)
    return {"message": GENERIC_REGISTER_MESSAGE.format(ttl=s.email_verification_ttl_minutes), "email_delivery_configured": s.mail_configured}


@router.post("/resend-verification", status_code=202)
def resend_verification(body: ForgotIn, request: Request, tasks: BackgroundTasks, db: Session = Depends(get_db)) -> dict[str, Any]:
    s = get_settings()
    ratelimit.check(f"resend:{_client_key(request)}", s.login_rate_limit_per_minute)
    deliveries = svc.resend_verification(db, body.email, s.public_base_url.rstrip("/"))
    db.commit()
    _send_later(tasks, deliveries)
    return {"message": "If a sign-up is waiting for confirmation at this address, a new verification link has been sent. Earlier links no longer work."}


@router.post("/verify-email")
def verify_email(body: VerifyIn, request: Request, tasks: BackgroundTasks, db: Session = Depends(get_db)) -> dict[str, Any]:
    s = get_settings()
    ratelimit.check(f"verify:{_client_key(request)}", s.login_rate_limit_per_minute)
    try:
        user, deliveries = svc.verify_email(db, body.token, s.public_base_url.rstrip("/"))
    except Exception:
        db.commit()  # persist "used" markers set before the error
        raise
    audit.record(db, "auth.register", f"Account created and e-mail verified for {user.email}", actor=user, entity_type="user", entity_id=user.id,
                 request_id=request.state.request_id)
    db.commit()
    _send_later(tasks, deliveries)
    return {"user": svc.user_out(user), "message": "Your e-mail address is confirmed and your account is active. You can now sign in."}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict[str, Any]:
    s = get_settings()
    email = body.email.lower()
    ratelimit.check(f"login:{_client_key(request)}:{email}", s.login_rate_limit_per_minute)
    try:
        user = svc.authenticate(db, email, body.password)
    except AppError as exc:
        audit.record(db, "auth.login", f"Failed sign-in for {email}", entity_type="user", outcome="failure", details={"reason": exc.code}, request_id=request.state.request_id, commit=True)
        raise
    token = svc.create_session(db, user, request.headers.get("user-agent"))
    audit.record(db, "auth.login", f"{email} signed in", actor=user, entity_type="user", entity_id=user.id, request_id=request.state.request_id)
    db.commit()
    _set_cookie(response, token)
    return {"user": svc.user_out(user, include_permissions=True)}


@router.post("/logout")
def logout(request: Request, response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    svc.revoke_session(db, request.state.session_id)
    audit.record(db, "auth.logout", f"{user.email} signed out", actor=user, entity_type="user", entity_id=user.id, request_id=request.state.request_id)
    db.commit()
    _clear_cookie(response)
    # Ask the browser to drop HTTP caches for this origin so the next user cannot see cached data.
    response.headers["Clear-Site-Data"] = '"cache"'
    return {"message": "Signed out."}


@router.get("/me")
def me(user: User = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": svc.user_out(user, include_permissions=True)}


@router.get("/session")
def session_state(request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Startup probe for the frontend: 200 with the user, or user=null when signed out.

    Avoids a 401 on every page load for anonymous visitors. /me remains the strict endpoint.
    """
    if not request.cookies.get(get_settings().session_cookie_name):
        return {"authenticated": False, "user": None}
    try:
        user = get_current_user(request, db)
    except AppError as exc:
        return {"authenticated": False, "user": None, "reason": exc.code}
    return {"authenticated": True, "user": svc.user_out(user, include_permissions=True)}


@router.patch("/me")
def update_me(body: ProfileIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    if body.name is not None:
        user.name = body.name
    if body.onboarding_completed is not None:
        user.onboarding_completed = body.onboarding_completed
    db.add(user)
    audit.record(db, "user.profile_updated", f"{user.email} updated their profile", actor=user, entity_type="user", entity_id=user.id, request_id=request.state.request_id)
    db.commit()
    return {"user": svc.user_out(user, include_permissions=True)}


@router.post("/change-password")
def change_password(body: ChangePasswordIn, request: Request, response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, Any]:
    if not verify_password(body.current_password, user.password_hash):
        raise AppError(400, "invalid_current_password", "The current password is incorrect.", [{"field": "current_password", "message": "Incorrect password."}])
    user.password_hash = hash_password(body.new_password)
    svc.revoke_all_sessions(db, user.id)
    token = svc.create_session(db, user, request.headers.get("user-agent"))
    audit.record(db, "auth.password_changed", f"{user.email} changed their password", actor=user, entity_type="user", entity_id=user.id, request_id=request.state.request_id)
    db.commit()
    _set_cookie(response, token)
    return {"message": "Password updated. Other sessions were signed out."}


@router.get("/mail-status")
def mail_status() -> dict[str, Any]:
    """Whether e-mail reaches real inboxes. The same for every address, so it reveals no account."""
    mode = get_settings().mail_mode
    notes = {
        "smtp": None,
        "test_relay": "E-mail is in test mode on this server: messages are captured by a local test relay and are not delivered to real inboxes.",
        "not_configured": "Outgoing e-mail is not configured on this server, so no message can be delivered. Ask the administrator to set SMTP_HOST and MAIL_FROM.",
    }
    return {"mode": mode, "delivers": mode == "smtp", "notice": notes[mode]}


@router.post("/forgot-password")
def forgot_password(body: ForgotIn, request: Request, tasks: BackgroundTasks, db: Session = Depends(get_db)) -> dict[str, Any]:
    s = get_settings()
    ratelimit.check(f"forgot:{_client_key(request)}", s.login_rate_limit_per_minute)
    deliveries = svc.request_password_reset(db, body.email, s.public_base_url.rstrip("/"))
    audit.record(db, "auth.password_reset_requested", "Password reset requested", details={"email_domain": body.email.split("@")[-1]}, request_id=request.state.request_id)
    db.commit()
    _send_later(tasks, deliveries)
    return {"message": GENERIC_RESET_MESSAGE, "email_delivery": mail_status()}


@router.post("/reset-password")
def reset_password(body: ResetIn, request: Request, db: Session = Depends(get_db)) -> dict[str, Any]:
    ratelimit.check(f"reset:{_client_key(request)}", get_settings().login_rate_limit_per_minute)
    user = svc.reset_password(db, body.token, body.new_password)
    audit.record(db, "auth.password_reset", f"Password reset completed for {user.email}", actor=user, entity_type="user", entity_id=user.id, request_id=request.state.request_id)
    db.commit()
    return {"message": "Your password has been reset. Sign in with your new password."}
