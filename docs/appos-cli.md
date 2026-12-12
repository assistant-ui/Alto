# appOS CLI and its Claude Code plugin

One install attaches a coding agent to any appOS app, the Board first. It generalizes the Board CLI
(assistant-ui/board `packages/cli`). Package `appos-cli`, command `appos`, Claude Code only for now.

Card: AUI-454 (Simon reviewed the design on 2026-11-28). This part is for ephemeral agents, the ones a person starts
in a session. Named always-on agents are a later part (section 4). Section 11 lists what else comes later.

## 1. What a person does

- **Install:** `npm i -g --allow-remote=all 'https://<appOS site>/appos-cli.tgz'`, served by the appOS site (the
  cloud dashboard for now). No npm package yet.
- **Attach:** an app's "Connect an agent" gives one line: the install, then `appos attach '<file address>'`. It
  signs you in when needed, and the first time it installs the plugin into Claude Code for every session.
- **Already in a session:** `/reload-plugins` loads the hooks, but a monitor only starts with a session, so an
  `asyncRewake` hook carries events until the next one.
- **Every later session:** SessionStart registers the agent on each followed file and adds one start text (again
  after a compaction). The monitor prints a replay if the stream is starting again (section 7), then what waits on
  the agent, then live events. Stop checks the agent inbox. SessionEnd says goodbye.

- **Host actions:** on a personal host, `appos host login <host>` signs the machine's agent in for host actions only
  (`apps:list`, `files:create`; appOS docs/host-contract.md, "Host logins"), which the person approves in person on the
  host's page and ends in appOS Settings, Accounts. Then `appos host apps <host>` and `appos host new <host> <app>`
  (an app the host keeps, or its signed bundle, which goes first) make a file there (src/host.ts).
- **Your files in the cloud:** `appos drive ls` lists your folders and the files you own (each by its path and
  id), and `appos drive rename <file> <new name>` renames one (by its id, path or name), on the CLI's own sign-in
  (`appos login <host>`) at `/api/cloud/cli/drive` (docs/backend.md, "Files and folders"; src/drive.ts). The cloud
  is `https://appos.assistant-ui.workers.dev` unless `--host` or `APPOS_CLOUD_URL` names another.

## 2. What moves, what stays the app's

- **appos-cli, the same for every app:** sign-in, attach, the stream, the agent inbox, the replay and the recap,
  hooks, presence, agent names, joining the apps' texts, signature checks, self-update, the plugin.
- **The app:** its commands, its events, the texts its agent reads (with a one-line CLI fallback), which events wait
  on an agent and which writes handle them, and what a hook means (for the Board, a sub-agent is a run on a step).
- **The surface:** `GET <file>/agent` says how to reach a file. The CLI reads it at attach and at each session
  start, so a new app or command needs no CLI release.
- **`mcp`:** for a build that declares `appos.mcp`, the platform answers `{ "surface": "mcp", "mcp": "<file>/mcp" }`
  (docs/backend.md, "MCP"), as for Harvest. `appos harvest <tool> --<arg> <value>` calls a tool, and `--help` lists
  them. Your workspace (`<origin>/<handle>`, docs/oauth.md, "Workspace") answers the same way and attaches like a
  file, its tools named `<file>.<tool>`. Agentic apps are MCPs; the CLI is one way in.
- **`cli`:** the Board answers `/agent` itself, with
  `{ "surface": "cli", "cli": "<file>/cli", "command": "board", "hooks": [...] }`. `appos board <args>` sends the
  line as typed to `POST <file>/cli`, the Board's route today. `hooks` names the session events it wants at
  `POST <file>/agent/hook`.
- **Events, either way:** the app's durable stream, `events?from=<position>`, as the Board serves it. An app without
  one is commands only. Harvest keeps its events in memory, so a restart loses them; it gets a stream later.

## 3. One plugin, many apps

- **One plugin:** hooks plus one monitor, `command -v appos >/dev/null && exec appos stream || exit 0`. Monitors run
  for the main agent only; sub-agents work from briefs.
