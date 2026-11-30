"""Outgoing e-mail over SMTP (Part A sections A9-A10: verification, password reset, notices).

Each message is recorded in the delivery log (``outbox_messages``) with its template and real
status. Bodies are never stored or logged because they contain single-use links. Delivery runs
after the HTTP response (FastAPI background task), so a slow mail server cannot slow the page and
the response cannot reveal whether an account exists.
"""
from __future__ import annotations

import logging
import smtplib
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import make_msgid
from html import escape
from typing import Any

from ..core.config import get_settings
from ..database.session import db_session
from ..models import OutboxMessage

log = logging.getLogger("promptshield.mail")

BRAND = "PromptShield AI"


def _wrap(title: str, paragraphs: list[str], button: tuple[str, str] | None, footer: str) -> str:
    """Minimal, inline-styled HTML that renders in common mail clients."""
    body = "".join(f'<p style="margin:0 0 14px;line-height:1.5">{p}</p>' for p in paragraphs)
    cta = (f'<p style="margin:22px 0"><a href="{escape(button[1], quote=True)}" style="background:#0E7490;color:#fff;text-decoration:none;'
           f'padding:11px 18px;border-radius:8px;font-weight:600;display:inline-block">{escape(button[0])}</a></p>'
           f'<p style="margin:0 0 14px;font-size:13px;color:#4B5571">If the button does not work, copy this address into your browser:<br>'
           f'<span style="word-break:break-all">{escape(button[1])}</span></p>') if button else ""
    return (f'<!doctype html><html><body style="margin:0;background:#F5F7FB;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0B1020">'
            f'<div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border:1px solid #D8DDEA;border-radius:12px;padding:24px">'
            f'<p style="margin:0 0 6px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#0E7490;font-weight:700">{BRAND}</p>'
            f'<h1 style="margin:0 0 16px;font-size:20px">{escape(title)}</h1>{body}{cta}'
            f'<p style="margin:18px 0 0;font-size:12px;color:#4B5571">{footer}</p></div></div></body></html>')


def render(template: str, ctx: dict[str, Any]) -> tuple[str, str, str]:
    """Return (subject, text, html) for a template. All dynamic values are escaped in HTML."""
    name, email, link, base = escape(ctx.get("name", "")), escape(ctx.get("email", "")), ctx.get("link", ""), ctx.get("base_url", "")
    ttl = ctx.get("ttl_minutes")
    footer = "You received this message because this address was used on a PromptShield AI account. If that was not you, ignore it."
    if template == "verify_email":
        subject = f"Confirm your e-mail address for {BRAND}"
        paras = [f"Hello {name},", "Thanks for signing up. Confirm that this is your e-mail address to activate your account.",
                 f"The link can be used once and expires in {ttl} minutes. Your account is not created until you confirm."]
        text = (f"Hello {ctx.get('name', '')},\n\nConfirm your e-mail address to activate your {BRAND} account:\n{link}\n\n"
                f"The link can be used once and expires in {ttl} minutes.\nIf you did not sign up, ignore this message.\n")
        return subject, text, _wrap("Confirm your e-mail address", paras, ("Confirm e-mail address", link), footer)
    if template == "account_exists":
        subject = f"Sign-up attempt for your {BRAND} account"
        login, reset = f"{base}/login", f"{base}/forgot-password"
        paras = ["Someone tried to create a new account with this e-mail address, but an account already exists.",
                 f'You can <a href="{escape(login, quote=True)}">sign in</a>, or <a href="{escape(reset, quote=True)}">reset your password</a> if you have forgotten it.',
                 "If this was not you, no action is needed; no new account was created."]
        text = (f"Someone tried to create a new {BRAND} account with this address, but one already exists.\n\n"
                f"Sign in: {login}\nReset your password: {reset}\n\nIf this was not you, no action is needed.\n")
        return subject, text, _wrap("You already have an account", paras, None, footer)
    if template == "password_reset":
        subject = f"Reset your {BRAND} password"
        paras = [f"Hello {name},", "A password reset was requested for your account. Choose a new password using the button below.",
                 f"The link can be used once and expires in {ttl} minutes. Signing in with the new password signs you out of other devices."]
        text = (f"Hello {ctx.get('name', '')},\n\nReset your {BRAND} password:\n{link}\n\nThe link can be used once and expires in {ttl} minutes.\n"
                "If you did not request this, ignore this message; your password will not change.\n")
        return subject, text, _wrap("Reset your password", paras, ("Choose a new password", link), footer)
    if template == "account_created":
        login = f"{base}/login"
        subject = f"Your {BRAND} account has been created"
        paras = [f"Hello {name},", f"Your {BRAND} account has been created successfully and is now active.",
                 f"Registered e-mail address: <strong>{email}</strong>",
                 "<strong>Security reminder:</strong> never share your password. PromptShield AI staff will never ask for it."]
        text = (f"Hello {ctx.get('name', '')},\n\nYour {BRAND} account has been created successfully.\nRegistered e-mail address: {ctx.get('email', '')}\n"
                f"Sign in: {login}\n\nSecurity reminder: never share your password. PromptShield AI staff will never ask for it.\n")
        return subject, text, _wrap("Your account is ready", paras, ("Sign in to PromptShield AI", login), "This is a one-time confirmation of your new account.")
    raise ValueError(f"unknown e-mail template {template!r}")


