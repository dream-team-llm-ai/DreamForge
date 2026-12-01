#!/usr/bin/env bash
# Показывает, что нового сделали другие роли, что пришло в main, контракты, ADR и открытые задачи/PR.
set -u
BRANCHES=(backend frontend docs)
git fetch --all --prune --quiet || true
CURRENT="$(git branch --show-current)"
echo "=== Текущая ветка: $CURRENT ==="
echo "--- Новое в main, чего ещё нет у тебя (выполни: git merge origin/main) ---"
git log --oneline --no-merges HEAD..origin/main | head -n 20

for r in "${BRANCHES[@]}"; do
  b="dev/$r"
  [ "$b" = "$CURRENT" ] && continue
  if ! git rev-parse --verify --quiet "origin/$b" >/dev/null; then
    echo "(нет ветки origin/$b)"
    continue
  fi
  echo
  echo "=== $b: сделано, но ещё не в main ==="
  git log --oneline --no-merges "origin/main..origin/$b" | head -n 15
  git diff --stat "origin/main...origin/$b" | tail -n 15
  if [ "$r" = "docs" ]; then
    for role in ai design analytics; do
      echo "--- Последние записи team/status/$role.md (ветка $b) ---"
      git show "origin/$b:team/status/$role.md" 2>/dev/null | tail -n 20
      echo
    done
  else
    echo "--- Последние записи team/status/$r.md (ветка $b) ---"
    git show "origin/$b:team/status/$r.md" 2>/dev/null | tail -n 25
    echo
  fi
done

echo "=== Контракты (contracts/) и решения (docs/decisions/) в origin/main ==="
git ls-tree --name-only origin/main contracts/ 2>/dev/null || true
git ls-tree --name-only origin/main docs/decisions/ 2>/dev/null | grep -vE '^docs/decisions/(README|0000-template)\.md$' || echo "(пока нет принятых ADR)"

if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  echo
  echo "=== Открытые PR ==="
  gh pr list --limit 10 2>/dev/null || true
  echo
  echo "=== Актуальные Issues (до 15) ==="
  gh issue list --limit 15 2>/dev/null || true
fi
