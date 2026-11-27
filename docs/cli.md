# Remote CLIs

An app can ship a CLI, and anyone installs it from a file's address, already pointed at that file (Simon,
2026-11-27: "CLIs can be something that an appOS app has, and it's just very easy to install it directly from the
URL of the app"; "each app can ship its own cli as an npm package … under its file"). The Board is the first.

```sh
npm i -g https://appos.assistant-ui.workers.dev/simon/Life.board/cli.tgz
```

Card: AUI-437. Code: `dashboard/cli.ts` (serving), `src/lib/npm-tarball.ts` (reading and rewriting the package),
`parseCli` in `src/lib/swbn/manifest.ts`, the publish check in `scripts/appos.mjs`. Tests: `tests/unit/cli-serve.test.ts`,
`tests/unit/npm-tarball.test.ts`.

## Phase 1 (built)

- **Manifest:** `"appos": { "cli": "cli.tgz" }` names an npm package tarball inside the app's build: a gzipped tar
  with one top folder holding a `package.json` with `name`, `version` and `bin`. At most 4 MB. It is signed with the
  rest of the bundle, so only the publisher ships it. `appos publish` refuses a build whose `appos.cli` is missing or
  isn't such a package.
- **Two files at every address:** `<file address>/cli.tgz` (the package) and `<file address>/cli.json`
  (`{ name, version, bin, address, tarball }`, from the package's own `package.json`; `bin` lists its commands).
  GET or HEAD.
- **Public, like an npm package:** no sign-in, any client, browsers too (a download works). Declaring a CLI publishes
  its code, also for an app only the App Store lists.
- **The URL alone decides:** like the 401 and the resource metadata (docs/oauth.md), serving never looks a file up,
  so it says nothing about whether a file is there. The address's extension picks the app: the App Store app whose
  catalog entry has that `extension`, which its newest build's `appos.extension` must match. An address that names
  nothing still gets the CLI; it just can't sign in there.
- **The newest build serves it:** the CLI comes from the app's newest App Store build (its catalog `bundle`), read
  out of the signed bundle. A new store build is the release (`Cache-Control: no-cache`).
- **The address is baked in:** the served tarball has `appos-file.json` (`{ address, app }`) written into its package
  folder, so the installed CLI knows its file without `attach` or flags. Any `appos-file.json` the publisher packed is
  replaced. `address` is the URL as asked, without `/cli.tgz`.
- **Names at an address:** `cli.tgz` and `cli.json` right under an address whose extension belongs to such an app are
  appOS's, never the app's. An app without a CLI in its newest build answers 404 `no-cli` there. Any other extension,
  or none, reaches the address as before.
- **Sign-in is per file:** on first use the CLI signs in to its address with appOS's OAuth (docs/oauth.md):
  `resource` the address, `appos_via: "cli"`, PKCE with a loopback redirect, the person's consent on appOS's page. The
  Share sheet lists it as "<client> · CLI"; revoking it signs the CLI out. Its calls go to the address
  (`<address>/<path>` reaches the app's `fetch()` at `/<path>` with `x-appos-via: cli`). The device-login CLI path
  (docs/backend.md, "CLI sign-in") stays for CLIs given a CLI URL.
- **Self-update, like agentdoc's:** the CLI reads `<address>/cli.json` at most hourly, and when its `version`
  differs from its own (newer or older: the store is the truth), reinstalls `<address>/cli.tgz` with the package
  manager that installed it (npm, pnpm or bun, from its install path), in the background.
- **The Board:** its build packs `packages/cli` as `cli.tgz` (version `<cli version>-<stamp>`, so it changes only when
  the CLI's code does) and its manifest declares it. Installed this way, the board CLI attaches its file's board on
  first use: at a terminal it signs in there and then, elsewhere (a hook, an agent's shell) `board login` does it.
  `board update` reinstalls it now. `board attach <address>` keeps its device login for now (AUI-432), which also
  brings the person's workspace; a file token can't list it yet. Code: assistant-ui/board `packages/cli/src/served.ts`,
  `src/file-auth.ts`, `scripts/pack.mjs`.

## Phase 2 (spec; built after the Board's MCP server, AUI-405)

- **The protocol is plain HTTP, not MCP** (Simon: "the remote CLI protocol should … just be HTTP and not MCP"): each
  command is one request to the file's address with the file token, JSON in and JSON out.
- **Events are one long-running request:** `GET <address>/events` streams one JSON line per event.
- **No reconnect, no resume:** no cursors in the CLI or the protocol. When the request drops, the command exits and
  the caller runs it again; a rerun starts a fresh stream. Catching up on missed events is the app server's own
  concern (it may track that per caller); the CLI stays dumb.
- **toolport on the CLI side:** the CLI is a toolport CLI (toolport 0.2.0: `serveCli`, `root: true`, `context`,
  `ctx.meta`, `toolResult()`) over the app's tools, and `<cli> mcp` serves the same tools as a local stdio MCP server
  for Claude Code and Codex.
- **Open (Simon to decide): where the commands come from.** (a) toolport reads the app's tools from the address at
  run time: always current, but `--help` needs the network. (b) The commands ship in the package, built from the app's
  tool schema: help works offline. Neither is built yet.
- **The Board:** its CLI becomes that toolport CLI over the Board's tools, with the same address, sign-in and
  self-update as phase 1.
