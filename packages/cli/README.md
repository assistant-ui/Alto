# alto (CLI)

The Alto CLI (`alto`, package `alto-cli`) attaches a coding agent to Alto apps, starting with Inbox. It runs
Claude Code, Codex and Antigravity's CLI (`alto agent [--claude | --codex | --antigravity]`, `alto inbox codex`,
`alto inbox antigravity`). Only Claude Code gets the plugin, so only it gets permission prompts in Inbox and the
inbox check before a session stops.

Its Inbox commands are `alto inbox <command>`: Inbox's tools over MCP (below, "Other apps"), and the Inbox module for what isn't a tool yet. The commands every app shares (sign-in, attach, the
stream, the hooks, pairing, presence, names, updates) are `alto <command>`, and each runs in the Inbox module, since
Inbox is the one app with events and hooks here (`src/edition.ts` names them).

## Install

Needs Node 22.18 or later.

```sh
npm i -g @alto-os/cli
alto attach '<board URL or address>'
```

npm's `@alto-os/cli` (`packages/cli-npm`) is only a starter: its first run puts the release the Alto site serves in
`~/.local/share/alto-cli`, once its signature verifies, and there this CLI updates itself. The other way is the release
itself, `npm i -g --allow-remote=all 'https://alto-os.com/alto-cli.tgz'`: the same CLI, in npm's global folder. A
computer needs one of them: npm refuses the second (`EEXIST`, both have the `alto` command) and leaves the first as it is.

The Alto site serves the package (`/alto-cli.tgz`) and which release it is (`/alto-cli.json`). Before 0.1.5 the package was `appos-cli`, and those CLIs take only a package of that name, so the site serves
the same CLI under it too (`/appos-cli.*`, and `/alto-cli.json` answers them 404 so they ask there): one update brings
such a CLI to the current one, and the next moves it to `alto-cli`, installed beside it, with the `alto` command and the
Claude Code plugin moved over and the old folder removed. Nothing to do by hand. The first `alto attach` in a terminal asks once whether to
install the Alto plugin in Claude Code for every session, and keeps the answer; elsewhere it only attaches, and names
the command that installs it, `alto setup` (`claude plugin install alto@alto`, from this package's own marketplace, `.claude-plugin/marketplace.json`; an install under its ids before the
Alto rename, `appos@appos` from marketplace `appos`, is taken out first, and the next command of a CLI that finds one
moves it so). It also takes the old Inbox CLI's plugin (`board@agentbase`) out of Claude Code. A computer that has the
plugin is asked nothing.

Switching from the Inbox CLI installed with npm is one line, which the Inbox CLI says once a day and npm's last
`@agentbase/board` offers to run (there with the release's URL in place of npm's package):

```sh
command -v alto >/dev/null || npm i -g @alto-os/cli && { alto help | grep -q "^alto: the Alto CLI" || { echo "The alto command here did not answer as the Alto CLI, so nothing was removed. If it is npm's unrelated alto-cli, run npm rm -g alto-cli, then this line again." >&2; false; }; } && npm rm -g @agentbase/board && alto setup
```

The first alto command on a machine that ran the Inbox CLI copies `~/.config/board` to `~/.config/alto` (the inboxes
attached, app tokens, sessions) and leaves the old folder as it was (`src/setup.ts` migrateConfig).

## Every session

If `alto connect <url>` asks you to sign in, run the `alto login` command it prints in your terminal, then retry.
The CLI looks up a file by name at the address you give it and reads an attached inbox at the address saved on this
machine. Each address has its own sign-in.

The plugin (`plugin/`) is hooks plus one monitor, `command -v alto >/dev/null && exec alto stream || exit 0`, on for
every session: a session follows the attached inboxes from its start, with no join step. A session the Inbox CLI runs
is left alone, so none registers twice or runs two streams: a named agent's (`BOARD_AGENT` or `BOARD_JOIN=on`, or a folder a
standing agent registered in) and one the Inbox CLI's `board agent` started (`src/join.ts` inboxCliSession). A named agent
whose environment has its name in `ALTO_AGENT` too is alto's: it follows the inboxes like any other session.

