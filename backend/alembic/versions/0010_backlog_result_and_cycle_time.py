"""Добавляет ссылку на результат и метки цикла выполнения задач в бэклоге."""

import sqlalchemy as sa

from alembic import op

revision = "0010_backlog_result_and_cycle_time"
down_revision = "0009_material_revision"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("backlog_items", sa.Column("result_url", sa.String(length=500), nullable=True))
    op.add_column(
        "backlog_items",
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "backlog_items",
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("backlog_items", "completed_at")
    op.drop_column("backlog_items", "started_at")
    op.drop_column("backlog_items", "result_url")
