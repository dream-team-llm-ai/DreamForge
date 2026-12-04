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
