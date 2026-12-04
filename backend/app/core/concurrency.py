"""Примитивы конкурентности уровня процесса (per-user блокировки, apply_draft и LLM)."""

import asyncio
from dataclasses import dataclass, field


@dataclass
class RuntimeLocks:
    """Контейнер asyncio-блокировок для одного воркера приложения."""

    user_locks: dict[str, asyncio.Lock] = field(default_factory=dict)
    apply_draft_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    llm_semaphore: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(1))

    def get_user_lock(self, user_id: str) -> asyncio.Lock:
        """Возвращает или лениво создаёт блокировку для указанного пользователя."""
        lock = self.user_locks.get(user_id)
        if lock is None:
            lock = asyncio.Lock()
            self.user_locks[user_id] = lock
        return lock
