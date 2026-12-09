# HTTP smoke-прогон Stage 1 против запущенного uvicorn с сидом demo@dreamforge.local

GET http://127.0.0.1:8000/api/v1/health
HTTP 200
[Asserts]
jsonpath "$.status" == "ok"
jsonpath "$.db" == "ok"

POST http://127.0.0.1:8000/api/v1/auth/login
Content-Type: application/json
{
  "email": "demo@dreamforge.local",
  "password": "DemoPass123!"
}
HTTP 200
[Captures]
token: jsonpath "$.access_token"

GET http://127.0.0.1:8000/api/v1/projects
Authorization: Bearer {{token}}
HTTP 200
[Captures]
project_id: jsonpath "$[0].id"
[Asserts]
jsonpath "$[0].title" == "Сканер подписок"

GET http://127.0.0.1:8000/api/v1/projects/{{project_id}}/overview
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.phases" count == 3

GET http://127.0.0.1:8000/api/v1/projects/{{project_id}}/materials
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$[0].code" == "M01"

GET http://127.0.0.1:8000/api/v1/projects/{{project_id}}/modules/research_plan/dialog
Authorization: Bearer {{token}}
HTTP 200
[Captures]
dialog_id: jsonpath "$.id"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/dialogs/{{dialog_id}}/messages
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "client_message_id": "smoke-{{newUuid}}",
  "content": "Уточни гипотезы по заметке M01",
  "mode": "research_plan",
  "active_field": "hypotheses"
}
HTTP 200
[Captures]
draft_id: jsonpath "$.assistant_message.draft.id"
[Asserts]
jsonpath "$.assistant_message.cited_source_ids" contains "M01"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/drafts/{{draft_id}}/apply
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.draft_status" == "applied"
jsonpath "$.artifact_version" >= 1

GET http://127.0.0.1:8000/api/v1/projects/{{project_id}}/artifacts/research_plan
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.version" >= 1

GET http://127.0.0.1:8000/api/v1/projects/{{project_id}}/dialogs/{{dialog_id}}
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.turns" count >= 1
jsonpath "$.turns[-1].assistant_message.draft.id" == "{{draft_id}}"
jsonpath "$.turns[-1].assistant_message.draft.status" == "applied"
jsonpath "$.turns[-1].run_status" == "succeeded"

# Wave 2 Шаг 2.2: бэклог, агент-бриф, спринт (start -> team-reviews -> complete) и AI apply с rationale

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/backlog
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "title": "Smoke задача {{newUuid}}",
  "estimate_hours": 3.0,
  "executor": "agent"
}
HTTP 201
[Captures]
backlog_item_id: jsonpath "$.id"
[Asserts]
jsonpath "$.version" == 1

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/backlog/{{backlog_item_id}}/agent-brief
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.item_id" == "{{backlog_item_id}}"
jsonpath "$.brief_markdown" contains "Smoke задача"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/sprints
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "title": "Smoke спринт",
  "capacity_unit": "hours",
  "capacity_limit": 8.0
}
HTTP 201
[Captures]
sprint_id: jsonpath "$.id"
[Asserts]
jsonpath "$.status" == "draft"

PUT http://127.0.0.1:8000/api/v1/projects/{{project_id}}/sprints/{{sprint_id}}/items
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "expected_version": 1,
  "backlog_item_ids": ["{{backlog_item_id}}"]
}
HTTP 200
[Asserts]
jsonpath "$.version" == 2
jsonpath "$.capacity_summary.over_capacity" == false
jsonpath "$.capacity_summary.planned_total" == 3.0

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/sprints/{{sprint_id}}/start
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.status" == "active"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/team-reviews
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "kind": "daily",
  "sprint_id": "{{sprint_id}}",
  "summary": "Smoke daily sync",
  "items": {
    "completed": ["Создана smoke-задача"],
    "planned": ["Завершить спринт"],
    "blockers": []
  }
}
HTTP 201
[Asserts]
jsonpath "$.kind" == "daily"
jsonpath "$.sprint_id" == "{{sprint_id}}"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/sprints/{{sprint_id}}/complete
Authorization: Bearer {{token}}
HTTP 200
[Asserts]
jsonpath "$.status" == "completed"

GET http://127.0.0.1:8000/api/v1/projects/{{project_id}}/modules/backlog/dialog
Authorization: Bearer {{token}}
HTTP 200
[Captures]
backlog_dialog_id: jsonpath "$.id"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/dialogs/{{backlog_dialog_id}}/messages
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "client_message_id": "smoke-bl-{{newUuid}}",
  "content": "Добавь задачу по оплате в бэклог",
  "mode": "backlog"
}
HTTP 200
[Captures]
backlog_draft_id: jsonpath "$.assistant_message.draft.id"
[Asserts]
jsonpath "$.assistant_message.draft.target_kind" == "backlog"

POST http://127.0.0.1:8000/api/v1/projects/{{project_id}}/drafts/{{backlog_draft_id}}/apply
Authorization: Bearer {{token}}
Content-Type: application/json
{
  "rationale": "Утверждено smoke-прогоном Wave 2.2"
}
HTTP 200
[Asserts]
jsonpath "$.draft_status" == "applied"
jsonpath "$.target.kind" == "backlog"
jsonpath "$.rationale" == "Утверждено smoke-прогоном Wave 2.2"
