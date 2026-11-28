#!/bin/sh
# The CLI end to end against a real board, with clear pass/fail lines.
#   packages/cli/scripts/cloud-check.sh '<the URL from the board's "Connect an agent" dialog>'
# It signs you in if needed (a code page opens; approve it), attaches the board in a config directory of its own (your
# own attached boards are untouched), then plays an agent session on one task it files and completes: register, start,
# steps, a question and its answer, the events stream, the held stop, presence, session end.
# A board that was never set up gets the name "Test" and the prefix TST (CHECK_NAME, CHECK_PREFIX to change).
set -u
url="${1:-}"
[ -n "$url" ] || { echo "usage: cloud-check.sh '<board url>'"; exit 2; }
cli="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$cli/dist/cli.js" ] || (cd "$cli" && pnpm install && pnpm build) || exit 1
work="$(mktemp -d)"
export BOARD_CONFIG_DIR="$work/config"
unset CLAUDE_CODE_SESSION_ID CLAUDE_SESSION_ID CODEX_THREAD_ID BOARD_AGENT BOARD_SESSION 2>/dev/null || true
session="cloud-check-$$"
board() { node "$cli/bin/board.js" "$@"; }
agent() { BOARD_SESSION="$session" node "$cli/bin/board.js" "$@"; }
stream=
trap '[ -n "$stream" ] && kill $stream 2>/dev/null; rm -rf "$work"' EXIT
failed=0
ok() { echo "ok    $1"; }
fail() { failed=$((failed + 1)); echo "FAIL  $1"; [ -n "${2:-}" ] && echo "$2" | sed 's/^/        /'; }
# check <name> <pattern> <output>: passes when the output has the pattern.
check() { if echo "$3" | grep -Eq "$2"; then ok "$1"; else fail "$1" "$3"; fi; }

case "$url" in http://127.0.0.1*|http://localhost*) [ "${url#*/api/cloud/cli/}" = "$url" ] && local_board=1 || local_board= ;; *) local_board= ;; esac
if [ -z "$local_board" ]; then
  board whoami "$url" >/dev/null 2>&1 || board login "$url" || { echo "FAIL  sign in"; exit 1; }
  check "signed in" "signed in as" "$(board whoami "$url" 2>&1)"
fi

out="$(board attach "$url" 2>&1)"
if echo "$out" | grep -q "needs a name and a task prefix"; then
  out="$(board attach "$url" --name "${CHECK_NAME:-Test}" --prefix "${CHECK_PREFIX:-TST}" 2>&1)"
fi
check "attach: the board answers with its name, your role and its routing rule" "^Attached .* as .*(owner|member)" "$out"
echo "$out" | grep -q "^Attached" || { echo; echo "Stopped: the board is not attached. $failed failed."; exit 1; }
prefix="$(board boards | awk 'NR==1 {print $1}')"

out="$(board add "Cloud check $(date +%H:%M:%S): delete me" 2>&1)"
key="$(echo "$out" | grep -Eo "$prefix-[0-9]+" | head -1)"
check "add: a task is filed under the board's prefix" "^$prefix-[0-9]+" "$out"
[ -n "$key" ] || { echo; echo "Stopped: no task. $failed failed."; exit 1; }

out="$(printf '{"session_id":"%s","cwd":"%s","source":"startup"}' "$session" "$cli" | board hook SessionStart --harness claude-code 2>&1)"
check "SessionStart hook: the session registers and gets the guide as context" "registered as" "$out"
check "agent list: the session is connected" "connected .*id $session" "$(board agent list 2>&1)"

BOARD_SESSION="$session" node "$cli/bin/board.js" stream --from now >"$work/stream.log" 2>&1 &
stream=$!
sleep 2

check "start: the task is In progress with the session as its agent" "^$key " "$(board start "$key" --agent "$session" 2>&1)"
check "step add (the agent's work)" "Step 1 added" "$(agent step add "$key" "Check the cloud" --start 2>&1)"
check "step add (a question for you)" "Step 2 added" "$(agent step add "$key" --type user.ask "Does the cloud answer?" 2>&1)"
check "show: both steps, the question on you" "2\. \[ \] user.ask" "$(agent show "$key" 2>&1)"
check "presence: the agent's dot" "agents: .*(connected|working)" "$(board presence 2>&1)"
check "step answer (you, outside the session)" "step 2: outcome" "$(board step answer "$key" 2 "Yes" 2>&1)"

i=0
until grep -q '"type":"step.outcome"' "$work/stream.log" 2>/dev/null || [ $i -ge 20 ]; do i=$((i + 1)); sleep 0.5; done
check "stream: the task handed to the agent arrived as an event" '"type":"task.assigned"' "$(cat "$work/stream.log")"
check "stream: your answer arrived as an event within 10 seconds" '"type":"step.outcome"' "$(cat "$work/stream.log")"
kill $stream 2>/dev/null; wait $stream 2>/dev/null; stream=

out="$(printf '{"session_id":"%s"}' "$session" | board hook Stop 2>&1)"
check "Stop hook: holds the stop while the answer is unhandled" '"decision":"block"' "$out"
check "step done without a result is refused, with the next step" "refused \(reason_required\)" "$(agent step done "$key" 2 2>&1)"
check "step done with a result" "step 2: closed" "$(agent step done "$key" 2 --result "It answers" 2>&1)"
check "step done (the agent's work)" "step 1: closed" "$(agent step done "$key" 1 --result "Checked" 2>&1)"
check "finish: the agent's ending is a suggestion (Final review)" "confirms" "$(agent finish "$key" --reason "Cloud check passed" 2>&1)"
out="$(printf '{"session_id":"%s"}' "$session" | board hook Stop 2>&1)"
check "Stop hook: nothing held now" "^$" "$out"

printf '{"session_id":"%s"}' "$session" | board hook SessionEnd
check "SessionEnd hook: the agent's dot is off" "agents: none connected|agents: $" "$(board presence 2>&1 | head -2 | tail -1)"
check "complete: you confirm the ending" "^$key " "$(board move "$key" completed 2>&1)"

echo
if [ $failed -eq 0 ]; then echo "PASS: the CLI works against $prefix end to end. ($key is completed; nothing else was changed.)"; else echo "FAIL: $failed checks failed (above)."; fi
exit $failed
