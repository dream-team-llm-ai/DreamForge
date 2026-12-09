"""Миграция Wave 2.2: backlog_items, sprints, sprint_items, team_reviews и multi-target ai_drafts.

Revision ID: 0004_wave2_backlog_sprints_reviews
Revises: 0003_wave2_materials_research
Create Date: 2026-12-09 00:04:00
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0004_wave2_backlog_sprints_reviews"
down_revision: str | Sequence[str] | None = "0003_wave2_materials_research"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "backlog_items",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("item_type", sa.String(length=32), nullable=False),
        sa.Column("priority", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("epic", sa.String(length=200), nullable=False),
        sa.Column("assignee_user_id", sa.String(length=36), nullable=True),
        sa.Column("executor", sa.String(length=32), nullable=False),
        sa.Column("executor_reason", sa.Text(), nullable=False),
        sa.Column("estimate_hours", sa.Float(), nullable=True),
        sa.Column("story_points", sa.Integer(), nullable=True),
        sa.Column("acceptance_criteria_json", sa.JSON(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["assignee_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_backlog_items_project_id", "backlog_items", ["project_id"], unique=False)
    op.create_index(
        "ix_backlog_items_assignee_user_id", "backlog_items", ["assignee_user_id"], unique=False
    )
    op.create_index(
        "ix_backlog_items_project_pos",
        "backlog_items",
        ["project_id", "position", "id"],
        unique=False,
    )

    op.create_table(
        "sprints",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("goal", sa.Text(), nullable=False),
        sa.Column("start_date", sa.String(length=32), nullable=True),
        sa.Column("end_date", sa.String(length=32), nullable=True),
        sa.Column("team_availability_json", sa.JSON(), nullable=False),
        sa.Column("capacity_unit", sa.String(length=16), nullable=False),
        sa.Column("capacity_limit", sa.Float(), nullable=False),
        sa.Column("implementation_plan_json", sa.JSON(), nullable=False),
        sa.Column("definition_of_done", sa.Text(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "number", name="uq_sprints_project_number"),
    )
    op.create_index("ix_sprints_project_id", "sprints", ["project_id"], unique=False)
    op.create_index(
        "uq_sprints_project_active",
        "sprints",
        ["project_id"],
        unique=True,
        sqlite_where=sa.text("status = 'active'"),
    )

    op.create_table(
        "sprint_items",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("sprint_id", sa.String(length=36), nullable=False),
        sa.Column("backlog_item_id", sa.String(length=36), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["backlog_item_id"], ["backlog_items.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["sprint_id"], ["sprints.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "sprint_id", "backlog_item_id", name="uq_sprint_items_sprint_backlog_item"
        ),
    )
    op.create_index("ix_sprint_items_sprint_id", "sprint_items", ["sprint_id"], unique=False)
    op.create_index(
        "ix_sprint_items_backlog_item_id", "sprint_items", ["backlog_item_id"], unique=False
    )

    op.create_table(
        "team_reviews",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("sprint_id", sa.String(length=36), nullable=True),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("review_date", sa.String(length=32), nullable=False),
        sa.Column("author_user_id", sa.String(length=36), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data_json", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["author_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["sprint_id"], ["sprints.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_team_reviews_project_id", "team_reviews", ["project_id"], unique=False)
    op.create_index("ix_team_reviews_sprint_id", "team_reviews", ["sprint_id"], unique=False)
    op.create_index(
        "ix_team_reviews_author_user_id", "team_reviews", ["author_user_id"], unique=False
    )
    op.create_index(
        "ix_team_reviews_project_date",
        "team_reviews",
        ["project_id", "review_date", "created_at"],
        unique=False,
    )

    op.add_column("artifact_versions", sa.Column("rationale", sa.Text(), nullable=True))

    op.add_column("ai_drafts", sa.Column("target_kind", sa.String(length=32), nullable=True))
    op.add_column("ai_drafts", sa.Column("target_id", sa.String(length=36), nullable=True))
    op.execute(sa.text("UPDATE ai_drafts SET target_kind = 'artifact' WHERE target_kind IS NULL"))
    with op.batch_alter_table("ai_drafts") as batch_op:
        batch_op.alter_column("target_kind", existing_type=sa.String(length=32), nullable=False)


def downgrade() -> None:
    with op.batch_alter_table("ai_drafts") as batch_op:
        batch_op.drop_column("target_id")
        batch_op.drop_column("target_kind")

    with op.batch_alter_table("artifact_versions") as batch_op:
        batch_op.drop_column("rationale")

    op.drop_index("ix_team_reviews_project_date", table_name="team_reviews")
    op.drop_index("ix_team_reviews_author_user_id", table_name="team_reviews")
    op.drop_index("ix_team_reviews_sprint_id", table_name="team_reviews")
    op.drop_index("ix_team_reviews_project_id", table_name="team_reviews")
    op.drop_table("team_reviews")

    op.drop_index("ix_sprint_items_backlog_item_id", table_name="sprint_items")
    op.drop_index("ix_sprint_items_sprint_id", table_name="sprint_items")
    op.drop_table("sprint_items")

    op.drop_index("uq_sprints_project_active", table_name="sprints")
    op.drop_index("ix_sprints_project_id", table_name="sprints")
    op.drop_table("sprints")

    op.drop_index("ix_backlog_items_project_pos", table_name="backlog_items")
    op.drop_index("ix_backlog_items_assignee_user_id", table_name="backlog_items")
    op.drop_index("ix_backlog_items_project_id", table_name="backlog_items")
    op.drop_table("backlog_items")
