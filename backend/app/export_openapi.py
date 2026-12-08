"""Генератор канонического снимка OpenAPI в contracts/openapi.json."""

import json
from pathlib import Path
from typing import Any

from app.config import Settings
from app.main import create_app


def default_openapi_path() -> Path:
    """Возвращает путь к contracts/openapi.json относительно корня репозитория."""
    repo_root = Path(__file__).resolve().parents[2]
    return repo_root / "contracts" / "openapi.json"


def build_openapi_schema() -> dict[str, Any]:
    """Строит детерминированную OpenAPI-схему приложения без обращения к БД."""
    settings = Settings(  # type: ignore[call-arg]
        _env_file=None,
        llm_env="dev",
        llm_provider="mock",
        database_url="sqlite+aiosqlite:///./_openapi_export_unused.sqlite",
        jwt_secret="openapi-schema-generation-secret-32bytes",
    )
    app_instance = create_app(settings=settings)
    return app_instance.openapi()


def write_openapi_snapshot(output_path: Path | None = None) -> Path:
    """Сохраняет отформатированный contracts/openapi.json с переводами строк LF."""
    target = output_path or default_openapi_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    schema = build_openapi_schema()
    rendered = json.dumps(schema, sort_keys=True, indent=2, ensure_ascii=False) + "\n"
    target.write_text(rendered, encoding="utf-8", newline="\n")
    return target


if __name__ == "__main__":
    written = write_openapi_snapshot()
    print(f"OpenAPI exported to {written}")
