"""Миграция Wave 2.1: статус проведения, дата, привязка к плану и автор материала.

Revision ID: 0003_wave2_materials_research
Revises: 0002_wave1_teams_workspace_dialogs
Create Date: 2026-12-09 00:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0003_wave2_materials_research"
down_revision: str | Sequence[str] | None = "0002_wave1_teams_workspace_dialogs"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Расширяет materials полями планирования/проведения и авторством (ON DELETE SET NULL)."""
    op.add_column("materials", sa.Column("status", sa.String(length=32), nullable=True))
    op.add_column("materials", sa.Column("conducted_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("materials", sa.Column("plan_action_ref", sa.String(length=255), nullable=True))
    op.add_column("materials", sa.Column("created_by", sa.String(length=36), nullable=True))

    op.execute(sa.text("UPDATE materials SET status = 'conducted' WHERE status IS NULL"))

    with op.batch_alter_table("materials") as batch_op:
        batch_op.alter_column("status", existing_type=sa.String(length=32), nullable=False)
        batch_op.create_foreign_key(
            "fk_materials_created_by_users",
            "users",
            ["created_by"],
            ["id"],
            ondelete="SET NULL",
        )


def downgrade() -> None:
    """Откатывает расширение таблицы materials до схемы Wave 1.1."""
    with op.batch_alter_table("materials") as batch_op:
        batch_op.drop_constraint("fk_materials_created_by_users", type_="foreignkey")
        batch_op.drop_column("created_by")
        batch_op.drop_column("plan_action_ref")
        batch_op.drop_column("conducted_at")
        batch_op.drop_column("status")
