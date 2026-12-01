#!/usr/bin/env bash
# Первичная настройка локального репозитория для участника и его ИИ-агента.
set -euo pipefail

ROLE="${1:-}"
if [ -z "$ROLE" ]; then
  echo "Выбери роль: backend, frontend, ai, design, analytics"
  read -r -p "Роль: " ROLE
fi

case "$ROLE" in
  backend) BRANCH="dev/backend" ;;
  frontend) BRANCH="dev/frontend" ;;
  ai|design|analytics) BRANCH="dev/docs" ;;
  *)
    echo "Неизвестная роль: '$ROLE'. Допустимые: backend, frontend, ai, design, analytics."
    exit 1
    ;;
esac

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

if [ -n "$(git status --porcelain)" ]; then
  echo "В рабочей папке есть несохранённые изменения. Закоммить или убери их перед настройкой."
  exit 1
fi

git config core.hooksPath .githooks
git config pull.rebase false
git config core.autocrlf input
chmod +x .githooks/pre-commit scripts/*.sh 2>/dev/null || true

git fetch --all --prune --quiet
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  git switch "$BRANCH"
else
  git switch -c "$BRANCH" "origin/$BRANCH"
fi

git merge origin/main --no-edit
if [ "$BRANCH" = "dev/docs" ]; then
  git merge origin/dev/docs --no-edit
fi

echo
echo "Готово! Роль: $ROLE, ветка: $BRANCH, локальный pre-commit хук включён (.githooks)."
echo
bash "$ROOT/scripts/team-sync.sh"
