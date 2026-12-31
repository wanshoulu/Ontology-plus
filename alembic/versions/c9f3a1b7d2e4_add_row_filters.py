# SPDX-FileCopyrightText: Copyright (c) 2026, NVIDIA CORPORATION & AFFILIATES.
# All rights reserved.
# SPDX-License-Identifier: Apache-2.0

"""add row filters

Revision ID: c9f3a1b7d2e4
Revises: d81f3c6a2b47
Create Date: 2026-12-31 10:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB


# revision identifiers, used by Alembic.
revision: str = "c9f3a1b7d2e4"
down_revision: Union[str, Sequence[str], None] = "d81f3c6a2b47"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "row_filter",
        sa.Column(
            "id",
            sa.Text(),
            server_default=sa.text("(gen_random_uuid())::text"),
            nullable=False,
        ),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("database", sa.Text(), nullable=False),
        sa.Column("schema_name", sa.Text(), nullable=True),
        sa.Column("table_name", sa.Text(), nullable=False),
        sa.Column("column_name", sa.Text(), nullable=False),
        sa.Column("allowed_values", JSONB(), nullable=False),
        sa.Column("owner_id", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_row_filter")),
    )
    op.create_index(
        "uq_row_filter_name_lower",
        "row_filter",
        [sa.literal_column("lower(TRIM(BOTH FROM name))")],
        unique=True,
    )
    op.create_table(
        "row_filter__member",
        sa.Column("filter_id", sa.Text(), nullable=False),
        sa.Column("member_id", sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(
            ["filter_id"],
            ["row_filter.id"],
            name=op.f("fk_row_filter__member_filter_id_row_filter"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("filter_id", "member_id", name=op.f("pk_row_filter__member")),
    )
    op.create_index(
        "ix_row_filter__member_member_id",
        "row_filter__member",
        ["member_id"],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_row_filter__member_member_id", table_name="row_filter__member")
    op.drop_table("row_filter__member")
    op.drop_index("uq_row_filter_name_lower", table_name="row_filter")
    op.drop_table("row_filter")
