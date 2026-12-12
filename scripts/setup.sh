#!/usr/bin/env bash
# Первичная настройка локального репозитория для участника и его ИИ-агента.
set -euo pipefail

ROLE=""
SPARSE_MODE="docs"
for arg in "$@"; do
  case "$arg" in
    --full) SPARSE_MODE="full" ;;
    --only-me) SPARSE_MODE="only-me" ;;
    -h|--help)
      echo "Использование: $0 <backend|frontend|fullstack|ai|design|analytics|teamlead> [--only-me | --full]"
      exit 0
      ;;
    *)
      if [ -z "$ROLE" ]; then ROLE="$arg"; fi
      ;;
  esac
done

if [ -z "$ROLE" ]; then
  echo "Выбери роль: backend, frontend, fullstack, ai, design, analytics, teamlead"
  read -r -p "Роль: " ROLE
fi

case "$ROLE" in
  backend) BRANCH="dev/backend"; SPARSE_MODE="full" ;;
  frontend) BRANCH="dev/frontend"; SPARSE_MODE="full" ;;
  fullstack) BRANCH="dev/fullstack"; SPARSE_MODE="full" ;;
  ai) BRANCH="dev/ai" ;;
  design|analytics|teamlead) BRANCH="dev/docs" ;;
  *)
    echo "Неизвестная роль: '$ROLE'. Допустимые: backend, frontend, fullstack, ai, design, analytics, teamlead."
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

# Перед переключением убеждаемся, что индекс полный при выходе из sparse-режима
if [ "$SPARSE_MODE" = "full" ]; then
  git sparse-checkout disable 2>/dev/null || true
fi

git fetch --all --prune --quiet
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  git switch "$BRANCH"
else
  git switch -c "$BRANCH" "origin/$BRANCH"
fi

git merge origin/main --no-edit
if { [ "$BRANCH" = "dev/docs" ] || [ "$BRANCH" = "dev/ai" ] || [ "$BRANCH" = "dev/fullstack" ]; } && git rev-parse --verify --quiet "origin/$BRANCH" >/dev/null; then
  git merge "origin/$BRANCH" --no-edit
fi

if { [ "$BRANCH" = "dev/docs" ] || [ "$BRANCH" = "dev/ai" ]; } && [ "$SPARSE_MODE" != "full" ]; then
  COMMON_DIRS=(contracts docs/decisions team scripts .githooks .cursor)
  if [ "$BRANCH" = "dev/ai" ]; then
    ROLE_DIRS=(ai backend/data/prompts backend/docs)
    HIDDEN_MSG="backend/ (кроме backend/data/prompts/ и backend/docs/), frontend/, design/, docs/product/, docs/management/, .github/, .vscode/"
  elif [ "$SPARSE_MODE" = "only-me" ]; then
    case "$ROLE" in
      design) ROLE_DIRS=(design) ;;
      analytics) ROLE_DIRS=(docs/product) ;;
      teamlead) ROLE_DIRS=(docs/management) ;;
    esac
    HIDDEN_MSG="backend/, frontend/, ai/, чужие папки docs, .github/, .vscode/"
  else
    ROLE_DIRS=(design docs/product docs/management)
    HIDDEN_MSG="backend/, frontend/, ai/, .github/, .vscode/"
  fi
  git sparse-checkout init --cone
  git sparse-checkout set "${ROLE_DIRS[@]}" "${COMMON_DIRS[@]}"
  echo "Включён упрощённый вид (sparse-checkout) для $BRANCH: скрыты $HIDDEN_MSG."
  echo "(Вернуть все папки: git sparse-checkout disable)"
fi

chmod +x .githooks/pre-commit scripts/*.sh 2>/dev/null || true

echo
echo "Готово! Роль: $ROLE, ветка: $BRANCH, локальный pre-commit хук включён (.githooks)."
echo
bash "$ROOT/scripts/team-sync.sh"