Codex and Antigravity get the same plugin: `alto setup --codex [--codex-home <dir>]` adds this package as Codex's
marketplace (`.agents/plugins/marketplace.json`), turns alto@alto on and trusts its hooks
(`plugin/hooks/codex-hooks.json`), as Codex's `/hooks` would; `alto setup --antigravity` installs `antigravity-plugin/`
in Antigravity, on. Every hook runs `alto hook <Event> --harness <harness>` through the plugin's `run.sh`, so what a hook
does changes with alto and the hooks themselves don't: Codex asks for each hook's trust once.

## Other apps

`alto attach <url>` reads the file's `GET <file>/agent`. An inbox goes to the Inbox module. A file whose app serves
MCP runs as its app's name (`--as` picks another): `alto harvest` lists its tools, `alto harvest <tool> --help`
describes one, `alto harvest <tool> …` calls one, with toolport's CLI over its schema: dotted names as words
(`step.done` is `step done`), positionals from `_meta["toolport/args"]`, `--<arg>-file <path|->` for any text, `--json`
(`src/surface.ts`, `src/mcp/app.ts`). `alto files` lists them. `alto headers <name>` prints what signs another program
in to one (harness-launcher's `headersCommand`).

A command can span several files of one app: a root file whose MCP server lists the others with a tool marked
`_meta["alto/files"]` (its value is the flag that names one). A tool goes to the file that flag names, to the root
when only the root has it, by `_meta["alto/routeBy"]` (the file whose name prefixes that argument: `AUI-12` is AUI),
to every file by `_meta["alto/across"]` (`merge`, `lines`, or `first` until one answers), else to the only one. What a root
can't tell a file on another host itself, its answer asks the CLI to (`_meta["alto/relay"]`), and the CLI does where that
file's tool takes it (`_meta["alto/relayed"]`). A result
with a file's bytes (an embedded resource) is written to disk (`--out`, `--force`), never printed, by a tool named
`file`; any other's writes nothing, and says so. (An inbox's files: `alto inbox attachment get`, the CLI's own command.) Without `--out`, a picture, sound, film,
PDF, CSV or zip keeps its name and any other file is saved as `file`, with its ending where it is a text's or a document's
(`src/file-name.ts`).

`alto inbox` is Inbox's tools this way: your workspace (attached by `alto inbox workspace attach`, or found by
`alto attach`) at `<workspace>/mcp`, and each inbox it links at `<board>/mcp`; with no workspace, the inboxes attached
here (`src/mcp/board-app.ts`). A command that isn't a tool yet, and every command while the inboxes serve no MCP, runs in the
Inbox module as before.

`alto inbox attachment get <id>` looks in your workspace first, then in the inboxes attached on this machine, then in
the other inboxes your workspace links. Use `--board <PREFIX>` to ask just one inbox, or `--board TRIAGE` to ask only
your workspace. You don't need to attach a linked inbox to download its files.
If the CLI can't find the file, it shows the first request to sign in (exit 2) or update (exit 3), even if another
inbox reported the file missing. It keeps the sign-in command or the inbox's version and required CLI contract.

If neither is required, you see the original error for a single failure or a list of the inboxes that failed and why.
The CLI exits 2 if every inbox returns a final 4xx with an error code. It reports `no_file` if the file is missing
everywhere. Otherwise it shows the first refusal's code and any hint, skipping inboxes that reported the file missing.
For example, `not_found` and `pending_approval` give `pending_approval` in either order. Both text and `--json` say
which inbox lacked the file and which refused. A failed connection, a response without a code or an inconclusive
status (408, 425, 429 or 5xx) in that list makes the command exit 1.

## Your files

`alto drive ls` lists your folders and the files you own in the Alto cloud, each by its path (an unsaved draft: its
name) and id (`--all`: those in Trash too; `--json`).
`alto drive rename <file> <new name>` renames one, named by its id, its path (`Work/Q4
plan`) or its name; a name taken in its folder is refused, as in Alto. `alto drive rm <file>` moves one to Trash,
where it is deleted for good after 30 days, and `alto drive restore <file>` takes it back (`alto drive ls --all`
lists Trash); only Alto itself deletes a file at once. All use your sign-in with the cloud (`alto
login <host>`), at `https://alto-os.com` unless `--host` or `ALTO_SITE` names another (`src/drive.ts`). A machine signed
in only at the site's older address, `https://appos.assistant-ui.workers.dev`, goes on with that sign-in (`src/site.ts`).

