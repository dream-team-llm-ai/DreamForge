"""Миграция Wave 1.1: команды 5–7, workspace 320:3, общие диалоги и covering-индексы.

Revision ID: 0002_wave1_teams_workspace_dialogs
Revises: 0001_stage1_baseline
Create Date: 2026-12-06 00:06:00
"""

from collections.abc import Sequence
from uuid import uuid4

import sqlalchemy as sa

from alembic import op

revision: str = "0002_wave1_teams_workspace_dialogs"
down_revision: str | Sequence[str] | None = "0001_stage1_baseline"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()

    # 1. Новые таблицы команды 5–7 и серверного пространства 320:3.
    op.create_table(
        "project_members",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("joined_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "user_id", name="uq_project_members_project_user"),
    )
    op.create_index(
        "ix_project_members_project_id", "project_members", ["project_id"], unique=False
    )
    op.create_index("ix_project_members_user_id", "project_members", ["user_id"], unique=False)

    op.create_table(
        "project_workspace",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("project_id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("state_json", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("project_id", "user_id", name="uq_project_workspace_project_user"),
    )
    op.create_index(
        "ix_project_workspace_project_id", "project_workspace", ["project_id"], unique=False
    )
    op.create_index("ix_project_workspace_user_id", "project_workspace", ["user_id"], unique=False)

    op.create_table(
        "user_preferences",
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("theory_seen_tools_json", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )

    # 2. Backfill владельцев существующих проектов в project_members.
    project_rows = bind.execute(sa.text("SELECT id, owner_id, created_at FROM projects")).fetchall()
    if project_rows:
        bind.execute(
            sa.text(
                """
                INSERT INTO project_members (id, project_id, user_id, role, joined_at)
                VALUES (:id, :project_id, :user_id, 'owner', :joined_at)
                ON CONFLICT(project_id, user_id) DO NOTHING
                """
            ),
            [
                {
                    "id": str(uuid4()),
                    "project_id": row[0],
                    "user_id": row[1],
                    "joined_at": row[2],
                }
                for row in project_rows
            ],
        )

    # 3. dialogs.last_activity_at + индекс сортировки диалогов.
    op.add_column(
        "dialogs", sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.execute(sa.text("UPDATE dialogs SET last_activity_at = COALESCE(updated_at, created_at)"))
    with op.batch_alter_table("dialogs") as batch_op:
        batch_op.alter_column(
            "last_activity_at", existing_type=sa.DateTime(timezone=True), nullable=False
        )
    op.create_index(
        "ix_dialogs_project_activity_id",
        "dialogs",
        ["project_id", "last_activity_at", "id"],
        unique=False,
    )

    # 4. Подготовка agent_runs: закрываем лишние running на одном dialog_id перед unique-индексом.
    running_rows = bind.execute(
        sa.text(
            "SELECT turn_id, dialog_id FROM agent_runs WHERE status = 'running' "
            "ORDER BY created_at DESC, rowid DESC"
        )
    ).fetchall()
    seen_dialogs: set[str] = set()
    stale_turn_ids: list[str] = []
    for turn_id, dialog_id in running_rows:
        if dialog_id in seen_dialogs:
            stale_turn_ids.append(turn_id)
        else:
            seen_dialogs.add(dialog_id)
    if stale_turn_ids:
        for turn_id in stale_turn_ids:
            bind.execute(
                sa.text(
                    "UPDATE agent_runs SET status = 'failed', error_code = 'LLM_TIMEOUT', "
                    "finished_at = COALESCE(finished_at, created_at) WHERE turn_id = :turn_id"
                ),
                {"turn_id": turn_id},
            )

    op.drop_index("uq_agent_runs_running", table_name="agent_runs")
    op.drop_index("uq_agent_runs_succeeded", table_name="agent_runs")
    with op.batch_alter_table("agent_runs") as batch_op:
        batch_op.drop_constraint("uq_agent_runs_attempt", type_="unique")
        batch_op.create_unique_constraint(
            "uq_agent_runs_attempt",
            ["dialog_id", "owner_id", "client_message_id", "attempt_no"],
        )

    op.create_index(
        "uq_agent_runs_running",
        "agent_runs",
        ["dialog_id"],
        unique=True,
        sqlite_where=sa.text("status = 'running'"),
    )
    op.create_index(
        "uq_agent_runs_succeeded",
        "agent_runs",
        ["dialog_id", "owner_id", "client_message_id"],
        unique=True,
        sqlite_where=sa.text("status = 'succeeded'"),
    )
    op.create_index(
        "ix_agent_runs_budget_global",
        "agent_runs",
        ["created_at", "status", "model_requests_cnt"],
        unique=False,
    )
    op.create_index(
        "ix_agent_runs_budget_user",
        "agent_runs",
        ["owner_id", "created_at", "status", "model_requests_cnt"],
        unique=False,
    )

    # 5. messages.author_user_id + CHECK + (dialog_id, author_user_id, client_message_id).
    op.add_column("messages", sa.Column("author_user_id", sa.String(length=36), nullable=True))
    op.execute(
        sa.text(
            """
            UPDATE messages
            SET author_user_id = (
                SELECT projects.owner_id
                FROM dialogs
                JOIN projects ON projects.id = dialogs.project_id
                WHERE dialogs.id = messages.dialog_id
            )
            WHERE role = 'user' AND author_user_id IS NULL
            """
        )
    )
    with op.batch_alter_table("messages") as batch_op:
        batch_op.drop_constraint("uq_messages_dialog_client_msg", type_="unique")
        batch_op.create_foreign_key(
            "fk_messages_author_user_id_users",
            "users",
            ["author_user_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch_op.create_check_constraint(
            "user_author_not_null",
            "role != 'user' OR author_user_id IS NOT NULL",
        )
        batch_op.create_unique_constraint(
            "uq_messages_dialog_author_client_msg",
            ["dialog_id", "author_user_id", "client_message_id"],
        )


def downgrade() -> None:
    with op.batch_alter_table("messages") as batch_op:
        batch_op.drop_constraint("uq_messages_dialog_author_client_msg", type_="unique")
        batch_op.drop_constraint("user_author_not_null", type_="check")
        batch_op.drop_constraint("fk_messages_author_user_id_users", type_="foreignkey")
        batch_op.create_unique_constraint(
            "uq_messages_dialog_client_msg",
            ["dialog_id", "client_message_id"],
        )
        batch_op.drop_column("author_user_id")

    op.drop_index("ix_agent_runs_budget_user", table_name="agent_runs")
    op.drop_index("ix_agent_runs_budget_global", table_name="agent_runs")
    op.drop_index("uq_agent_runs_succeeded", table_name="agent_runs")
    op.drop_index("uq_agent_runs_running", table_name="agent_runs")
    with op.batch_alter_table("agent_runs") as batch_op:
        batch_op.drop_constraint("uq_agent_runs_attempt", type_="unique")
        batch_op.create_unique_constraint(
            "uq_agent_runs_attempt",
            ["dialog_id", "client_message_id", "attempt_no"],
        )
    op.create_index(
        "uq_agent_runs_running",
        "agent_runs",
        ["dialog_id", "client_message_id"],
        unique=True,
        sqlite_where=sa.text("status = 'running'"),
    )
    op.create_index(
        "uq_agent_runs_succeeded",
        "agent_runs",
        ["dialog_id", "client_message_id"],
        unique=True,
        sqlite_where=sa.text("status = 'succeeded'"),
    )

    op.drop_index("ix_dialogs_project_activity_id", table_name="dialogs")
    op.drop_column("dialogs", "last_activity_at")

    op.drop_table("user_preferences")
    op.drop_index("ix_project_workspace_user_id", table_name="project_workspace")
    op.drop_index("ix_project_workspace_project_id", table_name="project_workspace")
    op.drop_table("project_workspace")
    op.drop_index("ix_project_members_user_id", table_name="project_members")
    op.drop_index("ix_project_members_project_id", table_name="project_members")
    op.drop_table("project_members")
