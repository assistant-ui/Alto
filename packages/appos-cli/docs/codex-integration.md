<!-- A copy of assistant-ui/board packages/cli/docs/codex-integration.md at 35f75cbadf40104921cd634b677c10c83e3beeff: change it there, then pnpm -C packages/appos-cli sync:board. -->
# Codex on the board: the plugin, `board codex`, and agentdoc's way

Nov 25, 2026, against codex-cli 0.142.5 (the one inside Codex.app).

**Bottom line.** Keep the plugin and add `board codex` beside it; don't pivot to agentdoc's approach. The plugin works in every Codex host and is the only path that records runs and "Card: KEY". But an idle Codex agent never hears the board through it. `board codex` (this change) fixes that for Codex started through it: the board's events go straight into the thread, as a new turn when it is idle and into the running turn when it is busy. That was checked end to end with the real Codex. agentdoc's current way wakes a Codex session you started yourself, but only through the Codex desktop app's private IPC socket or a daemon socket, and those can change in any release.

| | Plugin today (hooks + MCP `events`) | `board codex` (this change) | agentdoc (`! agentdoc` inside Codex) |
| --- | --- | --- | --- |
| Setup for a person | `install.sh`, `board install codex` (trusts the hooks), start Codex | `board codex` instead of `codex`. No plugin or hook trust needed | `agentdoc login`, start Codex, type `! agentdoc` in every session |
| Idle agent hears the board | No: its Stop hook hands it the news as its next turn ends | Yes: a new turn when idle, a steer when busy | Yes in the desktop app or on a daemon; otherwise it polls |
| Which Codex | Any host that runs the hooks (CLI, desktop, T3 Code once trusted) | Only Codex started by `board codex` (its TUI, or `--headless`) | Desktop app; CLI only with the app-server daemon; not T3 Code |
| Runs for sub-agents, "Card: KEY", beats per tool call | Yes | No (they come from the hooks; with both installed you get both) | Not applicable |
| Presence (working, waiting on you, idle) | From hooks | From the thread's status | Not applicable |
| Leans on Codex internals | Hook schema and trust hashes (`hooks/list`, `config.toml` `hooks.state`) | The app-server protocol (`thread/*`, `turn/start`, `turn/steer`), `--remote`, WebSocket token auth | Desktop IPC frames and versions (`thread-follower-start-turn`), the control socket path, `codex queue` |
| Breaks when | Hooks change (run `board install codex` again) | The app-server protocol changes (the one Codex's own TUI and IDE extension use) | The desktop app changes its private IPC |
| Code to keep | Already there | About 450 lines (`src/codex-wake.ts`, `src/codex-app-server.ts`) and their tests | About 1,150 lines of Codex code in five files |

## What agentdoc does

agentdoc (assistant-ui/agentdoc, `packages/agentdoc` on main) has had two Codex paths. This is from its source and README; it wasn't run here.

1. **Launcher**, from July 2026 (`src/codex.ts`; since October only its tests use it). It ran `codex app-server --listen ws://127.0.0.1:<port>` as a child and connected to it over JSON-RPC. Then it started the TUI with `codex --remote <url> -- <skill>` and followed `agentdoc stream`. Each stream line went into the thread: `thread/read` for its status, then `turn/steer` on the running turn or `turn/start` when idle. It found the thread from the `thread/started` notification. The listener had no token, so any local process could drive that Codex.
2. **Attach**, since Oct 3 (`src/standalone.ts`, `src/standalone-host.ts`, `src/codex-desktop.ts`). "Agentdoc never launches a coding agent." You type `! agentdoc` inside a running Codex. It reads `CODEX_THREAD_ID`, finds the `codex` process above it, and starts a detached listener that exits with that process. Delivery tries these in order:
   - The Codex desktop app's IPC socket (`$CODEX_HOME/ipc/ipc.sock`, length-prefixed JSON, `thread-follower-start-turn` and `thread-follower-steer-turn` sent to the thread's owner, protocol versions checked).
   - An app-server control socket (`$CODEX_HOME/app-server-control/app-server-control.sock`, WebSocket over a Unix socket), or `--app-server-url`.
   - `codex queue --thread <id>` (newer Codex), when asked for.
   - Otherwise "poll": the agent runs `agentdoc tasks`, and nothing wakes it.

   It starts an idle thread once with the skill (the "bootstrap"). It reconnects on drops and never resends an unconfirmed desktop push, so a dropped answer can't post the same batch twice. Codex needs no hooks for it.

So agentdoc moved from the launcher (what `board codex` is) to attaching: people start Codex themselves, and it tries the desktop app first. The price is the desktop app's private protocol.

