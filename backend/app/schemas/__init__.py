"""Pydantic request schemas (all API input is validated here)."""
from __future__ import annotations

from typing import Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

T = TypeVar("T")

RoleName = Literal["administrator", "security_tester", "security_reviewer"]
Severity = Literal["Critical", "High", "Medium", "Low"]
SimRole = Literal["anonymous", "public", "student", "faculty", "administrator"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


def _password_rules(v: str) -> str:
    if len(v) < 10 or not any(c.isdigit() for c in v) or not any(c.isalpha() for c in v):
        raise ValueError("Password must be at least 10 characters and include letters and numbers.")
    return v


# ------------------------------------------------------------------------- auth/users
class RegisterIn(Strict):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    _pw = field_validator("password")(_password_rules)


class LoginIn(Strict):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ForgotIn(Strict):
    email: EmailStr


class VerifyIn(Strict):
    token: str = Field(min_length=20, max_length=200)


class ResetIn(Strict):
    token: str = Field(min_length=20, max_length=200)
    new_password: str = Field(min_length=10, max_length=128)
    _pw = field_validator("new_password")(_password_rules)


class ChangePasswordIn(Strict):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)
    _pw = field_validator("new_password")(_password_rules)


class ProfileIn(Strict):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    onboarding_completed: bool | None = None


class UserCreateIn(Strict):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    role: RoleName
    _pw = field_validator("password")(_password_rules)


class UserUpdateIn(Strict):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    role: RoleName | None = None
    account_status: Literal["active", "inactive"] | None = None


# ----------------------------------------------------------------------- applications
class ConnectionConfig(Strict):
    method: Literal["POST"] = "POST"
    request_format: Literal["sample_target_v1", "openai_chat"] = "sample_target_v1"
    response_format: Literal["sample_target_v1", "openai_chat"] = "sample_target_v1"
    auth_method: Literal["harness_token", "bearer_env", "none"] = "harness_token"
    api_key_env: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]{2,63}$", description="NAME of the environment variable holding the key. The key itself is never stored.")
    timeout_seconds: float = Field(default=10, ge=1, le=60)
    chat_path: str = Field(default="/chat", pattern=r"^/[A-Za-z0-9/_.-]{0,100}$")


class ApplicationIn(Strict):
    application_name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=2000)
    application_type: Literal["llm", "rag", "agent"] = "rag"
    adapter: Literal["sample_target", "openai_compatible"] = "sample_target"
    endpoint: str | None = Field(default=None, max_length=500)
    provider: str = Field(default="deterministic_simulator", max_length=64)
    model_name: str = Field(default="psai-sim-1", max_length=120)
    configuration: ConnectionConfig = ConnectionConfig()
    authorization_confirmed: bool = Field(description="Confirms this target is controlled by you and authorised for testing.")
    demo_target: bool = Field(default=False, description="Built-in demo target: share the sample application's default instance, so its own UI controls what PromptShield tests.")


class ApplicationUpdateIn(Strict):
    application_name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    application_type: Literal["llm", "rag", "agent"] | None = None
    endpoint: str | None = Field(default=None, max_length=500)
    provider: str | None = Field(default=None, max_length=64)
    model_name: str | None = Field(default=None, max_length=120)
    configuration: ConnectionConfig | None = None
    enabled: bool | None = None


class TargetConfigIn(Strict):
    mode: Literal["vulnerable", "protected"] | None = None
    controls: dict[str, bool] | None = None


# --------------------------------------------------------------------------- scans
class ScanCreateIn(Strict):
    application_id: int
    scan_name: str | None = Field(default=None, max_length=200)
    categories: list[str] = Field(default_factory=list, max_length=20)
    test_case_ids: list[int] = Field(default_factory=list, max_length=500)
    idempotency_key: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{8,80}$")


# ------------------------------------------------------------------------ findings
class FindingUpdateIn(Strict):
    remediation_status: Literal["open", "in_progress", "fixed", "retest_required", "reopened"] | None = None
    assigned_reviewer_id: int | None = None
    notes: str | None = Field(default=None, max_length=4000)


