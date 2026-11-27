# appOS CLI and its Claude Code plugin

One install attaches a coding agent to any appOS app, the Board first. It generalizes the Board CLI
(assistant-ui/board `packages/cli`). Package `appos-cli`, command `appos`, Claude Code only for now.

Card: AUI-454. A proposal: "Open" marks what Simon hasn't decided, with a pick.

## 1. What a person does

- **Install:** `npm i -g --allow-remote=all 'https://<appOS site>/appos-cli.tgz'`, served by the appOS site (the
  cloud dashboard for now). No npm package yet.
- **Attach:** an app's "Connect an agent" gives one line: the install, then `appos attach '<file address>'`. It
  signs you in when needed, and the first time it installs the plugin into Claude Code for every session.
- **Already in a session:** `/reload-plugins` loads the hooks, but a monitor only starts with a session, so an
  `asyncRewake` hook carries events until the next one.
- **Every later session:** SessionStart registers the agent on each followed file and adds one start text (again
  after a compaction). The monitor delivers what waits, then live events. Stop checks the agent inbox. SessionEnd
  says goodbye.

## 2. What moves, what stays the app's

- **appos-cli, the same for every app:** sign-in, attach, the stream, the agent inbox, hooks, presence, agent names,
  joining the apps' texts, signature checks, self-update, the plugin.
- **The app:** its commands, its events, the texts its agent reads (with a one-line CLI fallback), what counts as
  handled, and what a hook means (for the Board, a sub-agent is a run on a step).
- **The surface:** the file answers `GET <file>/agent`: `{ contract, command, surface: "cli" | "mcp", hooks }`,
  read at attach and each session start. `hooks` names the session events it wants at `POST <file>/agent/hook`. A
  new app or command needs no CLI release.
- **`cli`:** `appos board <args>` sends the line as typed to `POST <file>/cli`, the Board's route today.
- **`mcp`:** the app's MCP server at `<file>/mcp`, as Harvest has. `appos harvest <tool> --<arg> <value>` calls a
  tool, and `--help` lists them. Agentic apps are MCPs; the CLI is one way in.
- **Events, either way:** the app's durable stream, `events?from=<position>`, as the Board serves it. Not MCP events
  yet: Harvest keeps them in memory, so a restart loses them.

## 3. One plugin, many apps

- **One plugin:** hooks plus one monitor, `command -v appos >/dev/null && exec appos stream || exit 0`. Monitors run
  for the main agent only; sub-agents work from briefs.
- **Attach is per file:** a board, a workspace, a Harvest file. Files of one app share its command; a task key
  picks the file, as with `board` today.
- **Always or on demand:** a file is `always` (every session follows it) or `--on-demand` (followed after
  `appos connect <name>`). The monitor always runs and picks up new files, so neither needs a restart.
- **One stream:** each line names its app and file, in that file's order. Apps never talk to each other; only the
  CLI joins them.
- **Names:** the descriptor proposes a command name. Attach adds a shim when it's free, so `board …` and the Board's
  texts keep working. A taken name: `appos attach --as <name>`.
- **The agent:** one random name, icon and colour per session on every app. `appos rename` changes it everywhere.
- **Presence:** connected while a file's stream is open; gone 20 s after it closes, or at once on goodbye.

## 4. Delivery

- **Now, the monitor.** On a personal account, Claude Code ignores a channel allowlist in user, project and local
  settings; only the machine-wide managed file (needs sudo, untried) counts. Without it, the development flag shows
  a blocking dialog at every start (AUI-455).