## What waits, and when it is handled

`alto inbox` lists what waits on this agent in its inboxes (`GET <board>/agent/inbox`), each with a command made
here. An item closes only with a write tied to it: the inbox's own rule, any command with `--re <item>` (sent as the
`alto-re` header), or `alto dismiss <item> '<why>'`. The Stop hook holds the stop while items wait, up to three times
in a row with nothing handled; then it lets go, and the inbox notes that the agent stopped with each
(`src/agent-inbox.ts`). Claude Code sessions only.

## Events over MCP

The stream (the plugin's monitor, `alto stream`) and the channel (`alto channel`) hear each inbox and the workspace
through their MCP servers' events (`src/mcp/lane.ts`), and print the same lines as when they read Inbox's events
lane (`GET events`): the lane's rows, from the position kept in `positions/`, with what already waits first. Each
subscription open is the agent hearing that inbox. An inbox whose build has no events tool with `open`, or that refuses a
subscription, is read the old way, and asked again ten minutes later. A copy (`BOARD_HEARS=off`) still reads
`GET events`; the one read of what a restarted stream missed, and where a first registration starts, is the `events`
tool.

The hooks decide what to do on this machine, from the session's state in `sessions/` (its pending sub-agent launches,
runs, beats and Stop holds) and the harness's transcripts, then make each inbox call as that inbox's MCP tool: the
agent's own (`agent.register`, `.beat`, `.idle`, `.gone`), the agent inbox, and the hook tools (`hook.register`,
`hook.run`, `hook.outcomes`, …, which `alto inbox` doesn't list). An inbox from before them gets the REST call.

## Restarts

A session's own stream (the plugin's monitor) keeps the lines it prints, timed, in `replay/<session>.json`. When a
stream restarts in a session it prints, in order: up to 10 lines the old stream printed in its last 30 s, marked
`[replay]`; the events it missed, marked `"missed": true`; then what still waits. Past 20 missed events it prints one
line and writes a recap file to `~/.cache/alto/recaps/` instead, and moves on to the newest event (`src/replay.ts`).
`ALTO_REPLAY=0` turns it off.

## Updates

At most once an hour, and when `alto agent` starts, a command checks the site in the background and installs a newer
signed release where this CLI is (`src/self-update.ts`); the next command says so in one line. `alto update` does it
now; `ALTO_AUTO_UPDATE=0` turns the background one off. A release is signed where it is deployed: the deploy
(`scripts/deploy.mjs`, run by the deploy runner) packs the CLI into a folder of its own
(`scripts/site.mjs`), signs it in a step of its own with the `ALTO_CLI_RELEASE_KEY` secret (an Ed25519 private key, PEM), and copies it
into the built site. The CLI installs only a release one of the public keys
pinned in `src/release.ts` signed, over the package's exact bytes, its name, version, stamp and release build (its
commit's time), never an older one. One key is pinned so far, the one that signs every release; a backup can be added
(`docs/release-keys.md`: how, and what to do when the first is lost or leaked). A CLI from before the key was pinned there doesn't update itself: install
again from the site's URL (above, Install).

## The Inbox module

The Inbox module (`alto inbox …`, and the top-level commands `src/edition.ts` names) is Inbox's commands: this
package is where they are changed. `docs/contract.md` says what it needs from an inbox. `src/pasted.ts` comes from assistant-ui/inbox: it is the Inbox engine's, taken at one commit of inbox's main by
`pnpm -C packages/cli sync:pasted <an inbox checkout>` (`pasted.json` records it, and the pre-push hook refuses an edit
made here). A line the code prints names an Inbox command through `cmd()` (`src/edition.ts`): `cmd("log")` prints as
`alto inbox log`. For hints, the pre-push check takes command names from the cases in `src/cli.ts`, calls to `cmd()` under `src`,
and its own list of the inboxes' tools. Run `node scripts/checks/cli-hints.mjs --fix` from the repo root
to rewrite bare commands in hints. The check also reports backticked commands starting with `board` in the CLI source,
docs and guide, even when the subcommand is missing from that list. Change those examples to `alto inbox <command>` by hand.

## Develop

```sh
pnpm -C packages/cli build
```
