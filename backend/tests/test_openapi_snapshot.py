"""Snapshot-тест соответствия живого /openapi.json файлу contracts/openapi.json."""

import json

from fastapi import FastAPI

from app.export_openapi import default_openapi_path

_EXPECTED_ENDPOINTS: set[tuple[str, str]] = {
    ("GET", "/api/v1/health"),
    ("POST", "/api/v1/auth/register"),
    ("POST", "/api/v1/auth/login"),
    ("GET", "/api/v1/auth/me"),
    ("GET", "/api/v1/projects"),
    ("POST", "/api/v1/projects"),
    ("GET", "/api/v1/projects/{project_id}"),
    ("PATCH", "/api/v1/projects/{project_id}"),
    ("PUT", "/api/v1/projects/{project_id}/onboarding"),
    ("GET", "/api/v1/projects/{project_id}/overview"),
    ("GET", "/api/v1/projects/{project_id}/members"),
    ("POST", "/api/v1/projects/{project_id}/members"),
    ("DELETE", "/api/v1/projects/{project_id}/members/{user_id}"),
    ("GET", "/api/v1/projects/{project_id}/workspace"),
    ("PUT", "/api/v1/projects/{project_id}/workspace"),
    ("GET", "/api/v1/users/me/preferences"),
    ("PUT", "/api/v1/users/me/preferences"),
    ("GET", "/api/v1/projects/{project_id}/materials"),
    ("POST", "/api/v1/projects/{project_id}/materials"),
    ("PATCH", "/api/v1/projects/{project_id}/materials/{material_id}"),
    ("GET", "/api/v1/projects/{project_id}/artifacts/{module}"),
    ("PUT", "/api/v1/projects/{project_id}/artifacts/{module}"),
    ("GET", "/api/v1/projects/{project_id}/dialogs"),
    ("POST", "/api/v1/projects/{project_id}/dialogs"),
    ("POST", "/api/v1/projects/{project_id}/dialogs/first-message"),
    ("GET", "/api/v1/projects/{project_id}/dialogs/{dialog_id}"),
    ("GET", "/api/v1/projects/{project_id}/modules/{module}/dialog"),
    ("POST", "/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages"),
    ("POST", "/api/v1/projects/{project_id}/drafts/{draft_id}/apply"),
    ("POST", "/api/v1/projects/{project_id}/drafts/{draft_id}/dismiss"),
}


def test_openapi_matches_committed_snapshot(app: FastAPI) -> None:
    """Проверяет актуальность contracts/openapi.json, ErrorResponse, Retry-After и 30 маршрутов."""
    snapshot_path = default_openapi_path()
    assert snapshot_path.exists(), f"Не найден снимок OpenAPI: {snapshot_path}"

    committed_schema = json.loads(snapshot_path.read_text(encoding="utf-8"))
    live_schema = app.openapi()

    assert live_schema == committed_schema
    assert "ErrorResponse" in live_schema["components"]["schemas"]

    # P2: 429 ответы содержат заголовок Retry-After в схеме OpenAPI.
    health_429 = live_schema["paths"]["/api/v1/health"]["get"]["responses"]["429"]
    assert "Retry-After" in health_429["headers"]

    project_update_schema = live_schema["components"]["schemas"]["ProjectUpdate"]
    assert project_update_schema.get("required") in (None, [])
    for field_name in ("title", "description"):
        prop = project_update_schema["properties"][field_name]
        assert prop["type"] == "string"
        assert "anyOf" not in prop
        assert "default" not in prop

    material_update_schema = live_schema["components"]["schemas"]["MaterialUpdate"]
    assert material_update_schema.get("required") in (None, [])
    for field_name in ("title", "kind", "status", "content"):
        prop = material_update_schema["properties"][field_name]
        assert prop["type"] == "string"
        assert "anyOf" not in prop
        assert "default" not in prop
    for nullable_field in ("conducted_at", "plan_action_ref"):
        assert "default" not in material_update_schema["properties"][nullable_field]

    actual_endpoints = {
        (method.upper(), path)
        for path, methods in live_schema["paths"].items()
        for method in methods
        if method.lower() in {"get", "post", "put", "patch", "delete"}
    }
    assert len(actual_endpoints) == 30
    assert actual_endpoints == _EXPECTED_ENDPOINTS