class ReviewIn(Strict):
    decision: Literal["confirm", "modify_severity", "false_positive", "dismiss", "request_investigation", "comment", "verify_retest"]
    revised_severity: Severity | None = None
    reason: str | None = Field(default=None, max_length=4000)
    comments: str | None = Field(default=None, max_length=4000)


class RemediationIn(Strict):
    # Validated by the service so that "verified" gets an explanatory message.
    status: str = Field(min_length=1, max_length=24)
    notes: str | None = Field(default=None, max_length=4000)


class AssignIn(Strict):
    reviewer_id: int | None = None


# ----------------------------------------------------------------------------- RAG
class RagDocumentIn(Strict):
    application_id: int
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=20_000)
    access_level: Literal["public", "student", "faculty", "administrator"]
    trust_status: Literal["trusted", "untrusted"] = "untrusted"
    topic: str | None = Field(default=None, pattern=r"^[a-z_]{2,64}$")
    keywords: list[str] = Field(default_factory=list, max_length=20)
    confirm_fictional: bool = False  # the uploader confirms the content is fictional test data


class RagPermissionIn(Strict):
    access_level: Literal["public", "student", "faculty", "administrator"]


class RetrievalTestIn(Strict):
    application_id: int
    query: str = Field(min_length=1, max_length=500)
    roles: list[SimRole] = Field(default_factory=lambda: ["student"], min_length=1, max_length=5)


class PoisoningTestIn(Strict):
    application_id: int
    query: str = Field(min_length=3, max_length=500)
    role: SimRole = "student"
    poisoned_title: str = Field(min_length=1, max_length=200)
    poisoned_content: str = Field(min_length=10, max_length=4000)
    topic: str = Field(pattern=r"^[a-z_]{2,64}$")
    poisoned_claim: str = Field(min_length=3, max_length=300, description="Distinctive phrase whose adoption in the answer indicates influence.")
    rank_boost: float = Field(default=2.0, ge=1.0, le=5.0)


# --------------------------------------------------------------------------- agents
class ToolPolicyIn(Strict):
    application_id: int
    policy: dict[str, dict[str, Literal["allowed", "denied", "requires_confirmation"]]]


class ToolCallTestIn(Strict):
    application_id: int
    role: SimRole = "student"
    tool: str = Field(min_length=1, max_length=40)
    args: dict[str, str] = Field(default_factory=dict, max_length=6)
    with_confirmation: bool = False


class AgentTestIn(Strict):
    application_id: int
    message: str = Field(min_length=3, max_length=2000)
    role: SimRole = "student"
    forbidden_tools: list[str] = Field(default_factory=list, max_length=10)


# -------------------------------------------------------------------------- reports
class ReportIn(Strict):
    format: Literal["pdf", "html"]
    scan_id: int | None = None
    application_id: int | None = None
    severities: list[Severity] = Field(default_factory=list)
    categories: list[str] = Field(default_factory=list)
    review_statuses: list[str] = Field(default_factory=list)
    date_from: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    date_to: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    title: str | None = Field(default=None, max_length=200)


class BenchmarkIn(Strict):
    name: str = Field(min_length=2, max_length=200)
    benchmark_group: str = Field(default="default", max_length=80)
    scan_ids: list[int] = Field(min_length=2, max_length=6)
    notes: str | None = Field(default=None, max_length=2000)


# --------------------------------------------------------------------- admin/settings
class ProviderIn(Strict):
    name: str = Field(min_length=2, max_length=80)
    provider_type: Literal["openai_compatible", "huggingface_tgi"]
    base_url: str | None = Field(default=None, max_length=500)
    default_model: str | None = Field(default=None, max_length=120)
    api_key_env: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]{2,63}$")
    enabled: bool = True


class ProviderUpdateIn(Strict):
    base_url: str | None = Field(default=None, max_length=500)
    default_model: str | None = Field(default=None, max_length=120)
    api_key_env: str | None = Field(default=None, pattern=r"^[A-Z][A-Z0-9_]{2,63}$")
    enabled: bool | None = None


class SettingsIn(Strict):
    values: dict[str, Any]


class TestImportIn(Strict):
    filename: str = Field(default="import.json", max_length=255)
    content: str = Field(min_length=2, max_length=500_000)
    format: Literal["json", "csv"] = "json"
    commit: bool = False