## What `board codex` does

`board codex [--headless] [--codex-home <dir>] [<codex arguments>]` (`src/codex-wake.ts`). `board agent --codex` (or Codex picked in `board agent`'s picker) runs the same, with its TUI:

1. It runs `codex app-server --listen ws://127.0.0.1:<free port> --ws-auth capability-token --ws-token-sha256 <hash>`. The token is fresh for each run, only this process and its TUI know it, and a connection without it gets a 401. The server is in its own process group, so a Ctrl-C belongs to the TUI.
2. It runs the TUI in this terminal: `codex --remote <url> --remote-auth-token-env BOARD_CODEX_REMOTE_TOKEN <your arguments>`. With `--headless` there is no TUI: board starts the thread and prints what the agent says. The thread asks for no approvals, can write in its folder, and has the network on, so its `board` commands reach the board.
3. When the thread starts, it registers the session exactly as the plugin's SessionStart hook does (the same function). A named agent for its folder or `BOARD_AGENT` keeps its id; otherwise the thread is its own session agent. The guide is its first turn.
4. It runs the agent's `board stream` in process, with the same position, beats and stream mark as the Claude Code monitor's, and the same start: what already waits on the agent, as events. Each line goes into the thread through `turn/start` or `turn/steer`. `/new` or a resume in the TUI moves the stream to the new thread (written for, not yet tried with the real TUI).
5. The thread's status sets the agent's presence: working, waiting on you (an approval), or idle.
6. When the TUI exits, or on SIGTERM or SIGHUP, the session ends as SessionEnd ends it (a session agent shows gone; a named one stays), and the app server stops.

The plugin path is unchanged. The only shared edit is a fourth wake mode in `hooks.ts` (`app-server`), so the guide says events arrive by themselves.

## Checked with the real Codex

codex-cli 0.142.5 ran with a temporary `CODEX_HOME`, a local stand-in for the OpenAI Responses API (so turns ran with no account) and a board on this machine (`board dev-server`). No real board was involved.

- **Headless.** The session registered and its first turn was the guide. A task handed to it (`board start CX-1 --agent <thread>`) started a new turn. Codex ran `board note CX-1 …` with its own shell tool, and the note showed on the board as the agent's. A message sent while a slow turn ran went into that same turn (`turn/steer`). SIGTERM marked the agent gone and stopped the app server.
- **TUI** (under a pseudo-terminal). The TUI starts its thread at launch; `board codex` found it, registered it, and woke it with a task. The terminal showed the board's turns and the agent's command. Stopping it stopped the TUI and the server.
- **With the plugin installed too.** There was one agent (the same id), its hooks ran, and the wake-up still worked.
- **Approvals.** For a turn the board started, Codex asks the TUI (the thread's subscriber), so the person approves as usual.
- **Sandbox.** Under Codex's default sandbox (no network) with nobody to approve, a headless agent's `board note` hung, and the app server's own `-c` didn't reach the threads it starts. So the headless thread starts in workspace-write with the network on; then the note landed.
- **Tests.** `src/codex-wake.test.ts` covers this with a stand-in Codex (a WebSocket app server and a TUI client).

## Limits of `board codex`

- With a TUI the thread is Codex's own, under your config. In its default sandbox the agent's `board` commands need the network, so Codex asks you to approve them, as it does with the plugin.
- It only reaches Codex it started. A desktop-app chat, a plain `codex`, or a T3 Code thread still hears the board only at the end of a turn. For a standing Codex agent, run `board codex --headless` in its own folder.
- Delivery is at most once: the stream saves its position when it hands a line over. If Codex refuses the turn, the line is reported (with a TUI, once it exits), not retried.
- If the app server dies, `board codex` ends (there is no restart and no resume). A `kill -9` of `board codex` leaves the app server running.
- With the plugin installed too, the plugin's Stop hook hands nothing while `board codex`'s stream runs for the session (it would be the same news twice). The MCP tool `events` may still hand over an event the stream also delivers.
- `codex app-server` is marked experimental in `codex --help`. Its protocol is the one Codex's own TUI (`--remote`) and IDE extension use. A breaking change would show up in `codex app-server generate-ts`.

## Recommendation

Keep the plugin as the default for Codex: it works in every host and carries runs and card binding. Ship `board codex` as the opt-in way to get wake-up, for people who start Codex from a terminal and for a standing headless Codex agent. Don't port agentdoc's desktop-IPC attach for now; it is worth it only if Codex desktop is where people run the board's agents. Look again when Codex documents a way to send a message to a running session it doesn't own (`codex queue` reaching any session). Then the plugin can wake its own session and `board codex` can go.
