#!/bin/sh
# A push to main is refused when it changes a published package's exported names without Simon's approval
# (scripts/check-exports.mjs, on the pushed commit's own files). A difference main already has, waiting on Simon, is
# listed and doesn't refuse the push; test.yml fails on it. Pushes to other branches pass as they are.
#
#   sh scripts/pre-push.sh install   writes the git hook that runs this, from the pushing checkout (pnpm install does it)
#
# Git runs the hook with the pushed refs on stdin: "<local ref> <local sha> <remote ref> <remote sha>" per line.
set -u

if [ "${1-}" = install ]; then
  hooks=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/hooks || exit 0
  [ -d "$hooks" ] || exit 0
  hook="$hooks/pre-push"
  if [ -e "$hook" ] && ! grep -q 'scripts/pre-push.sh' "$hook"; then
    echo "pre-push: $hook is someone else's; appOS's check isn't installed (run sh scripts/pre-push.sh from it)" >&2
    exit 0
  fi
  cat > "$hook" <<'EOF'
#!/bin/sh
# appOS's pre-push check, from the pushing checkout's own scripts/pre-push.sh (written by pnpm install).
s="$(git rev-parse --show-toplevel)/scripts/pre-push.sh"
[ -f "$s" ] || exit 0
exec sh "$s" "$@"
EOF
  chmod +x "$hook"
  exit 0
fi

cd "$(git rev-parse --show-toplevel)" || exit 1
status=0
while read -r _ local_sha remote_ref remote_sha; do
  [ "$remote_ref" = refs/heads/main ] || continue
  case $local_sha in *[!0]*) ;; *) continue ;; esac
  if [ ! -d node_modules/vite ]; then
    echo "pre-push: no node_modules here, so main's checks can't run: pnpm install first." >&2
    exit 1
  fi
  case $remote_sha in
    *[!0]*)
      if ! git cat-file -e "$remote_sha^{commit}" 2>/dev/null; then
        echo "pre-push: main is at $remote_sha, which isn't here: git pull --rebase origin main, then push again." >&2
        exit 1
      fi
      node scripts/check-exports.mjs "$local_sha" --since "$remote_sha" || status=1 ;;
    *) node scripts/check-exports.mjs "$local_sha" || status=1 ;;
  esac
done
[ "$status" = 0 ] || echo "pre-push: refused, a check above failed. Fix it and push again." >&2
exit "$status"