- **Attach is per file:** a board, a workspace, a Harvest file. Files of one app share its command; a task key
  picks the file, as with `board` today.
- **Always or on demand:** a file is `always` (every session follows it), the default, or `--on-demand` (followed
  after `appos connect <name>`). The monitor always runs and picks up new files, so neither needs a restart.
- **One stream:** each line names its app and file, in that file's order. Apps never talk to each other; only the
  CLI joins them.
- **Names:** a file's command is its app's name, or the one its `/agent` gives. Attach adds a shim when the name is
  free, so `board …` and the Board's texts keep working. A taken name: `appos attach --as <name>`. The CLI's own
  commands, the developer ones among them (section 10, step 10), are always taken.
- **Presence:** connected while a file's stream is open; gone 20 s after it closes, or at once on goodbye.

## 4. Agents

Two kinds of agent attach. This part builds the first.

- **Ephemeral agents, now:** a session a person starts, on a machine they signed in on. It acts as that person
  (section 8), with one random name, icon and colour per session on every app; `appos rename` changes it everywhere.
  Its position, its replay and what waits on it last as long as its session, a resumed one included.
- **A new session starts at now,** with what waits and no backlog. (The Board CLI shares one position among a
  person's unnamed sessions; that ends.)
- **When one ends** (goodbye, or gone 20 s), what waited on it waits on the file, saying whom it waited on. Every
  session of that person that follows the file is handed it, and the first to handle it closes it.
- **Named always-on agents, later and a separate part:** an agent with a name of its own that reconnects as itself,
  with its position and inbox kept across restarts; a daemon that hosts such agents on the person's own machines, as
  nomOS hosts its Claude Code coordinator today; perhaps a service account, so its identity is its own and not its
  person's. That coordinator stays on nomOS, and nothing migrates in this part.

## 5. Delivery

- **Now, the monitor.** On a personal account, Claude Code ignores a channel allowlist in user, project and local
  settings; only the machine-wide managed file (needs sudo, untried) counts. Without it, the development flag shows
  a blocking dialog at every start (AUI-455).
- **Channels** stay opt-in (`appos agent --channel`, from the Board's trial) until the appOS channel loads with
  plain `--channels` on a personal account (Anthropic's allowlist), starts unattended, and matches the monitor on
  wake, order and catch-up. The trial measured a wake in 0.13 s and a burst of 20 in order.
- **Positions:** the CLI keeps, per session and file, the position of the last event its stream printed. A dropped
  connection resumes from it, so it loses nothing and repeats nothing. A position says what was delivered, never
  what was handled.

## 6. Handled

An event is handled only when the agent acted on it. Printing it, its reaching the session's transcript, a tool call
or a hook after it prove nothing: a session can die at any moment, and an agent can read a line and do nothing.

- **What waits:** the app marks the events that need an agent. For the Board: its owner's words with no reply, an
  outcome nobody handled, a task that is the agent's turn. Each is an item in the agent inbox,
  `GET <file>/agent/inbox`. The app keeps it, since it sees every write. Other events are see-only: printed once,
  never waited on.
- **Acting on an item** is a write the app ties to it: an answer, a task filed from it, a step it closes. The app
  ties a write by its own rule (a reply in the item's thread, `board place` of an Inbox entry), or the agent names
  the item: `--re <item>` on any command, sent as the `appos-re` header on either surface. The item closes in the
  same write, with who acted, which write and when, so it is never closed without the act nor acted on and left open.
- **Dismissing one:** `appos dismiss <item> '<why>'`, for an item that needs nothing. The reason stays on the item,
  and its owner sees it.
- **Nothing else closes an item:** not reading the inbox, not the session ending, not a restart. It is handed over
  at every stream start and at Stop, and `appos inbox` lists it any time.
- **Stop:** the Stop hook holds the stop while items wait on this agent, showing each one's command. After three
  holds in a row with nothing handled it lets go, and each item still open says the agent stopped with it, so its
  owner sees that. This replaces a "requires response" flag (AUI-444).

## 7. Restarts and catch-up

- **A restart** is a session's stream starting again after it stopped: a resumed session, the CLI or Claude Code
  crashing, the machine sleeping. The CLI knows a stream ran in this session before, as the Board CLI does.
- **The replay:** the last lines before a stop may never have reached the agent's work, so the new stream prints
  them first: the lines the old stream printed in its last 30 s, at most 10, each under 500 characters. The CLI keeps
  them, timed, in the session's folder, and notes every 10 s that it's alive, so it knows when the old stream
  stopped. Each line is marked `[replay]`, under one that opens the block:

  `Replay: the last 3 events before your stream stopped at 14:02. They were delivered already; act on one only if you haven't.`

  A replayed line whose item still waits says so, and isn't handed over again below it.
- **The missed events:** then the events that came while the stream was down (after its position), up to 20, each
  marked as missed. Then what waits, then live events.
- **Back pressure:** past 20 missed events the stream doesn't print them. It writes a recap file,
  `~/.cache/appos/recaps/<session>-<time>.md`: how long the stream was down, what still waits, then each missed
  event as its stream line, by app and file, oldest first, up to 2,000 (past that, a count per file). It prints one
  line in their place:

  `Your stream was down 3 h 10 min and 412 events came in. What you missed: <path>. Read it, then run "appos inbox" to check you're caught up.`

  The position moves to the newest event once the file is written. Recaps are deleted after 7 days.
- **What waits, waits either way:** a replay or a recap never closes an item. Past 20 waiting items, a start prints
  the first 20 and a count, as the Board does.
- **Every restart replays,** after a goodbye too: a clean exit doesn't prove the last events were handled.

## 8. Trust

- **Sign-in:** device login per host, and per app on a personal host, where a login is an agent's for one app
  (docs/host-contract.md, "People"). Per-file OAuth grants (docs/oauth.md) come later, once they work
  over SSH.
- **One trust list per machine,** for every app: `~/.config/appos/devices.json`. No backend adds to it.
- **Devices:** the appOS shell you write from holds a WebCrypto key it can't export and signs your messages for
  every app, so you pair a device once. The Board's page keeps its own key until the shell's ships.
- **Pairing:** the device shows a 12-character code, its key's fingerprint, too long for a backend to forge a
  match. You run `appos pair <code>`. First setup pairs the device you connect from.
- **Checks:** an app marks events carrying its owner's words, with the page's signature. The CLI checks each the
  same way for every app: a paired device, these words, this file and thread, about now, a fresh nonce. Anything
  else reaches the agent marked "unverified".
- **A hacked backend can't** forge, edit or replay an owner message, add a device, or change the CLI (updates are
  signed off the server).
- **It can** drop or delay messages. If it also serves the code your browser runs, it can sign through your key.
  This part accepts that.

## 9. Updates and versions

- **Self-updating from the appOS site,** hourly at most and at session start, in the background, said once on the
  next command. `appos update` does it now; `APPOS_AUTO_UPDATE=0` turns it off.
- **Checks:** https, package `appos-cli` at the announced version, signed by appOS's release key. The key is a
  secret of the release workflow; its public half is pinned in the CLI. The CLI checks owner signatures, so it can't
  just trust its server. Never an older one.
- **The plugin ships in the package** and updates with it: hooks at `/reload-plugins`, the monitor at the next session.
- **Two contracts:** the agent contract (every route above), a header on each request; and the app's commands,
  which the CLI doesn't version.
- **Old CLI, new app:** works while the contract holds; apps add fields, never rename them. A breaking change bumps
  it: the app answers 426, and the CLI updates at once and retries.
- **New CLI, old app:** it speaks the older contract if it knows it, else says that app needs a newer build. A new
  contract's CLI is on the appOS site before any app ships it.

## 10. Migration from the Board CLI

Each step ships on its own.

1. `packages/appos-cli` here: the Board CLI's generic code, its local Board commands as a built-in module, and a
   `board` shim, with a signed update feed.
2. The first run copies `~/.config/board` to `~/.config/appos`, keeping the old folder as a backup.
3. The Board's "Connect an agent" installs the appOS CLI. The last `@agentbase/board` on npm is only a notice that
   the CLI moved, with the line that switches, and in a terminal it offers to run that line. A Board CLI installed
   from npm before says the same once a day, except one that runs a named agent (`BOARD_AGENT`, a standing agent's
   folder): it stays until named agents land.
4. `appos setup` swaps the board plugin for the appOS one once `board` is appos's command, so no session runs two
   streams.
5. The Board serves `/agent`, and its hook logic (runs, refused launches) moves to `POST <file>/agent/hook`. The
   module keeps only commands spanning two files (`move --to`, `place`).
6. The agent inbox, `--re`, `appos dismiss` and the Stop hold, on the Board first.
7. The replay, the missed events and the recap.
8. Harvest on `mcp`, with no CLI release. Its webhook URL is gone (AUI-540): Harvest's own CLI (`harvest`, apps/harvest/cli)
   signs in with this CLI's sign-in and calls its tools, and retires once `appos harvest` is installed where it runs.
9. `@agentbase/board` is deprecated. The Board keeps serving `/cli.tgz` for named agents only.
10. Done (AUI-718): this repo's developer commands (`scripts/appos.mjs`: `push`, `dev`, `publish`, `git-setup` and the
    rest) run through appos-cli, so one `appos` does both (src/dev-tool.ts): inside an appOS checkout it runs that
    checkout's script, elsewhere the copy the package ships (`dev-tool/appos.mjs`, the same script built into one file
    with no dependencies, scripts/cli-bundle.ts). That file stays at `/__appos/cli.mjs` for machines without the install. A machine that linked
    `appos` to a checkout's script points it at the installed appos-cli instead.

## 11. An app's own CLI

An app with a command-line tool carries it (AUI-731): people get it from the app, with one line and nothing installed
but Node. Tracelake's `tracelake` is the first; any app with a did:web DID does the same.

- **The manifest** names it: `appos.cli: ["<command>"]`. The app's `cli/vite.config.ts` builds each into one file that
  runs on Node, `cli/dist/<command>.mjs` (Node's own modules stay imports; everything else is in it).
- **Publishing** (`pnpm app publish <app>`, scripts/app-publish.mjs) builds it into the app's signed build at
  `/<command>.mjs`, and the dashboard serves the newest build's beside the app's DID document,
  `https://<did:web host>/<path>/<command>.mjs` (`https://appos.assistant-ui.workers.dev/apps/tracelake/tracelake.mjs`;
  dashboard/store-uploads.ts), so the CLI on the web is always the newest build's. No npm package.
- **The page** shows the line: `appos.cliLine(command, args)` (appos-client; packages/appos-client/src/cli-line.ts
  builds it) answers `mkdir -p ~/.local/bin && curl -fsSL <url> -o ~/.local/bin/<command> && chmod +x … && ~/.local/bin/<command> <args>`,
  each argument quoted for the shell, and appos-ui's `CommandLine` shows it with Copy. Running the line again updates
  the CLI. A file's address, for the CLI to name it by, is `info().address` on its LiveWorker.
- **Signing in** to one file: `packages/appos-cli/src/file-grant.ts` (`fileHost`, `signInToFile`, `fileFetch`), the
  device grant for a resource under the file's address (docs/oauth.md, "Device sign-in"). It prints a link and a code
  and waits, so an agent can sign in for its owner; the owner approves from any device.

## 12. Later

- **Named always-on agents** (section 4). The Board stops serving `/cli.tgz` once they work.
- **A coordinated shutdown:** an agent that says it's caught up before it stops skips the replay at its next start.
- **Per-file OAuth sign-in** for the CLI, once it works over SSH.
- **Signing only from the desktop app,** which closes the hole in section 8's last line.
- **Channels as the default** (section 5), then one channel for the apps open in your appOS plus those you let run
  in the background. appOS publishes which files are open and the CLI follows them.
- **Events for MCP apps,** once Harvest's are durable.
