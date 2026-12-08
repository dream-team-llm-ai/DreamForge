"""Идемпотентный сид демо-данных («Сканер подписок») для локального запуска и smoke-прогона."""

import asyncio
from dataclasses import dataclass
from uuid import NAMESPACE_DNS, uuid5

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.core.security import hash_password
from app.storage.database import begin_immediate, create_engine_and_factory, init_db
from app.storage.models import Dialog, Material, Project, ProjectMember, User, utc_now

DEMO_EMAIL = "demo@dreamforge.local"
DEMO_PASSWORD = "DemoPass123!"
DEMO_NAME = "Демо-основатель"
DEMO_PROJECT_ID = str(uuid5(NAMESPACE_DNS, "dreamforge.seed.scanner"))
DEMO_PROJECT_TITLE = "Сканер подписок"
DEMO_PROJECT_DESCRIPTION = (
    "Сервис автоматического поиска и учёта забытых платных подписок по банковским выпискам."
)
DEMO_ONBOARDING: dict[str, object] = {
    "idea_summary": (
        "Веб-сервис, который разбирает банковскую выписку в CSV и находит регулярные "
        "забытые списания за подписки."
    ),
    "needs_idea_help": False,
    "team_info": "Учебная продуктовая команда (PM, аналитик, frontend, backend, AI).",
    "experience_level": "junior",
}
DEMO_MATERIAL_ID = str(uuid5(NAMESPACE_DNS, "dreamforge.seed.material.m01"))
DEMO_MATERIAL_TITLE = "Заметка: разбор выписки студента"
DEMO_MATERIAL_CONTENT = (
    "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут. "
    "Мелкие регулярные подписки на 199–399 ₽ часто теряются среди обычных покупок."
)


@dataclass(frozen=True)
class SeedResult:
    """Идентификаторы созданных или переиспользованных демо-сущностей."""

    user_id: str
    project_id: str
    dialog_id: str
    material_id: str
    next_material_no: int


async def seed_demo_data(session_factory: async_sessionmaker[AsyncSession]) -> SeedResult:
    """Создаёт или переиспользует демо-пользователя, проект «Сканер подписок», чат и M01."""
    async with session_factory() as session:
        existing_user = await session.scalar(select(User).where(User.email == DEMO_EMAIL))

    # Хэшируем пароль до открытия write-транзакции, чтобы не держать BEGIN IMMEDIATE.
    password_hash: str | None = (
        await hash_password(DEMO_PASSWORD) if existing_user is None else None
    )

    for attempt in range(2):
        need_rehash = False
        async with begin_immediate(session_factory) as session:
            user = await session.scalar(select(User).where(User.email == DEMO_EMAIL))
            if user is None:
                if password_hash is None:
                    need_rehash = True
                else:
                    user = User(
                        name=DEMO_NAME,
                        email=DEMO_EMAIL,
                        password_hash=password_hash,
                    )
                    session.add(user)
                    await session.flush()

            if not need_rehash and user is not None:
                project = await session.scalar(
                    select(Project).where(
                        Project.id == DEMO_PROJECT_ID,
                        Project.owner_id == user.id,
                    )
                )
                if project is None:
                    project = await session.scalar(
                        select(Project).where(
                            Project.owner_id == user.id,
                            Project.title == DEMO_PROJECT_TITLE,
                        )
                    )
                if project is None:
                    project = Project(
                        id=DEMO_PROJECT_ID,
                        owner_id=user.id,
                        title=DEMO_PROJECT_TITLE,
                        description=DEMO_PROJECT_DESCRIPTION,
                        onboarding_json=dict(DEMO_ONBOARDING),
                        onboarding_completed=True,
                        next_material_no=1,
                    )
                    session.add(project)
                    await session.flush()

                owner_member = await session.scalar(
                    select(ProjectMember).where(
                        ProjectMember.project_id == project.id,
                        ProjectMember.user_id == user.id,
                    )
                )
                if owner_member is None:
                    session.add(
                        ProjectMember(
                            project_id=project.id,
                            user_id=user.id,
                            role="owner",
                        )
                    )
                    await session.flush()

                dialog = await session.scalar(
                    select(Dialog).where(
                        Dialog.project_id == project.id,
                        Dialog.module_type.is_(None),
                    )
                )
                if dialog is None:
                    dialog = Dialog(
                        project_id=project.id,
                        module_type=None,
                        title="Общий чат",
                        last_activity_at=utc_now(),
                    )
                    session.add(dialog)
                    await session.flush()

                material = await session.scalar(
                    select(Material).where(
                        Material.project_id == project.id,
                        (Material.id == DEMO_MATERIAL_ID) | (Material.title == DEMO_MATERIAL_TITLE),
                    )
                )
                if material is None:
                    material_no = project.next_material_no
                    code = f"M{material_no:02d}"
                    project.next_material_no = material_no + 1
                    project.updated_at = utc_now()
                    material = Material(
                        id=DEMO_MATERIAL_ID,
                        project_id=project.id,
                        code=code,
                        title=DEMO_MATERIAL_TITLE,
                        kind="note",
                        status="conducted",
                        conducted_at=utc_now(),
                        created_by=user.id,
                        content=DEMO_MATERIAL_CONTENT,
                    )
                    session.add(material)
                    await session.flush()

                return SeedResult(
                    user_id=user.id,
                    project_id=project.id,
                    dialog_id=dialog.id,
                    material_id=material.id,
                    next_material_no=project.next_material_no,
                )

        if attempt == 0 and need_rehash:
            password_hash = await hash_password(DEMO_PASSWORD)
            continue
        break

    raise RuntimeError("Не удалось создать демо-пользователя в seed_demo_data")


async def run_seed(
    settings: Settings | None = None,
    *,
    allow_in_prod: bool = False,
) -> SeedResult:
    """Инициализирует БД по настройкам и выполняет идемпотентный сид (запрещён в prod)."""
    resolved = settings or get_settings()
    if resolved.llm_env == "prod" and not allow_in_prod:
        raise RuntimeError("Запуск seed.py с демо-учётными данными запрещён при LLM_ENV=prod")
    engine, session_factory = create_engine_and_factory(resolved.database_url)
    try:
        await init_db(engine)
        return await seed_demo_data(session_factory)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run_seed())