def queue(db: Any, template: str, to: str, ctx: dict[str, Any], user_id: int | None = None) -> tuple[int, tuple[str, str, str]]:
    """Record a pending delivery. The caller schedules :func:`deliver` after committing."""
    subject, text, html = render(template, ctx)
    row = OutboxMessage(recipient_email=to, subject=subject, body="", template=template, status="queued", user_id=user_id)
    db.add(row)
    db.flush()
    return row.id, (subject, text, html)


def _send(to: str, subject: str, text: str, html: str) -> None:
    s = get_settings()
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.mail_from, to, subject
    msg["Message-ID"] = make_msgid(domain=s.mail_from.rsplit("@", 1)[-1].strip(">") or None)
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    ctx = ssl.create_default_context()
    if s.smtp_security == "ssl":
        server: smtplib.SMTP = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout_seconds, context=ctx)
    else:
        server = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout_seconds)
    with server:
        server.ehlo()
        if s.smtp_security == "starttls":
            server.starttls(context=ctx)
            server.ehlo()
        if s.smtp_username:
            server.login(s.smtp_username, s.smtp_secret())
        server.send_message(msg)


def _safe_error(exc: Exception) -> str:
    """A short, secret-free description for the log (never the message or the password)."""
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        return "SMTP authentication failed (check SMTP_USERNAME / SMTP_PASSWORD)."
    if isinstance(exc, smtplib.SMTPRecipientsRefused):
        return "The mail server refused the recipient address."
    if isinstance(exc, smtplib.SMTPException):
        return f"SMTP error: {type(exc).__name__}."
    if isinstance(exc, (TimeoutError, OSError)):
        return f"Could not reach the mail server ({type(exc).__name__})."
    return f"Delivery failed ({type(exc).__name__})."


def deliver(message_id: int, content: tuple[str, str, str]) -> str:
    """Send a queued message and record the real outcome. Returns the final status."""
    s = get_settings()
    with db_session() as db:
        row = db.get(OutboxMessage, message_id)
        if row is None:
            return "missing"
        row.attempts += 1
        if not s.mail_configured:
            row.status, row.error = "not_configured", "Outgoing e-mail is not configured (set SMTP_HOST and MAIL_FROM)."
        else:
            try:
                _send(row.recipient_email, *content)
                if s.mail_test_relay:
                    row.status, row.error = "captured", "Accepted by the local test relay (MAIL_TEST_RELAY); not delivered to the recipient's inbox."
                else:
                    row.status, row.error = "sent", None
                row.sent_at = datetime.now(timezone.utc)
            except Exception as exc:  # noqa: BLE001 - recorded, never raised to the user
                row.status, row.error = "failed", _safe_error(exc)
        db.commit()
        log.info("e-mail %s template=%s status=%s", row.id, row.template, row.status)
        return row.status
