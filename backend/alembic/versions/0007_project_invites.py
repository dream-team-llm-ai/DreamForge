"""Добавляет отзывные приглашения в проекты."""

import sqlalchemy as sa

from alembic import op

revision = "0007_project_invites"
down_revision = "0006_email_codes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "project_invites",
        sa.Column("project_id", sa.String(36), nullable=False),
        sa.Column("created_by", sa.String(36), nullable=False),
        sa.Column("token_digest", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("project_id"),
        sa.UniqueConstraint("token_digest"),
    )


def downgrade() -> None:
    op.drop_table("project_invites")
