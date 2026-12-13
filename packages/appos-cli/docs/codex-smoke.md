<!-- A copy of assistant-ui/board packages/cli/docs/codex-smoke.md at 67686c274f99a336fc61e2ccf7203eded88e58e4: change it there, then pnpm -C packages/appos-cli sync:board. -->
# Codex smoke test

The Codex plugin (`plugin/.codex-plugin/plugin.json`, `plugin/hooks/codex-hooks.json`, `plugin/.mcp.json`) was written from Codex's documentation and has never run: Codex was not installed on the machine that built it. This is the first run, about 15 minutes, on a machine with Codex. Each step says what to expect and what to change if it differs.

Setup, in the checkout:

```sh
packages/cli/scripts/install.sh --no-plugin     # `board` on the PATH
board dev-server &                              # a board on this machine, port 4747
board attach http://127.0.0.1:4747 --name 'Codex check' --prefix CX
```

| # | Do | Expect | If not |
| --- | --- | --- | --- |
| 1 | `codex plugin marketplace add <checkout>` then `codex plugin marketplace list` | A marketplace `agentbase` with the plugin `board` | Codex reads `.agents/plugins/marketplace.json` at the repository root. Compare its `source` shape with one Codex generates for a scaffolded plugin and fix the file |
| 2 | `board install codex` (it turns the plugin on and trusts its hooks), then start `codex` in any repository and run `/hooks` | The plugin's hooks, trusted (codex-cli 0.142.5 lists 7: no SessionEnd) | Hooks missing: Codex did not take `"hooks": "./hooks/codex-hooks.json"` from `.codex-plugin/plugin.json`. Rename the file to `hooks/hooks.json` in a Codex-only copy of the plugin, or move the path under `extensions["com.openai"].hooks` in a root `plugin.json` |
| 3 | In another terminal: `board agent list` | The session, harness `codex`, connected | Nothing: SessionStart didn't run or had no `session_id`. Run `echo '{}' \| board hook SessionStart --harness codex` by hand, and look at what Codex puts on a hook's stdin (a hook command of `cat > /tmp/hook.json`). The CLI reads `session_id` and `cwd`; add the field Codex uses in `src/hooks.ts` (`HookInput`) |
| 4 | Ask the session: "what does the board guide say about finishing a task?" | It answers from the guide (the SessionStart hook printed it as context) | The hook prints plain text on stdout for Codex. If Codex wants JSON, give it the same `hookSpecificOutput.additionalContext` shape Claude Code gets (`context()` in `src/hooks.ts`) |
| 5 | Ask: "list the board MCP tools" | `events` and `tasks` | Codex's docs show `mcp.json` (no dot) with a `type` per server, and no stdio example. Add a root `mcp.json` with the stdio form Codex accepts, pointing at `board mcp` |
| 6 | Ask: "file a task for adding a README line, and start it" | `board tasks` shows it In progress with the session as its agent | The `board` command works in any shell; this checks the session's start reached the model (step 4) |
| 7 | From the other terminal: `board step add CX-1 --type user.ask 'Which file?'`, then `board step answer CX-1 <N> README.md`. Then send the session any message | At the end of that turn it calls `events`, sees the outcome and closes the step with a result; or the Stop hook holds the turn with the outcome as its reason | Codex makes a blocked Stop's reason a new prompt. If the turn just ends, check that the Stop hook ran (`board agent list` shows the agent's last beat) and what it printed |
| 8 | Leave the session idle and hand it a task: `board add 'Idle check' && board start CX-2 --agent <id from step 3>` | Nothing happens until the next turn. Expected: the plugin has no way to wake an idle Codex session (`board codex` does: `docs/codex-integration.md`) | – |
| 9 | Have the session start a sub-agent with "(CX-1)" at the end of its description | A run on a step of CX-1 in `board show CX-1`, ended when the sub-agent stops | Codex has SubagentStart and SubagentStop; the brief comes from PreToolUse on the launching tool, whose name is `Agent` or `Task` in Claude Code. Find Codex's tool name in the PreToolUse input and add it to `isAgentTool` and to a PreToolUse entry in `codex-hooks.json` (there is none yet) |
| 10 | Quit Codex | `board agent list` shows the agent gone; `board tasks` shows its task as "needs you: its agent is gone" | SessionEnd has a 1 s budget in Codex. If it never lands, the heartbeat rule covers it after 15 minutes |

Known before the run:
- Step 9 will not bind a run until the PreToolUse entry exists: the sub-agent's brief is only on the launching tool call.
- Codex asks to trust the hooks again after every change to them.
- No Notification hook in Codex: "waiting on you" comes from PermissionRequest only.

Write what differed at the bottom of this file and fix the plugin in the same pull request.
