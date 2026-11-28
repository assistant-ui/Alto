#!/bin/sh
# A walk through the CLI and the plugin's hooks against a board on this machine. Touches nothing of yours: it uses its
# own config directory and stops its server at the end.
set -eu
cli="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$cli/dist/cli.js" ] || (cd "$cli" && pnpm install && pnpm build)
board() { node "$cli/bin/board.js" "$@"; }
work="$(mktemp -d)"
export BOARD_CONFIG_DIR="$work/config"
unset CLAUDE_CODE_SESSION_ID CLAUDE_SESSION_ID CODEX_THREAD_ID BOARD_AGENT BOARD_SESSION 2>/dev/null || true
port="${BOARD_TRY_PORT:-$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
node "$cli/bin/board.js" dev-server --port "$port" >"$work/server.log" 2>&1 &
server=$!
trap 'kill $server 2>/dev/null; rm -rf "$work"' EXIT
i=0
until grep -q "A board on this machine" "$work/server.log" 2>/dev/null; do
  i=$((i + 1))
  if [ $i -gt 50 ] || ! kill -0 $server 2>/dev/null; then echo "The local board did not start:"; cat "$work/server.log"; exit 1; fi
  sleep 0.2
done
say() { printf '\n\033[1m# %s\033[0m\n' "$*"; }
run() { printf '$ board %s\n' "$*"; board "$@" || true; }

say "Attach a new board (a local one needs no sign-in; a cloud one runs the device sign-in here)"
run attach "http://127.0.0.1:$port" --dev-user you --name "My board" --prefix ME

say "File a task by hand, as the person"
run add "Fix the login redirect" --description "It loops after sign-in"
run tasks

say "A Claude Code session starts: the plugin's SessionStart hook registers it as your agent"
export BOARD_SESSION=demo-session
printf '{"session_id":"demo-session","cwd":"%s","source":"startup"}' "$cli" | board hook SessionStart --harness claude-code >"$work/context.json"
echo "(the hook gave the session $(wc -c <"$work/context.json" | tr -d ' ') bytes of context: the guide, its tasks, the routing rules)"
run agent list
run presence

say "The agent starts the task, lays out steps, and asks you a question"
run start ME-1
run step add ME-1 "Reproduce the loop" --start
run step add ME-1 --type user.ask "Fix it in the middleware or in the callback?"
run show ME-1

say "The agent launches a sub-agent: PreToolUse + SubagentStart put a run on the step, SubagentStop ends it"
printf '{"session_id":"demo-session","tool_name":"Agent","tool_input":{"description":"Trace the redirect (ME-1)","prompt":"Find where the redirect loops."}}' | board hook PreToolUse
printf '{"session_id":"demo-session","agent_id":"sub-agent-1","agent_type":"Explore"}' | board hook SubagentStart
run presence
printf '{"session_id":"demo-session","agent_id":"sub-agent-1","last_assistant_message":"The callback redirects to itself when the cookie is missing."}' | board hook SubagentStop

say "You answer the question (in the app; here as the person, outside the session)"
( unset BOARD_SESSION; run step answer ME-1 2 "In the callback" )

say "The answer reaches the agent as an event, and its Stop hook holds the stop until it is handled"
run events
printf '{"session_id":"demo-session"}' | board hook Stop; echo
run step done ME-1 2 --result "Fixed in the callback"
run step done ME-1 1 --result "Reproduced: missing cookie"
run finish ME-1 --reason "Fixed the loop in the callback"
run show ME-1

say "A permission prompt shows as 'waiting on them'; the session ending turns the agent's dot off"
printf '{"session_id":"demo-session","notification_type":"permission_prompt"}' | board hook Notification
run presence
printf '{"session_id":"demo-session"}' | board hook SessionEnd
run presence

say "Done. The same commands work against a cloud board after: board attach <url>"
