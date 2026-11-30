"""Application settings loaded from environment variables (see .env.example)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(str(REPO_DIR / ".env"), str(BACKEND_DIR / ".env")), extra="ignore")

    environment: str = "development"
    app_name: str = "PromptShield AI"
    app_version: str = "1.0.0"

    database_url: str = f"sqlite:///{BACKEND_DIR / 'data' / 'promptshield.db'}"
    data_dir: Path = BACKEND_DIR / "data"
    frontend_dist: Path = REPO_DIR / "frontend" / "dist"
    test_library_dir: Path = REPO_DIR / "test_library"

    session_ttl_minutes: int = 480
    session_cookie_name: str = "psai_session"
    cookie_secure: bool = False  # set true behind HTTPS
    password_reset_ttl_minutes: int = 30
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    public_base_url: str = "http://localhost:5173"  # externally reachable URL used in e-mailed links
    email_verification_ttl_minutes: int = 60
    verification_resend_per_hour: int = 3

    # Outgoing e-mail (SMTP). Nothing is sent until SMTP_HOST and MAIL_FROM are set; delivery status
    # is recorded honestly as "not_configured" or "failed" instead of pretending a message was sent.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""  # prefer SMTP_PASSWORD_FILE (e.g. a Docker secret)
    smtp_password_file: str = ""
    smtp_security: str = "starttls"  # starttls | ssl | none (none only for a local test relay)
    smtp_timeout_seconds: float = 15.0
    mail_from: str = ""  # e.g. "PromptShield AI <no-reply@your-domain>"
    # True when SMTP_HOST is a local capture relay (e.g. aiosmtpd for tests) that never forwards
    # mail. Messages are then logged as "captured", not "sent", and the UI says so.
    mail_test_relay: bool = False

    # Project owner: the only account allowed to download the private demo-account file.
    owner_email: str = ""
    private_dir: Path = REPO_DIR.parent / "PromptShield-AI-private"

    # Controlled sample target (the only target allowed by default)
    sample_target_url: str = "http://127.0.0.1:8100"
    # Browser address of the sample application's own UI (what a judge opens). Shown, never fetched.
    sample_target_public_url: str = "http://localhost:8100"
    sample_target_harness_token: str = "psai-demo-harness-token-FAKE"
    # Extra explicitly-authorized hosts for custom targets, comma separated (host or host:port).
    allowed_target_hosts: str = ""

    request_timeout_seconds: float = 10.0
    max_request_bytes: int = 1_000_000
    max_test_input_chars: int = 25_000
    max_response_chars: int = 50_000
    max_tests_per_scan: int = 200
    scan_workers: int = 2
    login_rate_limit_per_minute: int = 10
    scan_rate_limit_per_minute: int = 20

    allow_self_registration: bool = True
    seed_demo_data: bool = True
    # Optional fixed demo passwords (used by automated tests). When empty, the seed generates strong
    # random passwords and writes them only to the private account file in PRIVATE_DIR.
    demo_admin_password: str = ""
    demo_tester_password: str = ""
    demo_reviewer_password: str = ""

    @property
    def mail_configured(self) -> bool:
        return bool(self.smtp_host and self.mail_from)

    @property
    def mail_mode(self) -> str:
        """smtp (real delivery) | test_relay (captured locally, never reaches inboxes) | not_configured."""
        if not self.mail_configured:
            return "not_configured"
        return "test_relay" if self.mail_test_relay else "smtp"

    def smtp_secret(self) -> str:
        if self.smtp_password_file:
            try:
                return Path(self.smtp_password_file).read_text(encoding="utf-8").strip()
            except OSError:
                return ""
        return self.smtp_password

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def allowed_host_list(self) -> list[str]:
        return [h.strip().lower() for h in self.allowed_target_hosts.split(",") if h.strip()]

    @property
    def reports_dir(self) -> Path:
        return self.data_dir / "reports"

    @property
    def evidence_dir(self) -> Path:
        return self.data_dir / "evidence"


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    s.data_dir.mkdir(parents=True, exist_ok=True)
    s.reports_dir.mkdir(parents=True, exist_ok=True)
    s.evidence_dir.mkdir(parents=True, exist_ok=True)
    return s
