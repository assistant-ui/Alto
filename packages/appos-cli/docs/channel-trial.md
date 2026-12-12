<!-- A copy of assistant-ui/board packages/cli/docs/channel-trial.md at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board. -->
# The board's events through a Claude Code channel: a trial

Nov 27, 2026, Claude Code 2.1.332, Haiku 5.5, a personal plan. AUI-455.

`board agent --channels` starts Claude Code with the board's events coming through a [channel](https://code.claude.com/docs/en/channels-reference) instead of the plugin's monitor. Nothing changes without the flag.

## What it is

- `board channel` (`src/channel.ts`): a stdio MCP server that declares `claude/channel` and `claude/channel/permission`. It follows the agent's lanes with the same code as `board stream` (position in `positions.json`, reconnects, beats, the workspace's lane, and since AUI-451 what already waits on the agent first, once a session) and sends each event as one `notifications/claude/channel`: the event's text as content, and `board`, `seq`, `type`, `task`, `session`, `message`, `step`, `from`, `next` as meta.
- A `reply` tool: on a task's conversation (`board reply`) or in the owner's session thread (`board session say`).
- Permission relay: a tool approval Claude Code asks for becomes a `user.approve` step on the task the session works (its own run's task, else the task of the last event it was handed). The owner's answer there goes back as the verdict. Claude Code applies whichever answer comes first, the terminal's or the Board's.
- `channel-plugin/` (`board-channel`): declares the server and binds a channel to it. `board agent --channels` loads it with a second `--plugin-dir` and names it to the development flag: `--dangerously-load-development-channels plugin:board-channel@inline`. It sets `BOARD_CHANNEL=on` (the server follows nothing without it) and `BOARD_MONITOR=off`. With `BOARD_CHANNEL=on` the plugin's monitor sleeps instead of exiting: an ended monitor is news Claude Code hands the model, which cost a turn at each start.
- The session's start says only that events come by themselves (`WAKE_LINES.session`, as for every plugin session); the server's own `instructions` say they come as `<channel>` messages, with `next` as an attribute and the `reply` tool to answer.
- It answers `initialize` with protocol 2025-06-18 and refuses `server/discover`: on the 2026-07-28 revision Claude Code doesn't register a channel.

## Measurements

A board on this machine (`board dev-server`), an interactive `board agent --channels` under a pty (a Python driver sending the keystrokes), and the session's transcript for what the model saw. Times are from the channel's own log (`BOARD_CHANNEL_LOG`) and the transcript.

| Question | Result |
| --- | --- |
| Does a pushed event wake an idle session? | Yes. A task handed to the session (`board start TR-1 --agent <session>`): pushed 0.45 s after the command started, and the model's request went out 0.13 s after the push. It read the task, replied "awake" with the reply tool and closed the step. |
| Ordering under a burst of 20 | 21 owner messages posted in 0.7 s: pushed in 3 batches (the stream's 200 ms batching), all 21 in order, none lost. The first turn took the first 5. The other 16 arrived while it worked and came together at the start of the next turn, each still its own message, in order. The model's one reply listed 1 to 20 in order. 21 events, 2 turns. |
| What the model sees | One user message per event: `<channel source="plugin:board-channel:board" board="TR" seq="83" type="message" task="TR-1" message="m_…" from="you" next="board reply TR-1 &apos;&lt;your reply&gt;&apos;">Your owner you wrote on TR-1: …</channel>`. The `next` value arrives entity-escaped; the model used it fine. The server's instructions are in its context under "plugin:board-channel:board". The terminal shows a one-line `← board: …` per event. |
| Reply tool round trip | Task: the call took 27 ms, and the message is on TR-1 as the agent. Session: the owner's session message to the agent's reply in the thread took 1 s, the model's turn included. The tool is deferred, so the first use in a session costs one tool search. |
| Permission relay | A Write in manual mode: the approval request came 1.7 s after the message that asked for it, and the step was on TR-1 8 ms later, with the path and content as its detail. Approve on the Board: the verdict went out 0.33 s later, the file was written and the reply posted. Reject: the model was told no and didn't retry; the rejection's words don't reach Claude Code (a verdict is only allow or deny). Answered at the terminal first: the Board's step stays open, because Claude Code doesn't tell the channel. A later answer there sends a verdict Claude Code ignores, and the step is closed. Steps still open when the session ends are closed then. |
| Events while the session is closed | Nothing runs, so nothing is pushed: a channel has no replay. The position is the catch-up. `board agent --channels -c` (same session, same agent) read on from it: 3 messages sent while closed were pushed 0.23 s after the channel connected (that run had the start delay at 0) and handled in one turn. A fresh `board agent --channels` is a new session agent that starts reading at the head. The 2 messages sent while closed never reached it as events. It found the unreplied one from the session start and `board show` (TR-1 "needs you: its agent is gone"). A named agent keeps its position across sessions, so it gets them. This is the same as the monitor today. After merging AUI-451, `--resume` of the first session again: the 2 messages came from its position, nothing twice, and its catch-up was marked done for the session. The catch-up's own rows (a task that is its turn) reaching the channel first is covered by `channel.test.ts`, not seen live. |
| Start-up | Claude Code registered the channel listener 6 ms after `initialized`. The server waits 1.5 s before its first push anyway, since a push before registration is dropped silently. The development-channel dialog comes before any MCP server starts, so nothing is pushed while it waits. |
| Presence | The session showed as connected while open and was gone once it exited, as with the monitor. |

## What I couldn't verify

- I never saw the screen: the pty driver typed the keys and I read stripped terminal output and the transcript.
- Only a board on this machine, not a cloud board, and no outage or reconnect during a live session (the stream code is the same as `board stream`'s, which its tests cover).
- Only Haiku 5.5, only a personal plan (a Team or Enterprise org must turn channels on), and no session left idle for hours.

## Costs

- Claude Code shows a full-screen "Loading development channels" dialog at every start and waits for Enter. An unattended start needs something to press it (the trial's pty driver did) until the plugin is on an allowlist: Anthropic's (the official marketplace) or an org's `allowedChannelPlugins`.
- The startup notice adds "plugin:board-channel@inline · plugin not installed". It's cosmetic: the plugin is loaded inline.
- Channels are a research preview; the flag and the protocol may change.

## Without the dialog: this machine's allowlist (AUI-491)

On a personal account Claude Code takes a channel allowlist only from the machine's managed settings (`/Library/Application Support/ClaudeCode/managed-settings.json` on a Mac, `/etc/claude-code/` on Linux, `C:\Program Files\ClaudeCode\` on Windows; AUI-455 tried user, project and local settings: ignored). Its `allowedChannelPlugins` replaces Anthropic's list (Discord, Telegram, fakechat, iMessage), and an entry names a plugin by its marketplace, so the plugin has to be the installed `board-channel@agentbase` (this repository's `.claude-plugin/marketplace.json`), not the `@inline` copy `--plugin-dir` loads.

- The file, written by an admin (it takes `sudo`): `{ "channelsEnabled": true, "allowedChannelPlugins": [{ "marketplace": "agentbase", "plugin": "board-channel" }], "prependPlugins": [] }`. List any of Anthropic's four you use beside it. `prependPlugins: []`: any non-empty managed settings file otherwise seats Claude Code's built-in security-default plugin outermost (Claude Code 2.1.332); an empty list leaves it out.
- The plugin, installed and turned off, so only the sessions that ask for it have it: `claude plugin marketplace add assistant-ui/board` (or a checkout), then `claude plugin install board-channel@agentbase && claude plugin disable board-channel@agentbase`.
- Then `board agent --channels` runs `claude --plugin-dir <board plugin> --channels plugin:board-channel@agentbase --settings '{"enabledPlugins":{"board-channel@agentbase":true}}'`: the plugin on for that run, no dialog, and `-p` works (Claude Code ignores only the development flag there). Allowlisted but not installed: the development channel as before, and it says what to install. Not allowlisted: the development channel.

## When the session hears nothing (AUI-474)

In the trial, a session twice heard nothing while looking healthy: the `board` on the PATH (a checkout behind main) had no `channel` command, and Claude Code remembered the failed server in `mcp-needs-auth-cache.json` and skipped it after; and a channel Claude Code doesn't allow has its messages dropped, with the notice behind "more notices hidden". `src/channel-check.ts` covers both:

- Before claude starts, `board agent --channels` runs the PATH's `board channel` with nothing on its stdin. A CLI without the command stops the launch, naming that `board` and what it said. A `board-channel` entry in Claude Code's failed-server file is said too.
- The launch gets a status file (`BOARD_CHANNEL_STATUS`). The channel server notes when Claude Code started it and when it pushed its first message, then, 10 s later, whether that message is in the session's transcript. One that isn't: it stops following.
- The plugin's monitor, asleep while the channel follows, watches that file. If the server hasn't started 30 s in, or its message was dropped, the monitor tells the session why in one line (the /mcp ✗ and the cache file, or the allowlist and the development flag) and follows the board itself. Once claude exits, `board agent` says the same in the terminal.

## Recommendation

Not yet as the default. It delivers what the monitor does (an idle session wakes, order holds, the position covers restarts; I didn't time the monitor beside it), and the development dialog at every start doesn't suit unattended agents like nom. What it adds is worth keeping behind `--channels` for interactive sessions: one message per event with its routing as attributes, a reply tool, and approvals from the Board. Switch once the plugin can be named to Claude Code's own `--channels` flag, which means getting `board-channel` onto Anthropic's allowlist.
