"""Примитивы конкурентности уровня процесса (per-user блокировки, apply_draft и LLM)."""

import asyncio
from collections.abc import AsyncIterator, Callable, Coroutine
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import Any

from app.core.errors import AppError


@dataclass
class RuntimeLocks:
    """Контейнер asyncio-блокировок для одного воркера приложения."""

    user_locks: dict[str, asyncio.Lock] = field(default_factory=dict)
    apply_draft_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    llm_semaphore: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(1))
    argon2_semaphore: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(1))
    shielded_tasks: set[asyncio.Task[Any]] = field(default_factory=set)
    # Монотонное время (loop.time()), до которого слот провайдера отдыхает после отмены/429.
    llm_cooldown_until: float = 0.0
    provider_semaphores: dict[str, asyncio.Semaphore] = field(default_factory=dict)
    provider_cooldown_until: dict[str, float] = field(default_factory=dict)

    def get_provider_semaphore(
        self,
        provider_name: str,
        max_concurrency: int = 1,
        *,
        use_legacy_slot: bool = False,
    ) -> asyncio.Semaphore:
        """Возвращает семафор конкурентности конкретного провайдера (или legacy llm_semaphore)."""
        if use_legacy_slot or provider_name == "gigachat":
            return self.llm_semaphore
        sem = self.provider_semaphores.get(provider_name)
        if sem is None:
            sem = asyncio.Semaphore(max(1, max_concurrency))
            self.provider_semaphores[provider_name] = sem
        return sem

    def get_provider_cooldown_until(
        self,
        provider_name: str,
        *,
        use_legacy_slot: bool = False,
    ) -> float:
        """Возвращает время окончания cooldown для указанного провайдера."""
        if use_legacy_slot or provider_name == "gigachat":
            return self.llm_cooldown_until
        return self.provider_cooldown_until.get(provider_name, 0.0)

    def update_provider_cooldown_until(
        self,
        provider_name: str,
        target_until: float,
        *,
        use_legacy_slot: bool = False,
    ) -> None:
        """Повышает время окончания cooldown для указанного провайдера без уменьшения."""
        if use_legacy_slot or provider_name == "gigachat":
            if target_until > self.llm_cooldown_until:
                self.llm_cooldown_until = target_until
            return
        current = self.provider_cooldown_until.get(provider_name, 0.0)
        if target_until > current:
            self.provider_cooldown_until[provider_name] = target_until

    def get_user_lock(self, user_id: str) -> asyncio.Lock:
        """Возвращает или лениво создаёт блокировку для указанного пользователя."""
        lock = self.user_locks.get(user_id)
        if lock is None:
            lock = asyncio.Lock()
            self.user_locks[user_id] = lock
        return lock

    def release_user_lock(self, user_id: str, lock: asyncio.Lock) -> None:
        """Удаляет освобождённую блокировку пользователя во избежание роста словаря."""
        if self.user_locks.get(user_id) is lock and not lock.locked():
            self.user_locks.pop(user_id, None)

    @asynccontextmanager
    async def user_turn_lock(self, user_id: str) -> AsyncIterator[None]:
        """Захватывает неблокирующую блокировку хода и очищает её по завершении."""
        lock = self.get_user_lock(user_id)
        if lock.locked():
            raise AppError(
                code="LLM_BUSY",
                message="Предыдущий запрос пользователя ещё выполняется, повторите чуть позже",
                status_code=429,
                headers={"Retry-After": "2"},
                details={"accepted": False},
            )
        await lock.acquire()
        try:
            yield
        finally:
            lock.release()
            self.release_user_lock(user_id, lock)


async def track_shielded[T](
    locks: RuntimeLocks,
    coro: Coroutine[Any, Any, T],
    *,
    on_finally: Callable[[], None] | None = None,
) -> T:
    """Выполняет корутину под asyncio.shield и регистрирует задачу для дренирования при shutdown."""
    try:
        task: asyncio.Task[T] = asyncio.create_task(coro)
    except BaseException:
        coro.close()
        if on_finally is not None:
            on_finally()
        raise

    locks.shielded_tasks.add(task)

    def _finalize(done_task: asyncio.Task[T]) -> None:
        locks.shielded_tasks.discard(done_task)
        try:
            if not done_task.cancelled():
                done_task.exception()
        finally:
            if on_finally is not None:
                on_finally()

    task.add_done_callback(_finalize)
    return await asyncio.shield(task)
