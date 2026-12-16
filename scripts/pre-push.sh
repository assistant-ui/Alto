#!/bin/sh
# Refuses a push to main whose published exports differ from public-exports.json (scripts/check-exports.mjs), whose
# examples stop using an export they used or leave apps/examples/coverage.json stale (apps/examples/scripts/coverage.ts),
# or break the examples' own rules (apps/examples/scripts/*.test.ts: copies that match, one example per /api route…),
# or whose appOS CLI has an edited copy of the Board CLI (packages/appos-cli/scripts/sync-board.mjs --verify), or that
# has a test file no package's test script runs, or fails the tests beside what it changed (scripts/tests.mjs). No
# typecheck (Simon, Dec 12): a build error is caught when the release builds.
# A push to appOS's main that passes tells this Mac's deploy runner (infra/deploy-runner) its commit, so it deploys it
# the moment GitHub has it; never waited on, and a runner that isn't there changes nothing.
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
while read -r _ local_sha remote_ref remote_sha; do
  [ "$remote_ref" = refs/heads/main ] || continue
  case $local_sha in *[!0]*) ;; *) continue ;; esac # a deletion
  if [ ! -d node_modules/vite ]; then
    echo "pre-push: no node_modules here, so main's checks can't run: pnpm install first." >&2
    exit 1
  fi
  # The checks run side by side.
  node scripts/check-exports.mjs "$local_sha" &
  exports=$!
  node packages/appos-cli/scripts/sync-board.mjs --verify "$local_sha" &
  board=$!
  # The working tree's (land pushes what it checked out): the examples against the packages' public-exports.json.
  node apps/examples/scripts/coverage.ts >/dev/null &
  coverage=$!
  node --test --test-reporter=dot apps/examples/scripts/*.test.ts >/dev/null &
  examples=$!
  # From what main has (a new main: origin's): the test files in each folder the push changed.
  case $remote_sha in *[!0]*) base=$remote_sha ;; *) base=origin/main ;; esac
  node scripts/tests.mjs changed "$base" "$local_sha" &
  tests=$!
  wait "$exports" || status=1
  wait "$board" || status=1
  wait "$coverage" || status=1
  wait "$examples" || { echo "pre-push: apps/examples's tests failed: node --test apps/examples/scripts/*.test.ts" >&2; status=1; }
  wait "$tests" || status=1
  main_sha=$local_sha
done
[ "$status" = 0 ] || echo "pre-push: refused, a check above failed. Fix it and push again." >&2
if [ "$status" = 0 ] && [ -n "${main_sha-}" ]; then
  case ${2-} in
  *assistant-ui/appOS | *assistant-ui/appOS.git) (curl -s -m 2 -H "x-appos-prepush: 1" --data "$main_sha" http://127.0.0.1:47870/prepush </dev/null >/dev/null 2>&1 &) ;;
  esac
fi
exit "$status"
