#!/bin/sh
# Checks that an idle Claude Code session hears a board event and acts on it.
# Run it in a terminal you can watch. It opens a Claude Code session with the plugin loaded (nothing is installed, and
# it uses its own config directory and a board on this machine). You do two things:
#   1. Type "hi" once so the session has had a turn, then leave it alone.
#   2. About 30 seconds later a task is handed to the session from outside. Watch it wake up by itself
#      ("Monitor event: …") and work the task. Then type /exit.
# After you exit, the script prints PASS or FAIL from the board's own log.
set -eu
cli="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$cli/dist/cli.js" ] || (cd "$cli" && pnpm install && pnpm build)
command -v claude >/dev/null 2>&1 || { echo "Claude Code is not installed (claude not found)."; exit 1; }
work="$(mktemp -d)"
mkdir -p "$work/bin" "$work/project"
printf '#!/bin/sh\nexec node "%s/bin/board.js" "$@"\n' "$cli" >"$work/bin/board"
chmod +x "$work/bin/board"
export PATH="$work/bin:$PATH" BOARD_CONFIG_DIR="$work/config"
port="${BOARD_TRY_PORT:-$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
node "$cli/bin/board.js" dev-server --port "$port" >"$work/server.log" 2>&1 &
server=$!
driver=
trap 'kill $server $driver 2>/dev/null; rm -rf "$work"' EXIT
i=0
until grep -q "A board on this machine" "$work/server.log" 2>/dev/null; do
  i=$((i + 1))
  if [ $i -gt 50 ] || ! kill -0 $server 2>/dev/null; then echo "The local board did not start:"; cat "$work/server.log"; exit 1; fi
  sleep 0.2
done
board attach "http://127.0.0.1:$port" --dev-user you --name "Wake check" --prefix WAKE >/dev/null

# From outside the session: wait for it to register, give it time to go idle, then hand it a task.
(
  i=0
  while [ $i -lt 120 ]; do
    agent="$(board agent list --json 2>/dev/null | sed -n 's/.*"id":"\([^"]*\)".*/\1/p' | head -1)"
    [ -n "$agent" ] && break
    i=$((i + 1)); sleep 2
  done
  [ -n "${agent:-}" ] || exit 0
  sleep "${WAKE_AFTER_S:-30}"
  board add "Wake check: add a note that says awake to this task, then finish it" >/dev/null
  board start WAKE-1 --agent "$agent" >/dev/null
) &
driver=$!

echo "Opening Claude Code. Type: hi   then wait about ${WAKE_AFTER_S:-30} seconds without typing. /exit when it has worked the task."
(cd "$work/project" && claude --plugin-dir "$cli/plugin" --allowedTools "Bash(board:*)") || true

echo
echo "The board's log for WAKE-1:"
board log WAKE-1 2>/dev/null || echo "(no task: the session never registered, so nothing was handed to it)"
if board log WAKE-1 2>/dev/null | grep -q "agent .*: note"; then
  echo "PASS: the idle session woke on the event and wrote its note."
else
  echo "FAIL: no note from the session's agent. If you saw \"Monitor event\" but no work, the model ignored it; if you saw nothing, the monitor did not start (Claude Code 2.1.310 or later is needed: $(claude --version 2>/dev/null))."
fi
