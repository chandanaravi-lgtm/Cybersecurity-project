"""indexes for reviewer queues and review history

Revision ID: 0003_review_indexes
Revises: 0002_email_verification
"""
from __future__ import annotations

from alembic import op

revision = "0003_review_indexes"
down_revision = "0002_email_verification"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # "Reviewed by me" and review history filter by reviewer (previously a full table scan);
    # "Assigned to me" filters findings by the assigned reviewer.
    op.create_index("ix_review_records_reviewer_id", "review_records", ["reviewer_id"])
    op.create_index("ix_findings_assigned_reviewer", "vulnerability_findings", ["assigned_reviewer_id", "review_status"])
    op.create_index("ix_outbox_messages_user_id", "outbox_messages", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_outbox_messages_user_id", "outbox_messages")
    op.drop_index("ix_findings_assigned_reviewer", "vulnerability_findings")
    op.drop_index("ix_review_records_reviewer_id", "review_records")
