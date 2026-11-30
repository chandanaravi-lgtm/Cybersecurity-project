"""e-mail verification, delivery log and pending registrations

Revision ID: 0002_email_verification
Revises: 0001_initial
"""
from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0002_email_verification"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as b:
        b.add_column(sa.Column("email_verified_at", sa.DateTime(timezone=True), nullable=True))
    # Accounts that existed before verification was introduced were created by the seed or an administrator.
    op.execute("UPDATE users SET email_verified_at = created_at")
    with op.batch_alter_table("outbox_messages") as b:
        b.add_column(sa.Column("template", sa.String(48), nullable=False, server_default="legacy"))
        b.add_column(sa.Column("status", sa.String(16), nullable=False, server_default="queued"))
        b.add_column(sa.Column("error", sa.String(300), nullable=True))
        b.add_column(sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"))
        b.add_column(sa.Column("user_id", sa.Integer(), nullable=True))
        b.create_foreign_key("fk_outbox_messages_user_id", "users", ["user_id"], ["id"], ondelete="SET NULL")
        b.add_column(sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True))
        b.create_index("ix_outbox_messages_template", ["template"])
        b.create_index("ix_outbox_messages_status", ["status"])
    # Old demonstration-outbox rows held reset links in plain text: remove them.
    op.execute("UPDATE outbox_messages SET body = '', status = 'not_configured'")
    op.create_table(
        "registration_requests",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("email", sa.String(255), nullable=False, index=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("superseded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("registration_requests")
    with op.batch_alter_table("outbox_messages") as b:
        b.drop_index("ix_outbox_messages_status")
        b.drop_index("ix_outbox_messages_template")
        b.drop_constraint("fk_outbox_messages_user_id", type_="foreignkey")
        for c in ("sent_at", "user_id", "attempts", "error", "status", "template"):
            b.drop_column(c)
    with op.batch_alter_table("users") as b:
        b.drop_column("email_verified_at")
