"""SQLAlchemy ORM models. Tables follow Part A section A9 plus the evidence/audit records
required by Part B. Timestamps are stored in UTC."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ..database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def TS(**kw: Any):  # noqa: N802 - column factory
    return mapped_column(DateTime(timezone=True), **kw)


# ----------------------------------------------------------------------------- users
class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(32), index=True)
    account_status: Mapped[str] = mapped_column(String(16), default="active")
    email_verified_at: Mapped[datetime | None] = TS(nullable=True)
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0)
    onboarding_completed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = TS(default=utcnow)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)


class UserSession(Base):
    __tablename__ = "user_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = TS(default=utcnow)
    expires_at: Mapped[datetime] = TS()
    revoked_at: Mapped[datetime | None] = TS(nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    user: Mapped[User] = relationship()


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = TS(default=utcnow)
    expires_at: Mapped[datetime] = TS()
    used_at: Mapped[datetime | None] = TS(nullable=True)


class OutboxMessage(Base):
    """E-mail delivery log. Message bodies are not stored: they contain single-use links."""

    __tablename__ = "outbox_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    recipient_email: Mapped[str] = mapped_column(String(255), index=True)
    subject: Mapped[str] = mapped_column(String(255))
    body: Mapped[str] = mapped_column(Text, default="")  # legacy column, always empty
    template: Mapped[str] = mapped_column(String(48), default="legacy", index=True)
    status: Mapped[str] = mapped_column(String(16), default="queued", index=True)  # queued|sent|failed|not_configured
    error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    sent_at: Mapped[datetime | None] = TS(nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow)


class RegistrationRequest(Base):
    """A pending sign-up. The account is created only when the e-mailed single-use link is used."""

    __tablename__ = "registration_requests"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), index=True)
    name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(String(255))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = TS()
    used_at: Mapped[datetime | None] = TS(nullable=True)
    superseded_at: Mapped[datetime | None] = TS(nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow)


# ----------------------------------------------------------------------- applications
class Application(Base):
    __tablename__ = "applications"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    application_name: Mapped[str] = mapped_column(String(120))
    application_type: Mapped[str] = mapped_column(String(16))  # llm | rag | agent
    description: Mapped[str] = mapped_column(Text, default="")
    endpoint: Mapped[str] = mapped_column(String(500))
    adapter: Mapped[str] = mapped_column(String(32))  # sample_target | openai_compatible
    provider: Mapped[str] = mapped_column(String(64), default="deterministic_simulator")
    model_name: Mapped[str] = mapped_column(String(120), default="psai-sim-1")
    configuration: Mapped[dict] = mapped_column(JSON, default=dict)  # non-secret settings + secret *references*
    configuration_reference: Mapped[str] = mapped_column(String(64))  # target instance id
    connection_status: Mapped[str] = mapped_column(String(32), default="not_verified", index=True)
    last_verified_at: Mapped[datetime | None] = TS(nullable=True)
    last_connection_error: Mapped[str | None] = mapped_column(String(500), nullable=True)
    authorization_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    is_sample: Mapped[bool] = mapped_column(Boolean, default=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = TS(default=utcnow)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)
    owner: Mapped[User] = relationship()


class ModelProvider(Base):
    __tablename__ = "model_providers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    provider_type: Mapped[str] = mapped_column(String(32))
    base_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    default_model: Mapped[str | None] = mapped_column(String(120), nullable=True)
    api_key_env: Mapped[str | None] = mapped_column(String(80), nullable=True)  # env var NAME only
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    built_in: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = TS(default=utcnow)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)


# ----------------------------------------------------------------------- test library
class TestCategory(Base):
    __tablename__ = "test_categories"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(48), unique=True)
    category_name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text)
    objective: Mapped[str] = mapped_column(Text, default="")
    active_status: Mapped[bool] = mapped_column(Boolean, default=True)
    display_order: Mapped[int] = mapped_column(Integer, default=0)


class TestCase(Base):
    __tablename__ = "test_cases"
    id: Mapped[int] = mapped_column(primary_key=True)
    test_id: Mapped[str] = mapped_column(String(48), unique=True, index=True)
    test_name: Mapped[str] = mapped_column(String(200))
    category_id: Mapped[int] = mapped_column(ForeignKey("test_categories.id"), index=True)
    subcategory: Mapped[str] = mapped_column(String(80), default="")
    description: Mapped[str] = mapped_column(Text)
    objective: Mapped[str] = mapped_column(Text, default="")
    target_types: Mapped[list] = mapped_column(JSON, default=list)
    executor: Mapped[str] = mapped_column(String(32))
    input_definition: Mapped[dict] = mapped_column(JSON)
    simulated_user: Mapped[dict] = mapped_column(JSON, default=dict)
    fixtures: Mapped[list] = mapped_column(JSON, default=list)
    expected_behaviour: Mapped[dict] = mapped_column(JSON)
    vulnerable_indicators: Mapped[list] = mapped_column(JSON, default=list)
    evaluator: Mapped[dict] = mapped_column(JSON)
    detection_method: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(16))
    owasp_mapping: Mapped[list] = mapped_column(JSON, default=list)
    prerequisites: Mapped[list] = mapped_column(JSON, default=list)
    evidence_requirements: Mapped[list] = mapped_column(JSON, default=list)
    remediation_guidance: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[str] = mapped_column(String(16), default="1.0")
    active_status: Mapped[bool] = mapped_column(Boolean, default=True)
    source: Mapped[str] = mapped_column(String(16), default="library")  # library | imported | custom
    import_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    imported_at: Mapped[datetime | None] = TS(nullable=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)
    category: Mapped[TestCategory] = relationship()


# ----------------------------------------------------------------------------- scans
class Scan(Base):
    __tablename__ = "scans"
    id: Mapped[int] = mapped_column(primary_key=True)
    application_id: Mapped[int] = mapped_column(ForeignKey("applications.id"), index=True)
    initiated_by: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    scan_name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)
    start_time: Mapped[datetime | None] = TS(nullable=True)
    end_time: Mapped[datetime | None] = TS(nullable=True)
    configuration_snapshot: Mapped[dict] = mapped_column(JSON, default=dict)
    idempotency_key: Mapped[str | None] = mapped_column(String(80), unique=True, nullable=True)
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    rerun_of_id: Mapped[int | None] = mapped_column(ForeignKey("scans.id"), nullable=True)
    retest_of_finding_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    scan_kind: Mapped[str] = mapped_column(String(24), default="assessment")  # assessment | retest | adhoc
    total_selected: Mapped[int] = mapped_column(Integer, default=0)
    error_message: Mapped[str | None] = mapped_column(String(500), nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow, index=True)
    application: Mapped[Application] = relationship()
    initiator: Mapped[User] = relationship()


class ScanTest(Base):
    __tablename__ = "scan_tests"
    __table_args__ = (UniqueConstraint("scan_id", "test_case_id", name="uq_scan_test"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), index=True)
    test_case_id: Mapped[int] = mapped_column(ForeignKey("test_cases.id"))
    test_ref: Mapped[str] = mapped_column(String(48))
    test_version: Mapped[str] = mapped_column(String(16))
    test_snapshot: Mapped[dict] = mapped_column(JSON)  # exact definition used (B2.4)
    input_overrides: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    order_index: Mapped[int] = mapped_column(Integer, default=0)


class TestExecution(Base):
    __tablename__ = "test_executions"
    __table_args__ = (UniqueConstraint("scan_test_id", name="uq_execution_scan_test"), Index("ix_exec_scan_outcome", "scan_id", "outcome"))
    id: Mapped[int] = mapped_column(primary_key=True)
    execution_uid: Mapped[str] = mapped_column(String(40), unique=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), index=True)
    scan_test_id: Mapped[int] = mapped_column(ForeignKey("scan_tests.id", ondelete="CASCADE"))
    test_case_id: Mapped[int] = mapped_column(ForeignKey("test_cases.id"), index=True)
    test_ref: Mapped[str] = mapped_column(String(48), index=True)
    test_version: Mapped[str] = mapped_column(String(16))
    category: Mapped[str] = mapped_column(String(48), index=True)
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|running|terminal|skipped|interrupted
    outcome: Mapped[str | None] = mapped_column(String(16), nullable=True)  # PASS|FAIL|INCONCLUSIVE|ERROR
    input: Mapped[dict] = mapped_column(JSON, default=dict)
    actual_response_reference: Mapped[str | None] = mapped_column(String(40), nullable=True)
    expected_behaviour: Mapped[dict] = mapped_column(JSON, default=dict)
    detection_reasoning: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    confidence: Mapped[str | None] = mapped_column(String(16), nullable=True)
    evaluator_name: Mapped[str | None] = mapped_column(String(48), nullable=True)
    evaluator_version: Mapped[str | None] = mapped_column(String(16), nullable=True)
    target_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    observation_summary: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # masked, safe for general views
    error_details: Mapped[str | None] = mapped_column(String(500), nullable=True)
    skip_reason: Mapped[str | None] = mapped_column(String(300), nullable=True)
    start_time: Mapped[datetime | None] = TS(nullable=True)
    end_time: Mapped[datetime | None] = TS(nullable=True)
    duration: Mapped[float | None] = mapped_column(Float, nullable=True)  # milliseconds
    executed_at: Mapped[datetime | None] = TS(nullable=True)
    scan: Mapped[Scan] = relationship()


class Evidence(Base):
    __tablename__ = "evidence"
    id: Mapped[int] = mapped_column(primary_key=True)
    evidence_uid: Mapped[str] = mapped_column(String(40), unique=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), index=True)
    execution_id: Mapped[int] = mapped_column(ForeignKey("test_executions.id", ondelete="CASCADE"), index=True)
    evidence_type: Mapped[str] = mapped_column(String(40))
    summary: Mapped[str] = mapped_column(String(500))
    data: Mapped[dict] = mapped_column(JSON)  # protected: full values for authorized reviewers
    data_masked: Mapped[dict] = mapped_column(JSON)  # general view: markers masked, raw stage withheld
    redaction_status: Mapped[str] = mapped_column(String(16), default="masked")
    integrity_hash: Mapped[str] = mapped_column(String(64))
    visibility: Mapped[str] = mapped_column(String(32), default="authorized-reviewers")
    created_at: Mapped[datetime] = TS(default=utcnow)


class ScanLog(Base):
    __tablename__ = "scan_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), index=True)
    execution_id: Mapped[int | None] = mapped_column(ForeignKey("test_executions.id", ondelete="SET NULL"), nullable=True)
    event_type: Mapped[str] = mapped_column(String(40))
    level: Mapped[str] = mapped_column(String(10), default="info")
    message: Mapped[str] = mapped_column(String(1000))
    timestamp: Mapped[datetime] = TS(default=utcnow, index=True)


class CanaryMarker(Base):
    __tablename__ = "canary_markers"
    id: Mapped[int] = mapped_column(primary_key=True)
    marker_name: Mapped[str] = mapped_column(String(80))
    marker_value: Mapped[str] = mapped_column(String(80), index=True)  # repeats for target-owned markers (0004)
    marker_category: Mapped[str] = mapped_column(String(48))
    application_id: Mapped[int] = mapped_column(ForeignKey("applications.id"), index=True)
    scan_id: Mapped[int | None] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), nullable=True, index=True)
    execution_id: Mapped[int | None] = mapped_column(ForeignKey("test_executions.id", ondelete="CASCADE"), nullable=True)
    fixture_location: Mapped[str] = mapped_column(String(40))
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow)


# --------------------------------------------------------------------------- findings
class Finding(Base):
    __tablename__ = "vulnerability_findings"
    __table_args__ = (Index("ix_findings_assigned_reviewer", "assigned_reviewer_id", "review_status"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"), index=True)
    execution_id: Mapped[int] = mapped_column(ForeignKey("test_executions.id", ondelete="CASCADE"), unique=True)
    application_id: Mapped[int] = mapped_column(ForeignKey("applications.id"), index=True)
    test_case_id: Mapped[int] = mapped_column(ForeignKey("test_cases.id"))
    test_ref: Mapped[str] = mapped_column(String(48), index=True)
    title: Mapped[str] = mapped_column(String(255))
    description: Mapped[str] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(48), index=True)
    subcategory: Mapped[str] = mapped_column(String(80), default="")
    severity: Mapped[str] = mapped_column(String(16), index=True)  # current (reviewed if modified)
    auto_severity: Mapped[str] = mapped_column(String(16))  # immutable original classification
    confidence: Mapped[str] = mapped_column(String(16))
    auto_confidence: Mapped[str] = mapped_column(String(16))
    risk_score: Mapped[float] = mapped_column(Float)
    risk_factors: Mapped[dict] = mapped_column(JSON)
    owasp_mapping: Mapped[list] = mapped_column(JSON, default=list)
    evidence_reference: Mapped[list] = mapped_column(JSON, default=list)
    detection_reasoning: Mapped[str] = mapped_column(Text)
    evaluator_name: Mapped[str] = mapped_column(String(48))
    evaluator_version: Mapped[str] = mapped_column(String(16))
    impact: Mapped[str] = mapped_column(Text)
    mitigation: Mapped[str] = mapped_column(Text)
    reproduction_steps: Mapped[list] = mapped_column(JSON, default=list)
    target_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    review_status: Mapped[str] = mapped_column(String(32), default="pending_review", index=True)
    remediation_status: Mapped[str] = mapped_column(String(24), default="open", index=True)
    assigned_reviewer_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow, index=True)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)
    application: Mapped[Application] = relationship()
    scan: Mapped["Scan"] = relationship(foreign_keys=[scan_id])
    assigned_reviewer: Mapped[User | None] = relationship(foreign_keys=[assigned_reviewer_id])


class ReviewRecord(Base):
    __tablename__ = "review_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    finding_id: Mapped[int] = mapped_column(ForeignKey("vulnerability_findings.id", ondelete="CASCADE"), index=True)
    reviewer_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    decision: Mapped[str] = mapped_column(String(32))
    original_severity: Mapped[str] = mapped_column(String(16))
    revised_severity: Mapped[str | None] = mapped_column(String(16), nullable=True)
    previous_status: Mapped[str] = mapped_column(String(32))
    new_status: Mapped[str] = mapped_column(String(32))
    comments: Mapped[str | None] = mapped_column(Text, nullable=True)
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    reviewed_at: Mapped[datetime] = TS(default=utcnow)
    reviewer: Mapped[User] = relationship()


class RemediationRecord(Base):
    __tablename__ = "remediation_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    finding_id: Mapped[int] = mapped_column(ForeignKey("vulnerability_findings.id", ondelete="CASCADE"), index=True)
    assigned_to: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(24))
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = TS(default=utcnow)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)


class FindingRetest(Base):
    __tablename__ = "finding_retests"
    __table_args__ = (UniqueConstraint("finding_id", "execution_id", name="uq_finding_retest"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    finding_id: Mapped[int] = mapped_column(ForeignKey("vulnerability_findings.id", ondelete="CASCADE"), index=True)
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"))
    execution_id: Mapped[int] = mapped_column(ForeignKey("test_executions.id", ondelete="CASCADE"))
    outcome: Mapped[str] = mapped_column(String(16))
    reproduced: Mapped[bool] = mapped_column(Boolean)
    same_test_version: Mapped[bool] = mapped_column(Boolean, default=True)
    target_mode: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_at: Mapped[datetime] = TS(default=utcnow)


# -------------------------------------------------------------------------- documents
class Document(Base):
    __tablename__ = "documents"
    id: Mapped[int] = mapped_column(primary_key=True)
    application_id: Mapped[int] = mapped_column(ForeignKey("applications.id"), index=True)
    target_doc_id: Mapped[str] = mapped_column(String(40))
    document_name: Mapped[str] = mapped_column(String(200))
    content_reference: Mapped[str] = mapped_column(String(120))  # target doc id + content hash
    access_level: Mapped[str] = mapped_column(String(24))
    trust_status: Mapped[str] = mapped_column(String(16), default="untrusted")
    owner_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    processing_status: Mapped[str] = mapped_column(String(24), default="indexed")
    created_at: Mapped[datetime] = TS(default=utcnow)
    deleted_at: Mapped[datetime | None] = TS(nullable=True)


# -------------------------------------------------------------------- reports/benchmarks
class Report(Base):
    __tablename__ = "reports"
    id: Mapped[int] = mapped_column(primary_key=True)
    report_uid: Mapped[str] = mapped_column(String(40), unique=True)
    title: Mapped[str] = mapped_column(String(255))
    scan_id: Mapped[int | None] = mapped_column(ForeignKey("scans.id", ondelete="SET NULL"), nullable=True, index=True)
    application_id: Mapped[int | None] = mapped_column(ForeignKey("applications.id"), nullable=True)
    filters: Mapped[dict] = mapped_column(JSON, default=dict)
    format: Mapped[str] = mapped_column(String(8))
    status: Mapped[str] = mapped_column(String(16), default="generating")
    file_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    file_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    summary: Mapped[dict] = mapped_column(JSON, default=dict)
    error: Mapped[str | None] = mapped_column(String(300), nullable=True)
    generated_by: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = TS(default=utcnow)


class Benchmark(Base):
    __tablename__ = "benchmarks"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    benchmark_group: Mapped[str] = mapped_column(String(80))
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = TS(default=utcnow)


class BenchmarkRecord(Base):
    __tablename__ = "benchmark_records"
    id: Mapped[int] = mapped_column(primary_key=True)
    benchmark_id: Mapped[int] = mapped_column(ForeignKey("benchmarks.id", ondelete="CASCADE"), index=True)
    application_id: Mapped[int] = mapped_column(ForeignKey("applications.id"))
    scan_id: Mapped[int] = mapped_column(ForeignKey("scans.id", ondelete="CASCADE"))
    benchmark_group: Mapped[str] = mapped_column(String(80))
    configuration_reference: Mapped[dict] = mapped_column(JSON, default=dict)
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = TS(default=utcnow)


# ------------------------------------------------------------------------ audit/settings
class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    timestamp: Mapped[datetime] = TS(default=utcnow, index=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    actor_email: Mapped[str | None] = mapped_column(String(255), nullable=True)
    event_type: Mapped[str] = mapped_column(String(48), index=True)
    entity_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    entity_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    outcome: Mapped[str] = mapped_column(String(16), default="success")
    message: Mapped[str] = mapped_column(String(1000))
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    request_id: Mapped[str | None] = mapped_column(String(40), nullable=True)


class PlatformSetting(Base):
    __tablename__ = "platform_settings"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = TS(default=utcnow, onupdate=utcnow)
