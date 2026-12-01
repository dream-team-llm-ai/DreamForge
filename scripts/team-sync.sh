#!/usr/bin/env bash
# Показывает, что нового сделали другие роли и что пришло в main.
set -u
BRANCHES=(backend frontend docs)
git fetch --all --prune --quiet
CURRENT="$(git branch --show-current)"
echo "=== Текущая ветка: $CURRENT ==="
echo "--- Новое в main, чего ещё нет у тебя (выполни: git merge origin/main) ---"
git log --oneline --no-merges HEAD..origin/main | head -n 20
for r in "${BRANCHES[@]}"; do
  b="dev/$r"
  [ "$b" = "$CURRENT" ] && continue
  if ! git rev-parse --verify --quiet "origin/$b" >/dev/null; then echo "(нет ветки origin/$b)"; continue; fi
  echo; echo "=== $b: сделано, но ещё не в main ==="
  git log --oneline --no-merges "origin/main..origin/$b" | head -n 15
  git diff --stat "origin/main...origin/$b" | tail -n 15
  if [ "$r" = "docs" ]; then
    for role in ai design analytics; do
      echo "--- Последние записи team/status/$role.md (ветка $b) ---"
      git show "origin/$b:team/status/$role.md" 2>/dev/null | tail -n 20
    done
  else
    echo "--- Последние записи team/status/$r.md (ветка $b) ---"
    git show "origin/$b:team/status/$r.md" 2>/dev/null | tail -n 25
  fi
done
