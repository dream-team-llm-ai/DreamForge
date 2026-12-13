"""Добавляет отметку редакции материала для защиты параллельных правок."""

import sqlalchemy as sa

from alembic import op

revision = "0009_material_revision"
down_revision = "0008_announcements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("materials", sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True))
    op.execute("UPDATE materials SET updated_at = created_at")
    with op.batch_alter_table("materials") as batch:
        batch.alter_column(
            "updated_at",
            existing_type=sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("CURRENT_TIMESTAMP"),
        )


def downgrade() -> None:
    op.drop_column("materials", "updated_at")
