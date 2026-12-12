#!/bin/sh
# Refuses a push to main whose published exports differ from public-exports.json (scripts/check-exports.mjs), or
# whose appOS CLI has an edited copy of the Board CLI (packages/appos-cli/scripts/sync-board.mjs --verify).
#   sh scripts/pre-push.sh install   writes the git hook (pnpm install runs it)
set -u

if [ "${1-}" = install ]; then
  hooks=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/hooks || exit 0
  [ -d "$hooks" ] || exit 0
  hook="$hooks/pre-push"
  if [ -e "$hook" ] && ! grep -q 'scripts/pre-push.sh' "$hook"; then
    echo "pre-push: $hook is someone else's; appOS's check isn't installed (run sh scripts/pre-push.sh from it)" >&2
    exit 0
  fi
  cat > "$hook" <<'HOOK'
#!/bin/sh
s="$(git rev-parse --show-toplevel)/scripts/pre-push.sh"
[ -f "$s" ] || exit 0
exec sh "$s" "$@"
HOOK
  chmod +x "$hook"
  exit 0
fi

cd "$(git rev-parse --show-toplevel)" || exit 1
status=0
# stdin: "<local ref> <local sha> <remote ref> <remote sha>" per pushed ref
while read -r _ local_sha remote_ref _; do
  [ "$remote_ref" = refs/heads/main ] || continue
  case $local_sha in *[!0]*) ;; *) continue ;; esac # a deletion
  if [ ! -d node_modules/vite ]; then
    echo "pre-push: no node_modules here, so main's checks can't run: pnpm install first." >&2
    exit 1
  fi
  node scripts/check-exports.mjs "$local_sha" || status=1
  node packages/appos-cli/scripts/sync-board.mjs --verify "$local_sha" || status=1
done
[ "$status" = 0 ] || echo "pre-push: refused, a check above failed. Fix it and push again." >&2
exit "$status"