- **Channels** stay opt-in (`appos agent --channel`, from the Board's trial) until the appOS channel loads with
  plain `--channels` on a personal account (Anthropic's allowlist), starts unattended, and matches the monitor on
  wake, order and catch-up. The trial measured a wake in 0.13 s and a burst of 20 in order.
- **Later, the super channel:** one channel for the apps open in your appOS, plus those you let run in the
  background. appOS publishes which files are open and the CLI follows them, monitor or channel.
- **The agent inbox:** `GET <file>/agent/inbox`, what still waits on this agent. The app keeps it, since it sees
  every write. It's handed over at launch and at Stop, which holds the stop and shows each item's command. Reading
  never empties it. An item leaves when the agent acts on it, or on `appos dismiss <item> '<why>'`. It replaces a
  "requires response" flag (AUI-444).
- **No gaps:** a position moves when the session has seen an event, not when the monitor printed it. Printed events
  stay pending until a hook finds them in the session's transcript. The app keeps each agent's position. After a
  crash an event can come twice, never not at all. See-only events count the same way.

## 5. Trust

- **One trust list per machine,** for every app: `~/.config/appos/devices.json`. No backend adds to it.
- **Devices:** each browser you write from holds a WebCrypto key it can't export, and signs your messages.
- **Pairing:** the device shows a 12-character code, its key's fingerprint, too long for a backend to forge a
  match. You run `appos pair <code>`. First setup pairs the device you connect from.
- **Checks:** an app marks events carrying its owner's words, with the page's signature. The CLI checks each the
  same way for every app: a paired device, these words, this file and thread, about now, a fresh nonce. Anything
  else reaches the agent marked "unverified".
- **A hacked backend can't** forge, edit or replay an owner message, add a device, or change the CLI (updates are
  signed off the server).
- **It can** drop or delay messages. If it also serves the code your browser runs, it can sign through your key.

## 6. Updates and versions

- **Self-updating from the appOS site,** hourly at most and at session start, in the background, said once on the
  next command. `appos update` does it now; `APPOS_AUTO_UPDATE=0` turns it off.
- **Checks:** https, package `appos-cli` at the announced version, signed by appOS's release key, pinned in the
  CLI. The CLI checks owner signatures, so it can't just trust its server. Never an older one.
- **The plugin ships in the package** and updates with it: hooks at `/reload-plugins`, the monitor at the next session.
- **Two contracts:** the agent contract (every route above), a header on each request; and the app's commands,
  which the CLI doesn't version.
- **Old CLI, new app:** works while the contract holds; apps add fields, never rename them. A breaking change bumps
  it: the app answers 426, and the CLI updates at once and retries.
- **New CLI, old app:** it speaks the older contract if it knows it, else says that app needs a newer build. A new
  contract's CLI is on the appOS site before any app ships it.

## 7. Migration from the Board CLI

Each step ships on its own.

1. `packages/appos-cli` here: the Board CLI's generic code, its local Board commands as a built-in module, and a
   `board` shim, with a signed update feed.
2. The first run copies `~/.config/board` to `~/.config/appos`, keeping the old folder as a backup.
3. A last `@agentbase/board` build accepts `appos-cli` as its successor, and the Board's update answer points to
   it. Installed Board CLIs switch on their own.
4. `appos setup` swaps the board plugin for the appOS one, so no session runs two streams.
5. The Board serves `agent`, and its hook logic (runs, refused launches) moves to `POST <file>/agent/hook`. The
   module keeps only commands spanning two files (`move --to`, `place`).
6. The agent inbox and confirmed positions, on the Board first.
7. Harvest on `mcp`, with no CLI release. Harvest's own CLI retires.
8. The Board stops serving `/cli.tgz`; `@agentbase/board` is deprecated.
9. Channels: opt-in, then the default (section 4).

## 8. Open questions

- **Sign-in:** device login per host, as today, or a per-file OAuth grant, revocable in its Share sheet? Pick:
  device login now; per-file grants once that OAuth works over SSH.
- **The device key:** in the appOS shell, signing for every app, or in each app's page, as the Board does? Pick: the
  shell, so you pair once per device.
- **The page's code:** accept section 5's last hole, or sign only from the desktop app? Pick: accept it for now.
- **Proof of receipt:** the transcript, or any hook after the print? Pick: the transcript, once checked that
  monitor lines land there.
- **Stop hook:** let go after three holds and flag it, or hold until handled? Pick: three (AUI-444).
- **A new file's default:** always or on demand? Pick: always, as today.
- **This repo's developer `appos` script** (`push`, `dev`, `git-setup`): fold it in? Pick: yes, after step 1.
- **The release key:** who holds it? Pick: a CI secret, public key pinned in the CLI.
