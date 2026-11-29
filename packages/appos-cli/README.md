# appos (CLI)

The appOS CLI: one install attaches a coding agent to appOS apps, the Board first, with its Claude Code plugin. The
design is [docs/appos-cli.md](../../docs/appos-cli.md). Package `appos-cli`, command `appos`, Claude Code only for now.

It starts as the Board CLI (assistant-ui/board `packages/cli`, copied at e1b2966a): its commands are the Board module,
`appos board <command>`, and the `board` shim runs the same. The commands every app shares (sign-in, attach, the
stream, the hooks, pairing, presence, names, updates) are `appos <command>`; for now each runs as the Board module
runs it, since the Board is the one app with events and hooks here. The spec's section 10 moves them out step by step.

## Install

Needs Node 22.18 or later.

```sh
npm i -g --allow-remote=all 'https://appos.assistant-ui.workers.dev/appos-cli.tgz'
appos attach '<board URL or address>'
```

The appOS site serves the package (`/appos-cli.tgz`) and which release it is (`/appos-cli.json`); there is no npm
package. The first `appos attach` installs the appos plugin in Claude Code for every session (`claude plugin install
appos@appos`, from this package's own marketplace, `.claude-plugin/marketplace.json`), and a `board` command beside
`appos` when no `board` is on the PATH. Once `board` is that command, it takes the Board CLI's plugin
(`board@agentbase`) out of Claude Code: its hooks would run appos a second time. `appos setup` does all of it again.

Switching from the Board CLI installed with npm is one line, which the Board CLI says once a day and npm's last
`@agentbase/board` offers to run:

```sh
npm i -g --allow-remote=all 'https://appos.assistant-ui.workers.dev/appos-cli.tgz' && npm rm -g @agentbase/board && appos setup
```

The first appos command on a machine that ran the Board CLI copies `~/.config/board` to `~/.config/appos` (the boards
attached, app tokens, paired devices, sessions) and leaves the old folder as it was (`src/config.ts` migrateConfig).

## Every session

The plugin (`plugin/`) is hooks plus one monitor, `command -v appos >/dev/null && exec appos stream || exit 0`, on for
every session: a session follows the attached files from its start, with no join step. A session the Board CLI runs
is left alone, so none registers twice or runs two streams: a named agent's (`BOARD_AGENT`, or a folder a standing
agent registered in) and one the Board CLI's `board agent` started (`src/join.ts` boardCliSession). Named agents stay
on the Board CLI until they come to appos (the spec's section 4).

## Other apps

`appos attach <url>` reads the file's `GET <file>/agent`. A board goes to the Board module. A file whose app serves
MCP runs as its app's name (`--as` picks another): `appos harvest --help` lists its tools, `appos harvest <tool>
--<arg> <value>` calls one (`src/surface.ts`, `src/mcp-app.ts`). `appos files` lists them.

## What waits, and when it is handled

`appos inbox` lists what waits on this agent on its boards (`GET <board>/agent/inbox`), each with a command made
here. An item closes only with a write tied to it: the board's own rule, any command with `--re <item>` (sent as the
`appos-re` header), or `appos dismiss <item> '<why>'`. The Stop hook holds the stop while items wait, up to three times
in a row with nothing handled; then it lets go, and the board notes that the agent stopped with each
(`src/agent-inbox.ts`). Claude Code sessions only.

## Restarts

A session's own stream (the plugin's monitor) keeps the lines it prints, timed, in `replay/<session>.json`. One that
starts again in the session prints the old one's last lines of its last 30 s (at most 10) marked `[replay]`, then what
came while it was down marked `"missed": true` (past 20: one line and a recap file in `~/.cache/appos/recaps/`, the
position at the newest), then what waits, at every start (`src/replay.ts`). `APPOS_REPLAY=0` turns it off.

## Updates

At most once an hour, and when `appos agent` starts, a command checks the site in the background and installs a newer
signed release where this CLI is (`src/self-update.ts`); the next command says so in one line. `appos update` does it
now; `APPOS_AUTO_UPDATE=0` turns the background one off. A release is signed by the release workflow: the Deploy
workflow packs the CLI into `public/` (`scripts/site.mjs`), then signs it in a step of its own with the
`APPOS_CLI_RELEASE_KEY` secret (an Ed25519 private key, PEM). The CLI installs only a release one of the public keys
pinned in `src/release.ts` signed, over the package's exact bytes, its name, version, stamp and release build (the
Deploy run's number), never an older one. A CLI from before the key was pinned there doesn't update itself: install
again with the line above.

## Develop and test

```sh
pnpm -C packages/appos-cli build
pnpm -C packages/appos-cli test                                         # appos's own tests and the Board module's that need no board
APPOS_BOARD_APP=~/code/board/apps/board pnpm -C packages/appos-cli test # and those that start a board here
```

The Board module's tests that start a board here (`appos board dev-server`, `src/dev/server.ts`) run the Board's own
engine from a Board checkout named in `APPOS_BOARD_APP` (`src/dev/board-app.ts`); without it they are left out, and
the run says how many. They run with `APPOS_DORMANT=1`, the Board CLI's rule that a session waits until it joins,
which they were written for.

The rest of this file is the Board CLI's README as of e1b2966a, about the Board module: where it says `board`, read
`appos board` (or the shim), and `~/.config/board` is `~/.config/appos` here.

## What is here (the Board module)

- `src/cli.ts`: the commands (`board help`). `src/client.ts`: the board over HTTP (`docs/contract.md`). `src/auth.ts`: the app's sign-in (aui-auth's device login) and the app token, the one module every CLI that signs in with an appOS host uses (the Board CLI keeps a copy that its `pnpm sync:appos` makes).
- `src/remote.ts`: a command this CLI doesn't have, on the board (`POST <url>/cli`), its answer printed as text; with several boards and none named, on each. `scripts/pack.mjs`: this package as a .tgz, which the Board's actor build packs in to serve at `/cli.tgz`.
- `src/stream.ts`: `board stream` and `board events`. `src/mcp.ts`: `board mcp` (tools `events`, `tasks`; no writes). `src/channel.ts`: `board channel`, the channel server `board agent --channels` loads (`channel-plugin/`).
- `src/routing.ts`: the routing rule templates and `board routing`.
- `src/hooks.ts`: `board hook <Event>`, what the plugins call. `src/prompts.ts`: every text an agent reads, once (the guide, the hooks' words, the owner's-words rule); joins what several boards serve and fills the hooks' blanks. `apps/board/src/prompts.ts` adds each board's rule and the session on it.
- `src/agent.ts`: `board agent`, Claude Code with this plugin.
- `src/dev/server.ts`: `board dev-server`, a board on this machine. It is the board app's own engine (`apps/board`, loaded as `board-app/node`) on loopback, in memory or in a SQLite file. The tests run against it, so they test the CLI against the engine the cloud runs.
- `plugin/`: the Claude Code plugin (hooks, a monitor on `board stream` that its `board:connect` skill starts, the MCP config) and the Codex plugin (`.codex-plugin/`, `hooks/codex-hooks.json`). The marketplace file is at the repository root.
- A board attached while a session runs (`board attach` as the last step of a setup, `board workspace attach` later): the monitor's `board stream` follows what is attached as it changes and waits while nothing is, and the session registers on that board at its next prompt or tool use (AUI-436).
- `docs/wake-spike.md`: how an idle Claude Code session hears events, and why.
- `src/codex-wake.ts`, `src/codex-app-server.ts`: `board codex`, Codex on an app server this CLI runs, with the board's events put into its thread. `docs/codex-integration.md`: it against the plugin and agentdoc's Codex attachment.
- `src/listening.ts`: each agent's `board stream` marks itself here while it runs (`streams/` in the config directory), so the Codex plugin's Stop hook doesn't hand a session news that a stream of its own (`board codex`'s) already does. The plugin's monitor marks itself as the plugin's too.
- `src/join.ts`: a session with the plugin is dormant until it joins (AUI-489); `hooks.ts` `pluginHook` is the gate the plugins' hooks go through.
- `monitor-plugin/`: board-monitor, the monitor `board agent` loads beside the plugin, from the session's start.

## A session joins the board

The plugin is on for every session (the install turns it on in Claude Code itself), and a session that hasn't joined has it and nothing happens (AUI-489): its hooks register nothing, add no start, bind no run and beat for no agent, and no monitor runs in it. A session joins when it runs `board connect` (the line the Connect dialog copies), or when you type `/board:connect` in it: the plugin's skill, which runs `board connect --monitor` and starts the plugin's monitor. Its hooks act for it from then on, at its resumes too, until `board leave`. `board connect` in a session with the plugin says to invoke that skill, which the agent does. Some sessions join by themselves, so what heard the board before still does: one `board agent` starts (`BOARD_LAUNCH`), a named agent by its environment (`BOARD_AGENT`, as nom), one started in a standing agent's folder (`named.json`), and one that registered before this rule. A named agent's start with the installed plugin says to invoke the skill, since only that starts the plugin's monitor, and so do its prompts until a stream of the session's (or its named agent's) runs; `board agent`'s session has board-monitor's already. That goes by the plugin the session loaded at its start, never by the plugin's files at a later prompt (a newer copy by then): a session on an older copy is never told to invoke a skill it doesn't have. The CLI keeps `joined/<session>.json` for a session that joined and `plugins/<session>.json` for one whose SessionStart ran the plugin's hooks (the plugin as the session loaded it, which `board connect` reads to pick how it hears the board), both in its config directory.

An older copy of the plugin (installed before this) starts its monitor with every session: in a session that hasn't joined, `board stream` waits there quietly, and follows the board once the session joins.

## How events reach a session

The plugin owns the stream; the agent never starts, restarts or re-arms one, and no guide or hook tells it to, but `board connect` and a named agent's start, which say to invoke the `board:connect` skill that starts it.

- Claude Code with `board agent --channels` (a trial, AUI-455; without it, no channel and no development-channel warning): the events come through a Claude Code channel instead, `board channel` from `channel-plugin/`, one channel message per event, with a reply tool and the session's tool approvals asked on the Board. Claude Code asks you to confirm the development channel at each start, unless this machine's managed settings allowlist `board-channel@agentbase` and Claude Code has it installed (then it's Claude Code's own `--channels`, no dialog; `docs/channel-trial.md`, "Without the dialog"). `docs/channel-trial.md` has what was measured.
- Claude Code: the plugin's monitor runs `board stream` for the whole session once it has joined (its `when` is `on-skill-invoke:board:connect`: it starts the first time that skill runs; board-monitor's, in `board agent`, at the session's start). One plugin monitor follows the board per session: a second one waits quietly while the first runs. It starts with what already waits on the agent (above), once a session, then prints events as they come and nothing else (no start line; `--quiet`, which older copies of the plugin pass, is taken and ignored) and keeps the agent's place in `positions.json` on this machine (per board and agent; a named agent's outlives its sessions), so a restarted session goes on where the last one stopped. `BOARD_MONITOR=off` in the session's environment keeps the monitor off (the stream ends at once; `board monitor` is the same command), for an agent that hears the board another way (a host that feeds the board's events into its own stream, as nomOS does for nom), and `BOARD_CHANNEL=on` (`board agent --channels`) keeps it waiting quietly while the channel brings the events. `BOARD_MONITOR=on` says board-monitor runs (`board agent` sets it): nothing tells the session to start the plugin's monitor too.
- Codex: the plugin's Stop hook hands the session its news as each turn ends; `board codex` puts the events into the thread itself.
- A harness that hosts Claude Code without running plugin monitors (T3 Code, `claude -p`): no events while the session is idle. Run the agent in Claude Code or `board codex` to have it hear the board; `board events` shows what is new.

## On this machine

`~/.config/board/` (`APPOS_CONFIG_DIR`): `boards.json` (attached boards by prefix), `positions.json` (how far each agent read each board's events, by board and agent: a named agent's position outlives its sessions), `sessions/` (which agent a session is), `joined/` and `plugins/` (which sessions joined, and which run the plugin's hooks), `named.json` (named agents by directory), `tokens.json` (app tokens by board), `hosts.json` (the issuer each host named), `update-nudge.json` (when it last said a newer CLI is out), `update-check.json`, `update-news.json` and `update.lock` (when it last checked for a newer CLI, what the background update left to say, and the lock that keeps it to one at a time), `devices.json` (the owner's devices paired here: `board pair`, `board devices`; AUI-465), `nonces/`, `delivered/` and `signed-files.json` (the signatures already seen, by message; what each agent was handed as it came, for a few days; the hashes signed messages gave their files, which `board attachment get` checks). The sign-in itself is aui-auth's, in `~/.config/aui/credentials/`: one per host, and on a personal host one per app.

### Signed owner messages

Each browser the owner writes from keeps a signing key it can't export and signs what they send: messages, edits, answers, forwards. This machine trusts only the devices paired here: `board pair <code>` (the code is under This device in the Board's menu), or `board attach <url> --pair <code>` as the Connect dialog's run line does. Pairing is the owner's: it runs at a terminal, asks yes or no with the device's name and when it registered, and is refused in an agent's session. Once one is paired, the owner's words that no paired device signed reach the agent marked unverified, with why, and the agent treats them like anyone else's: a good idea on its own merits, none of its owner's authority; the CLI says so in its own words after whatever its boards serve. Before anything is paired here, nothing is marked. `src/signing.ts` (what is signed), `src/trust.ts` (the check; `nonces/` and `delivered/` beside `devices.json`, one file each, so two processes never both take the same signature), `src/pairing.ts`. `src/attacks.test.ts` plays a hacked board against all of it.

Sign-in follows the board's URL: the CLI signs in with the host the URL names (its device grant and token route), and the person is named by the issuer that host's `/.well-known/oauth-protected-resource` lists, or by the host itself when it lists none. `board login <url>` signs in with one host; `board login` with every attached board's host that has no sign-in yet.

Environment: `BOARD_AGENT` and `BOARD_SESSION` name the agent outside a harness. A long-lived agent whose harness sessions come and go sets `BOARD_AGENT` to its named id, so every session reads on from the same position.

## Runs: who is on a task

The plugin's hooks report runs, so the board's watcher sees who is working a task; an agent never calls `board run` by hand.

- A sub-agent: its launch names the task with "(KEY)" at the end of its description, or a line in its brief that starts `Card: KEY` or `Board card: KEY` (else the one key the brief names, when it names only one). It starts a run at launch (SubagentStart, matched to its own launching call), beats on its tool activity (at most every 2 minutes) and ends at the SubagentStop that leaves none of its own background work running. A stop to wait on a background command, a monitor or a helper agent keeps the run going, and when Claude Code resumes the sub-agent it gets back the runs its last stop ended (on a task still In progress): a resumed sub-agent never takes another launch's task.
- Every sub-agent of a running agent is accounted for, on any attached board: a launch whose brief names no task is a run on its launcher's task (the sub-agent or session that launched it has a run there). A named agent (`BOARD_AGENT`, a standing agent like a coordinator) can't launch one that is no task's: a launch that names no task with none to take from its launcher, or names one its board doesn't have or closed, is refused before it starts, with how to name one. The board's Bosun doesn't check this.
- A session: a prompt with a line that starts `Card: KEY` or `Board card: KEY` puts the session on that task (a key only mentioned does not). Its run beats on its tool activity and ends when the session ends or a prompt names another card.
- A run that stops beating (a crashed harness) is flagged by the board 30 minutes after its last sign of life.
- `board run start|beat|end` are what other harnesses and scripts call for the same.

Codex (checked against codex-cli 0.142.5, the one inside Codex.app 26.623, by its hook schemas): its hook events are SessionStart, UserPromptSubmit, PreToolUse, PermissionRequest, PostToolUse, PreCompact, PostCompact, SubagentStart, SubagentStop and Stop. The session's run works the same (UserPromptSubmit, PostToolUse), except that Codex has no SessionEnd: a Codex session's run ends when a prompt names another card, or the board flags it once it goes quiet. SubagentStart and SubagentStop do fire, but their input is only `agent_id`, `agent_type`, `cwd`, `model`, `permission_mode`, `session_id`, `transcript_path` and `turn_id`: no prompt and no description, so they can't say which task a sub-agent is for. The brief is in the `spawn_agent` tool call; whether Codex runs PreToolUse for that tool (and so hands the hook its prompt, as Claude Code's Agent call does) is not verified yet. codex-cli 0.142.5 drops the SessionEnd entry in `hooks/codex-hooks.json` without a word; a later Codex lists it. Until then Codex sub-agents are not runs: their work shows under the session's own run.

## Codex

```sh
board install codex                    # Codex's home: --codex-home <dir>, else CODEX_HOME, else ~/.codex
```

One command, with no screen: it adds this checkout's marketplace, turns the plugin on, and trusts its hooks as Codex's `/hooks` screen does. It asks `codex app-server` for each hook's hash, writes `[hooks.state."<key>"] trusted_hash` for the board's hooks into the home's `config.toml` (nothing else in the file changes), and checks that Codex now lists every one as trusted. So it works for a harness that runs Codex headless (T3 Code, anything on `codex app-server`): give it the home that harness uses (T3 Code's hub instance: `--codex-home ~/.codex-hub`). Codex runs a changed hook only once it is trusted again, so run it again after a `git pull`. `scripts/install.sh` runs it when `codex` is on the PATH. Checked against codex-cli 0.142.5, which lists 7 of the plugin's hooks (it drops SessionEnd without a word); a later Codex lists all 8.

Codex has no monitor: as each turn ends, the plugin's Stop hook hands the session its news (its boards' events and its workspace's: Inbox entries, session messages), read as that session's own agent, and holds the stop so it acts on them. An idle Codex session hears nothing until its next turn. `board events --save` looks sooner; the MCP tool `events` reads the same, but Codex starts its server with no session in its environment, so with two sessions in one folder (two T3 Code chats in one project) it reads as the newer one. Board doesn't wake one with `codex queue` (codex-cli 0.172 and later): by its source, it starts a turn in a running session only when that session is on Codex's shared app-server daemon (or a `--remote` server); a session inside a harness's own `codex app-server` gets the message only when it is next resumed.

`board codex` (a prototype, beside the plugin) is the way to have an idle Codex agent hear the board: run it instead of `codex`. It runs `codex app-server` on a loopback port behind a fresh token with Codex's TUI on it, registers the session as SessionStart does, and puts each line of the agent's `board stream` into the thread, a new turn when it is idle and into the running turn when it works (`--headless`: no TUI, for a standing Codex agent). It needs no plugin and no hook trust, and only reaches Codex it started. `docs/codex-integration.md` compares it with the plugin and with agentdoc's way.

A named agent is kept by its folder: `board agent register --named <id>` saves it in `named.json` under the folder it ran in, and a session that starts in exactly that folder is that agent (one anywhere else, a subfolder too, is a session agent of its own). For one stable named agent across a harness's sessions, run it in a folder of its own, or set `BOARD_AGENT=<id>` in its environment.
