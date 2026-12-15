"""TDD-тесты Alembic: чистая БД, копия Stage 1 без CASCADE-потери и covering-индексы."""

import sqlite3
from pathlib import Path

import pytest
from alembic.config import Config

from alembic import command

_BACKEND_DIR = Path(__file__).resolve().parents[1]
_ALEMBIC_INI = _BACKEND_DIR / "alembic.ini"


def _make_alembic_config(db_path: Path) -> Config:
    cfg = Config(str(_ALEMBIC_INI))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path.as_posix()}")
    return cfg


def test_alembic_upgrade_head_on_empty_db(tmp_path: Path) -> None:
    """Чистая БД проходит миграции до head со всеми 12 таблицами и без FK-ошибок."""
    db_path = tmp_path / "empty.sqlite"
    cfg = _make_alembic_config(db_path)

    command.upgrade(cfg, "head")

    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        assert {
            "users",
            "projects",
            "project_members",
            "project_workspace",
            "user_preferences",
            "artifacts",
            "artifact_versions",
            "materials",
            "dialogs",
            "messages",
            "ai_drafts",
            "agent_runs",
            "backlog_items",
            "sprints",
            "sprint_items",
            "team_reviews",
            "moderation_events",
            "email_codes",
            "project_invites",
            "announcements",
            "announcement_reads",
            "alembic_version",
        }.issubset(tables)
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        version = conn.execute("SELECT version_num FROM alembic_version").fetchone()
        assert version == ("0010_backlog_result_and_cycle_time",)

        backlog_cols = {
            row[1]: row[3] for row in conn.execute("PRAGMA table_info(backlog_items)").fetchall()
        }
        assert backlog_cols["result_url"] == 0
        assert backlog_cols["started_at"] == 0
        assert backlog_cols["completed_at"] == 0

    # Проверяем обратимость 0010 -> 0009 -> head, а также 0003/0002/0001 -> head.
    command.downgrade(cfg, "0009_material_revision")
    with sqlite3.connect(db_path) as conn:
        cols_0009 = {row[1] for row in conn.execute("PRAGMA table_info(backlog_items)").fetchall()}
        assert {"result_url", "started_at", "completed_at"}.isdisjoint(cols_0009)
    command.upgrade(cfg, "head")
    command.downgrade(cfg, "0003_wave2_materials_research")
    command.upgrade(cfg, "head")
    command.downgrade(cfg, "0002_wave1_teams_workspace_dialogs")
    command.upgrade(cfg, "head")
    command.downgrade(cfg, "0001_stage1_baseline")
    command.upgrade(cfg, "head")
    command.check(cfg)


