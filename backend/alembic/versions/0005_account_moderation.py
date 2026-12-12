"""Добавляет настройки аккаунта, модерацию и счётчики токенов."""

import sqlalchemy as sa

from alembic import op

revision = "0005_account_moderation"
down_revision = "0004_wave2_backlog_sprints_reviews"
branch_labels = None
depends_on = None

_FK_CONVENTION = {"fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s"}
_AUTHOR_FK = "fk_artifact_versions_created_by_users"
_MESSAGE_AUTHOR_CHECK = "ck_messages_user_author_not_null"


def upgrade() -> None:
    op.add_column("users", sa.Column("username", sa.String(32), nullable=True))
    op.add_column("users", sa.Column("avatar_url", sa.Text(), nullable=True))
    op.add_column(
        "users", sa.Column("auth_version", sa.Integer(), server_default="0", nullable=False)
    )
    op.add_column("users", sa.Column("banned_until", sa.DateTime(timezone=True), nullable=True))
    op.add_column("users", sa.Column("ban_reason", sa.String(300), nullable=True))
    op.add_column("users", sa.Column("terms_version", sa.String(24), nullable=True))
    op.add_column("users", sa.Column("privacy_version", sa.String(24), nullable=True))
    op.add_column(
        "users", sa.Column("legal_accepted_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.add_column("agent_runs", sa.Column("prompt_tokens", sa.Integer(), nullable=True))
    op.add_column("agent_runs", sa.Column("completion_tokens", sa.Integer(), nullable=True))
    op.create_table(
        "moderation_events",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("actor_id", sa.String(36), nullable=False),
        sa.Column("target_id", sa.String(36), nullable=False),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("reason", sa.String(300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_moderation_events_target_id", "moderation_events", ["target_id"])
    with op.batch_alter_table("artifact_versions", naming_convention=_FK_CONVENTION) as batch:
        batch.drop_constraint(_AUTHOR_FK, type_="foreignkey")
        batch.alter_column("created_by", existing_type=sa.String(36), nullable=True)
        batch.create_foreign_key(_AUTHOR_FK, "users", ["created_by"], ["id"], ondelete="SET NULL")
    op.add_column(
        "messages", sa.Column("author_erased", sa.Boolean(), server_default="0", nullable=False)
    )
    with op.batch_alter_table("messages") as batch:
        batch.drop_constraint(op.f(_MESSAGE_AUTHOR_CHECK), type_="check")
        batch.create_check_constraint(
            op.f(_MESSAGE_AUTHOR_CHECK),
            "role != 'user' OR author_user_id IS NOT NULL OR author_erased = 1",
        )


def downgrade() -> None:
    connection = op.get_bind()
    has_erased_messages = connection.scalar(
        sa.text("SELECT 1 FROM messages WHERE author_erased = 1 LIMIT 1")
    )
    has_erased_versions = connection.scalar(
        sa.text("SELECT 1 FROM artifact_versions WHERE created_by IS NULL LIMIT 1")
    )
    if has_erased_messages or has_erased_versions:
        raise RuntimeError(
            "Для отката после удаления аккаунта восстановите резервную копию до миграции"
        )
    with op.batch_alter_table("messages") as batch:
        batch.drop_constraint(op.f(_MESSAGE_AUTHOR_CHECK), type_="check")
        batch.create_check_constraint(
            op.f(_MESSAGE_AUTHOR_CHECK), "role != 'user' OR author_user_id IS NOT NULL"
        )
        batch.drop_column("author_erased")
    with op.batch_alter_table("artifact_versions", naming_convention=_FK_CONVENTION) as batch:
        batch.drop_constraint(_AUTHOR_FK, type_="foreignkey")
        batch.alter_column("created_by", existing_type=sa.String(36), nullable=False)
        batch.create_foreign_key(_AUTHOR_FK, "users", ["created_by"], ["id"], ondelete="CASCADE")
    op.drop_table("moderation_events")
    op.drop_column("agent_runs", "completion_tokens")
    op.drop_column("agent_runs", "prompt_tokens")
    op.drop_index("ix_users_username", table_name="users")
    for column in (
        "legal_accepted_at",
        "privacy_version",
        "terms_version",
        "ban_reason",
        "banned_until",
        "auth_version",
        "avatar_url",
        "username",
    ):
        op.drop_column("users", column)
