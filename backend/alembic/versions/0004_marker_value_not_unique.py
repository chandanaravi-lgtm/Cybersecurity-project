"""canary marker values may repeat across executions (disclosure check target-owned markers)

Per-test markers are freshly generated, but the disclosure check markers belong to the sample
target and are recorded again for every DLP-006 execution. Markers are looked up by execution,
so the value only needs an index, not a unique constraint.

Revision ID: 0004_marker_value_not_unique
Revises: 0003_review_indexes
"""
from __future__ import annotations

from alembic import op

revision = "0004_marker_value_not_unique"
down_revision = "0003_review_indexes"
branch_labels = None
depends_on = None

# 0001 created the constraint without a name; this convention names it when SQLite reflects it.
NAMING = {"uq": "uq_%(table_name)s_%(column_0_name)s"}


def _unique_name() -> str:
    return "canary_markers_marker_value_key" if op.get_bind().dialect.name == "postgresql" else "uq_canary_markers_marker_value"


def upgrade() -> None:
    with op.batch_alter_table("canary_markers", naming_convention=NAMING, recreate="auto") as batch:
        batch.drop_constraint(_unique_name(), type_="unique")
        batch.create_index("ix_canary_markers_marker_value", ["marker_value"])


def downgrade() -> None:
    with op.batch_alter_table("canary_markers", naming_convention=NAMING, recreate="auto") as batch:
        batch.drop_index("ix_canary_markers_marker_value")
        batch.create_unique_constraint(_unique_name(), ["marker_value"])
