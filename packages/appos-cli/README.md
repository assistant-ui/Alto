# appos (CLI)

The appOS CLI: one install attaches a coding agent to appOS apps, the Board first, with its Claude Code plugin. Package `appos-cli`, command `appos`. It runs Claude Code, Codex and Antigravity's CLI
(`appos agent [--claude | --codex | --antigravity]`, `appos board codex`, `appos board antigravity`); the plugin, and
so permission prompts on the Board and the agent inbox's Stop hold, are Claude Code's alone.

Its Board module is the Board CLI (assistant-ui/board `packages/cli`): its commands are `appos board <command>`, and
the `board` shim runs the same. That code is the Board's, copied here (below, "The Board module"). The commands every app shares (sign-in, attach, the
stream, the hooks, pairing, presence, names, updates) are `appos <command>`, and each runs in the Board module, since
the Board is the one app with events and hooks here (`src/edition.ts` says which CLI the code runs in).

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
attached, app tokens, sessions) and leaves the old folder as it was (`src/setup.ts` migrateConfig).

## Every session

The plugin (`plugin/`) is hooks plus one monitor, `command -v appos >/dev/null && exec appos stream || exit 0`, on for
every session: a session follows the attached boards from its start, with no join step. A session the Board CLI runs
is left alone, so none registers twice or runs two streams: a named agent's (`BOARD_AGENT`, or a folder a standing
agent registered in) and one the Board CLI's `board agent` started (`src/join.ts` boardCliSession). Named agents stay
on the Board CLI until they come to appos (the spec's section 4).

## Other apps

`appos attach <url>` reads the file's `GET <file>/agent`. A board goes to the Board module. A file whose app serves
MCP runs as its app's name (`--as` picks another): `appos harvest --help` lists its tools, `appos harvest <tool>
--<arg> <value>` calls one (`src/surface.ts`, `src/mcp-app.ts`). `appos files` lists them.

## Your files

`appos drive ls` lists your folders and the files you own in the appOS cloud, each by its path and id (`--all`: those
in Trash too; `--json`). `appos drive rename <file> <new name>` renames one, named by its id, its path (`Work/Q4
plan`) or its name; a name taken in its folder is refused, as in appOS. `appos drive rm <file>` moves one to Trash,
where it is deleted for good after 30 days, and `appos drive restore <file>` takes it back (`appos drive ls --all`
lists Trash); only appOS itself deletes a file at once. All use your sign-in with the cloud (`appos
login <host>`), at `https://appos.assistant-ui.workers.dev` unless `--host` or `APPOS_SITE` names another
(`src/drive.ts`).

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
now; `APPOS_AUTO_UPDATE=0` turns the background one off. A release is signed where it is deployed: the deploy
(`scripts/deploy.mjs`, run by the deploy runner) packs the CLI into a folder of its own
(`scripts/site.mjs`), signs it in a step of its own with the `APPOS_CLI_RELEASE_KEY` secret (an Ed25519 private key, PEM), and copies it
into the built site. The CLI installs only a release one of the public keys
pinned in `src/release.ts` signed, over the package's exact bytes, its name, version, stamp and release build (its
commit's time), never an older one. A CLI from before the key was pinned there doesn't update itself: install
again with the line above.

## The Board module

The Board module is a copy of the Board CLI's code: its `src` (but the tests, and the files this CLI has its own of:
`edition.ts`, which says this is the appOS CLI; `auth.ts`, the sign-in, which the Board copies from here with its `pnpm sync:appos`; `self-update.ts` and `release.ts`,
how this CLI updates), its `docs` (`docs/contract.md`, what it needs from a board, is the one contract) and its README
(`docs/board-cli.md`, which says what the module does: where it says `board`, read `appos board`). That manual is the
Board CLI's, so in the appOS edition read it with these changes: the config folder is `~/.config/appos`
(`APPOS_CONFIG_DIR`), updates come from the appOS site (above, Install; not npm), a session follows the attached boards
from its start (no dormant sessions, no `board:connect` skill), and its install lines are this README's. Each file names the
Board commit it was copied at, and `board.json` has the commit and each file's SHA-256. Where the two CLIs differ (the
config folder, updates, every session following the boards, the agent inbox's Stop hold, the replay), the code asks
`src/edition.ts`.

Change that code in the Board (its tests run there, against the Board's engine, the appOS CLI's ways too:
`src/appos-edition.test.ts`), then copy it here at the Board's main:

```sh
pnpm -C packages/appos-cli sync:board     # BOARD_REPO: a Board checkout, default ~/code/board; or name a Board commit
```

The Board's CI fails on its main while this copy isn't its `packages/cli` (`scripts/sync-board.mjs --check`), and appOS's
pre-push hook refuses a push to main while a copied file was edited here (`--verify`, against `board.json`).

## Develop

```sh
pnpm -C packages/appos-cli build
```