def test_alembic_upgrade_populated_stage1_preserves_drafts_and_constraints(
    tmp_path: Path,
) -> None:
    """Миграция заполненной Stage 1 БД сохраняет ai_drafts/reply_to_id и чинит ограничения."""
    db_path = tmp_path / "stage1_copy.sqlite"
    cfg = _make_alembic_config(db_path)

    # 1. Поднимаем точную схему Stage 1 (0001) и наполняем данными.
    command.upgrade(cfg, "0001_stage1_baseline")

    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute(
            "INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            ("u1", "Владелец", "owner@example.com", "hash1", "2026-12-01 10:00:00+00:00"),
        )
        conn.execute(
            "INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            ("u2", "Участник", "member@example.com", "hash2", "2026-12-01 10:05:00+00:00"),
        )
        conn.execute(
            "INSERT INTO projects ("
            "id, owner_id, title, description, onboarding_json, onboarding_completed, "
            "backlog_version, next_material_no, created_at, updated_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "p1",
                "u1",
                "Проект 1",
                "Описание",
                "{}",
                1,
                0,
                1,
                "2026-12-01 10:10:00+00:00",
                "2026-12-01 10:10:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO materials (id, project_id, code, title, kind, content, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                "mat-1",
                "p1",
                "M01",
                "Заметка 1",
                "note",
                "Текст заметки",
                "2026-12-01 10:11:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO dialogs (id, project_id, module_type, title, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                "d1",
                "p1",
                "ikr",
                "Диалог ИКР",
                "2026-12-01 10:11:00+00:00",
                "2026-12-01 10:12:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO messages ("
            "id, dialog_id, role, mode, content, meta_json, "
            "client_message_id, reply_to_id, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "m-user-1",
                "d1",
                "user",
                "ikr",
                "Привет",
                "{}",
                "cm-1",
                None,
                "2026-12-01 10:11:30+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO messages ("
            "id, dialog_id, role, mode, content, meta_json, "
            "client_message_id, reply_to_id, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "m-asst-1",
                "d1",
                "assistant",
                "ikr",
                "Ответ",
                "{}",
                None,
                "m-user-1",
                "2026-12-01 10:12:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO ai_drafts ("
            "id, project_id, dialog_id, message_id, mode, artifact_type, draft_scope, "
            "target_field, target_label, summary, base_revisions_json, patch_json, "
            "cited_source_ids_json, status, applied_ref_json, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "draft-1",
                "p1",
                "d1",
                "m-asst-1",
                "ikr",
                "ikr",
                "full",
                None,
                None,
                "Черновик",
                '{"artifact": 0}',
                '{"level_1_self_service": "Сам"}',
                "[]",
                "applied",
                "{}",
                "2026-12-01 10:12:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO artifacts ("
            "id, project_id, module_type, status, current_version, data_json, updated_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                "art-1",
                "p1",
                "ikr",
                "in_progress",
                1,
                '{"level_1_self_service": "Сам"}',
                "2026-12-01 10:13:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO artifact_versions ("
            "id, artifact_id, version_number, data_json, source, draft_id, created_by, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "ver-1",
                "art-1",
                1,
                '{"level_1_self_service": "Сам"}',
                "ai_draft",
                "draft-1",
                "u1",
                "2026-12-01 10:13:00+00:00",
            ),
        )
        # Два параллельных running-хода в одном dialog_id (допускалось схемой Stage 1).
        for tid, cmid, ts in (
            ("t-old", "cm-run-1", "2026-12-01 10:14:00+00:00"),
            ("t-new", "cm-run-2", "2026-12-01 10:15:00+00:00"),
        ):
            conn.execute(
                "INSERT INTO agent_runs ("
                "turn_id, project_id, dialog_id, owner_id, client_message_id, attempt_no, "
                "active_stage, provider, model_id, prompt_version, status, model_requests_cnt, "
                "repair_triggered, injection_flagged, queue_wait_ms, total_duration_ms, "
                "error_code, created_at, finished_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    tid,
                    "p1",
                    "d1",
                    "u1",
                    cmid,
                    1,
                    "ikr",
                    "mock",
                    "mock-1",
                    "v2",
                    "running",
                    0,
                    0,
                    0,
                    0,
                    0,
                    None,
                    ts,
                    None,
                ),
            )
        conn.commit()

    # 2. Накатываем 0002 (batch rebuild messages + agent_runs).
    command.upgrade(cfg, "head")

    with sqlite3.connect(db_path) as conn:
        conn.execute("PRAGMA foreign_keys = ON")
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []

        # P0 #1: CASCADE не сработал при batch_alter_table messages.
        assert conn.execute("SELECT COUNT(*) FROM ai_drafts").fetchone() == (1,)
        reply_row = conn.execute(
            "SELECT reply_to_id FROM messages WHERE id = 'm-asst-1'"
        ).fetchone()
        assert reply_row == ("m-user-1",)
        draft_row = conn.execute(
            "SELECT draft_id FROM artifact_versions WHERE id = 'ver-1'"
        ).fetchone()
        assert draft_row == ("draft-1",)

        # Backfill project_members, last_activity_at, author_user_id.
        assert conn.execute("SELECT project_id, user_id, role FROM project_members").fetchall() == [
            ("p1", "u1", "owner")
        ]
        assert conn.execute("SELECT last_activity_at FROM dialogs WHERE id = 'd1'").fetchone() == (
            "2026-12-01 10:12:00+00:00",
        )
        assert conn.execute(
            "SELECT author_user_id FROM messages WHERE id = 'm-user-1'"
        ).fetchone() == ("u1",)
        assert conn.execute(
            "SELECT author_user_id FROM messages WHERE id = 'm-asst-1'"
        ).fetchone() == (None,)

        # Лишние running на одном dialog_id погашены; остался максимум 1 (самый свежий).
        runs = dict(conn.execute("SELECT turn_id, status FROM agent_runs").fetchall())
        assert runs == {"t-old": "failed", "t-new": "running"}

        # CHECK constraint: role='user' с NULL author_user_id запрещён.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO messages ("
                "id, dialog_id, role, author_user_id, mode, content, "
                "meta_json, client_message_id, created_at"
                ") VALUES ("
                "'m-bad', 'd1', 'user', NULL, 'ikr', 'x', '{}', 'cm-x', "
                "'2026-12-01 11:00:00+00:00')"
            )

        # Два участника могут использовать один client_message_id в общем диалоге.
        conn.execute(
            "INSERT INTO messages ("
            "id, dialog_id, role, author_user_id, mode, content, "
            "meta_json, client_message_id, created_at"
            ") VALUES ("
            "'m-u2-same', 'd1', 'user', 'u2', 'ikr', 'От участника', '{}', 'cm-1', "
            "'2026-12-01 11:01:00+00:00')"
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO messages ("
                "id, dialog_id, role, author_user_id, mode, content, "
                "meta_json, client_message_id, created_at"
                ") VALUES ("
                "'m-u1-dup', 'd1', 'user', 'u1', 'ikr', 'Дубль', '{}', 'cm-1', "
                "'2026-12-01 11:02:00+00:00')"
            )

        # Partial unique index на <= 1 running по dialog_id работает.
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO agent_runs ("
                "turn_id, project_id, dialog_id, owner_id, client_message_id, attempt_no, "
                "active_stage, provider, model_id, prompt_version, status, model_requests_cnt, "
                "repair_triggered, injection_flagged, queue_wait_ms, total_duration_ms, "
                "error_code, created_at, finished_at"
                ") VALUES ("
                "'t-race', 'p1', 'd1', 'u2', 'cm-1', 1, 'ikr', 'mock', 'mock-1', 'v2', "
                "'running', 0, 0, 0, 0, 0, NULL, '2026-12-01 11:03:00+00:00', NULL)"
            )

        # S1 + P1 #2: covering-индексы для обоих запросов дневного бюджета без SCAN agent_runs.
        global_plan = " ".join(
            str(row[-1])
            for row in conn.execute(
                "EXPLAIN QUERY PLAN "
                "SELECT count(*) FROM agent_runs "
                "WHERE (status IN (?, ?) OR model_requests_cnt > ?) "
                "  AND created_at >= ? AND created_at < ?",
                ("running", "succeeded", 0, "2026-12-01 00:00:00", "2026-12-02 00:00:00"),
            ).fetchall()
        )
        assert "USING COVERING INDEX ix_agent_runs_budget_global" in global_plan
        assert "SCAN agent_runs" not in global_plan

        user_plan = " ".join(
            str(row[-1])
            for row in conn.execute(
                "EXPLAIN QUERY PLAN "
                "SELECT count(*) FROM agent_runs "
                "WHERE (status IN (?, ?) OR model_requests_cnt > ?) "
                "  AND owner_id = ? "
                "  AND created_at >= ? AND created_at < ?",
                ("running", "succeeded", 0, "u1", "2026-12-01 00:00:00", "2026-12-02 00:00:00"),
            ).fetchall()
        )
        assert "USING COVERING INDEX ix_agent_runs_budget_user" in user_plan
        assert "SCAN agent_runs" not in user_plan

        # Проверка имени CHECK без двойного префикса и FK ON DELETE RESTRICT.
        msg_ddl_row = conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'"
        ).fetchone()
        assert msg_ddl_row is not None
        msg_ddl = str(msg_ddl_row[0])
        assert "ck_messages_user_author_not_null" in msg_ddl
        assert "ck_messages_ck_messages_" not in msg_ddl
        assert "ON DELETE RESTRICT" in msg_ddl

        # Индекс истории сообщений сохранился после batch_alter_table на messages.
        idx_rows = conn.execute("SELECT name FROM sqlite_master WHERE type = 'index'").fetchall()
        indexes = {row[0] for row in idx_rows}
        assert "ix_messages_dialog_role_created_id" in indexes
        assert "ix_dialogs_project_activity_id" in indexes

        # 0003: backfill status='conducted', nullable поля NULL и уникальность кода сохранена.
        mat1 = conn.execute(
            "SELECT status, conducted_at, plan_action_ref, created_by "
            "FROM materials WHERE id = 'mat-1'"
        ).fetchone()
        assert mat1 == ("conducted", None, None, None)

        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO materials ("
                "id, project_id, code, title, kind, status, content, created_at"
                ") VALUES ("
                "'mat-dup', 'p1', 'M01', 'Дубль', 'note', 'conducted', 'x', "
                "'2026-12-01 11:04:00+00:00')"
            )

        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO materials ("
                "id, project_id, code, title, kind, status, content, created_at"
                ") VALUES ("
                "'mat-null', 'p1', 'M02', 'Пустой статус', 'note', NULL, 'x', "
                "'2026-12-01 11:05:00+00:00')"
            )

        # ON DELETE SET NULL при удалении пользователя-участника без сообщений/проектов.
        conn.execute(
            "INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            ("u3", "Респондент", "u3@example.com", "hash3", "2026-12-01 11:06:00+00:00"),
        )
        conn.execute(
            "INSERT INTO materials ("
            "id, project_id, code, title, kind, status, content, created_by, created_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "mat-2",
                "p1",
                "R02",
                "План интервью",
                "interview",
                "planned",
                "",
                "u3",
                "2026-12-01 11:07:00+00:00",
            ),
        )
        conn.execute("DELETE FROM users WHERE id = 'u3'")
        assert conn.execute("SELECT created_by FROM materials WHERE id = 'mat-2'").fetchone() == (
            None,
        )
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []

        # 0004: backfill target_kind='artifact', target_id=NULL и rationale=NULL.
        assert conn.execute(
            "SELECT target_kind, target_id FROM ai_drafts WHERE id = 'draft-1'"
        ).fetchone() == ("artifact", None)
        assert conn.execute(
            "SELECT rationale FROM artifact_versions WHERE id = 'ver-1'"
        ).fetchone() == (None,)
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO ai_drafts ("
                "id, project_id, dialog_id, message_id, mode, artifact_type, draft_scope, "
                "target_kind, summary, base_revisions_json, patch_json, "
                "cited_source_ids_json, status, created_at"
                ") VALUES ("
                "'draft-null-kind', 'p1', 'd1', 'm-asst-1', 'ikr', 'ikr', 'full', "
                "NULL, 'Плохой target_kind', '{}', '{}', '[]', 'pending', "
                "'2026-12-01 11:10:00+00:00')"
            )

        # 0004: partial unique uq_sprints_project_active (1 active, draft разрешены).
        for sp_id, sp_num in (("sp-draft-1", 1), ("sp-draft-2", 2)):
            conn.execute(
                "INSERT INTO sprints ("
                "id, project_id, number, title, status, goal, team_availability_json, "
                "capacity_unit, capacity_limit, implementation_plan_json, definition_of_done, "
                "version, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    sp_id,
                    "p1",
                    sp_num,
                    f"Спринт {sp_num}",
                    "draft",
                    "",
                    "{}",
                    "hours",
                    20.0,
                    "[]",
                    "",
                    1,
                    "2026-12-01 11:11:00+00:00",
                    "2026-12-01 11:11:00+00:00",
                ),
            )
        conn.execute(
            "INSERT INTO sprints ("
            "id, project_id, number, title, status, goal, team_availability_json, "
            "capacity_unit, capacity_limit, implementation_plan_json, definition_of_done, "
            "version, created_at, updated_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "sp-active-1",
                "p1",
                3,
                "Активный спринт",
                "active",
                "",
                "{}",
                "hours",
                20.0,
                "[]",
                "",
                1,
                "2026-12-01 11:12:00+00:00",
                "2026-12-01 11:12:00+00:00",
            ),
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO sprints ("
                "id, project_id, number, title, status, goal, team_availability_json, "
                "capacity_unit, capacity_limit, implementation_plan_json, definition_of_done, "
                "version, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    "sp-active-2",
                    "p1",
                    4,
                    "Второй активный спринт",
                    "active",
                    "",
                    "{}",
                    "hours",
                    20.0,
                    "[]",
                    "",
                    1,
                    "2026-12-01 11:13:00+00:00",
                    "2026-12-01 11:13:00+00:00",
                ),
            )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO sprints ("
                "id, project_id, number, title, status, goal, team_availability_json, "
                "capacity_unit, capacity_limit, implementation_plan_json, definition_of_done, "
                "version, created_at, updated_at"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    "sp-dup-num",
                    "p1",
                    3,
                    "Дубль номера",
                    "completed",
                    "",
                    "{}",
                    "hours",
                    20.0,
                    "[]",
                    "",
                    1,
                    "2026-12-01 11:14:00+00:00",
                    "2026-12-01 11:14:00+00:00",
                ),
            )

        # 0004: ON DELETE SET NULL на backlog_items.assignee_user_id и team_reviews (author/sprint),
        #       плюс CASCADE удаление sprint_items и UNIQUE(sprint_id, backlog_item_id).
        conn.execute(
            "INSERT INTO users (id, name, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
            ("u4", "Исполнитель", "u4@example.com", "hash4", "2026-12-01 11:15:00+00:00"),
        )
        conn.execute(
            "INSERT INTO backlog_items ("
            "id, project_id, title, item_type, priority, status, epic, assignee_user_id, "
            "executor, executor_reason, estimate_hours, story_points, acceptance_criteria_json, "
            "position, version, created_at, updated_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "bi-1",
                "p1",
                "Задача 1",
                "story",
                "high",
                "todo",
                "База",
                "u4",
                "human",
                "",
                4.5,
                None,
                "[]",
                0,
                1,
                "2026-12-01 11:16:00+00:00",
                "2026-12-01 11:16:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO sprint_items (id, sprint_id, backlog_item_id, position, added_at) "
            "VALUES (?, ?, ?, ?, ?)",
            ("si-1", "sp-draft-1", "bi-1", 0, "2026-12-01 11:17:00+00:00"),
        )
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO sprint_items (id, sprint_id, backlog_item_id, position, added_at) "
                "VALUES (?, ?, ?, ?, ?)",
                ("si-dup", "sp-draft-1", "bi-1", 1, "2026-12-01 11:18:00+00:00"),
            )
        conn.execute(
            "INSERT INTO team_reviews ("
            "id, project_id, sprint_id, kind, review_date, author_user_id, version, "
            "data_json, created_at, updated_at"
            ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "rev-1",
                "p1",
                "sp-draft-1",
                "daily",
                "2026-12-01",
                "u4",
                1,
                '{"summary": "Ок", "items": {}}',
                "2026-12-01 11:19:00+00:00",
                "2026-12-01 11:19:00+00:00",
            ),
        )
        conn.execute("DELETE FROM users WHERE id = 'u4'")
        assert conn.execute(
            "SELECT assignee_user_id FROM backlog_items WHERE id = 'bi-1'"
        ).fetchone() == (None,)
        assert conn.execute(
            "SELECT author_user_id FROM team_reviews WHERE id = 'rev-1'"
        ).fetchone() == (None,)

        conn.execute("DELETE FROM sprints WHERE id = 'sp-draft-1'")
        assert conn.execute("SELECT sprint_id FROM team_reviews WHERE id = 'rev-1'").fetchone() == (
            None,
        )
        assert conn.execute(
            "SELECT COUNT(*) FROM sprint_items WHERE sprint_id = 'sp-draft-1'"
        ).fetchone() == (0,)
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
