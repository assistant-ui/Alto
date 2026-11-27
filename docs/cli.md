# Remote CLIs

An app can have a CLI that people install from one of its files' addresses, already pointed at that file (Simon,
2026-11-27: "CLIs can be something that an appOS app has, and it's just very easy to install it directly from the
URL of the app"; "why not have the apps just do this via their own fetch handler"). The CLI is thin: it sends its
arguments to the file and prints what comes back. The app does the rest in its own fetch handler. appOS adds one
thing: signed URLs, so the first install needs no sign-in. The Board is the first app with a CLI.

```sh
npm i -g 'https://appos.assistant-ui.workers.dev/simon/Life.board/cli.tgz?appos-sig=…'   # from the app's page
board tasks
```

Card: AUI-437. Code: `packages/appos-cli` (the client and the app's helpers), `cloud/signed-url.ts` and AppEntry
`#signed` (signed URLs). Tests: `tests/unit/appos-cli.test.ts`, `tests/unit/signed-url.test.ts`,
`tests/cloud/signed-url.spec.ts`.

## The protocol

- **Plain HTTP, not MCP** (Simon: "the remote CLI protocol should … just be HTTP and not MCP"). Three routes under the
  file's address, all answered by the app's own LiveWorker `fetch()`:
  `GET <address>/cli.tgz` (the client as an npm package), `GET <address>/cli.json`
  (`{ name, version, bin, address, tarball }`) and `POST <address>/cli`.
- **One command is one request:** `POST <address>/cli { argv, cwd }`, with the client's file token. The answer is
  `application/x-ndjson`, one JSON object per line, as the command runs: `{"out": line}`, `{"err": line}`, and last
  `{"exit": n}`. The client prints each line as it comes and exits with `n`.
- **Nothing about the commands is in the package:** no command list, fetched or built in, and no help of its own.
  The app parses the arguments, answers `--help`, and runs the command. Its next build changes the CLI everywhere at
  once.
- **A stream is a command whose answer doesn't end** (`board stream`). No reconnect and no resume in the client or the
  protocol, and no cursors. An answer that ends without `{"exit"}` was cut, and the client exits 75: the caller runs
  it again, and a rerun starts fresh. Picking up missed events is up to the app's server, for example per caller.
- **Sign-in is per file:** a 401 has the client sign in with appOS's OAuth for that one file (docs/oauth.md):
  `resource` the address, `appos_via: "cli"`, PKCE with a loopback redirect, and the person's consent on appOS's page
  (printed, and opened where a browser can open). The Share sheet lists it as "<command> CLI on <machine> · CLI";
  revoking it there signs it out. Tokens live in `~/.config/appos/cli` (0600), and renewals run under a lock, since
  appOS ends a grant when a spent refresh token comes back.
- **Self-update:** at most hourly, in a process of its own, with its sign-in, the client reads `<address>/cli.json`.
  When the version there differs from its own (newer or older), it downloads `<address>/cli.tgz` and installs that
  file with the package manager that installed it (npm, pnpm or bun). It never signs in for an update.
- **Later, not built:** stdin, and environment variables the manifest names (a session's identity), sent with
  `argv`.

## The app's side

- **`appos-cli`** (`packages/appos-cli`, a library apps import, not a platform feature): `cliFetch(request, path,
  { name, address, client, run })` answers the three routes and leaves the app's other paths alone. `client` is
  `client.mjs`'s source, bundled by the app (Vite: `import client from "appos-cli/client.mjs?raw"`). `address` is
  `await env.appos.address()`. `run(argv, io, { cwd })` prints with `io.out`/`io.err`, returns the exit code, and
  `io.signal` aborts when the caller goes away.
- **The package:** `package.json` (`@assistant-ui/appos-cli-<name>`, the client's version, `bin: { <name>: cli.mjs }`),
  the client as `cli.mjs`, and `appos-file.json` (`{ address, name }`). The scope is one nobody else publishes to,
  so an `npm update -g` never swaps in a stranger's package of that name.
- **The first install:** the app's page asks its LiveWorker for a signed URL of `/cli.tgz` (below) and shows
  `npm i -g '<it>'`. npm can't sign in. Every request after that carries the client's file token.

## Signed URLs (appOS)

- **`await env.appos.signUrl(path, { ttlSeconds })`:** a URL of `path` under this LiveWorker's own file address, for
  example `/cli.tgz`. GET and HEAD of exactly that path pass appOS's edge with no sign-in until it expires: 15 minutes
  unless asked, an hour at most. Undefined while the file has no address. `env.appos.address()` is the address itself.
- **What the app sees:** its `fetch()` at that path, with no user. `caller()` is `{ roles: [], signed: true, signer }`,
  the signer being the file's owner. The signature is not passed on.
- **Everything else is the address's one answer for nothing** (docs/oauth.md): no signature, another path or method,
  another file's address, a tampered or expired signature, a token or another query parameter beside it. A probe
  learns nothing about whether a file is there.
- **The signature:** `?appos-sig=<expiry>.<HMAC-SHA256>`, made with the deployment's own secret (KeyStore,
  `urlSecret`). It covers the file's app and LiveWorker id, the path under it and the expiry, and verifies in constant
  time. A rename or a move takes the file away from the URL's address, so the URL then names nothing.

## The Board

- Its LiveWorker answers the three routes with the command `board`: `help`, `tasks`, `show`, `log`, `add`, `note`,
  `start` and `finish` against the board itself. Its Connect an agent dialog shows the install command with a fresh
  signed URL.
- The npm `@agentbase/board` CLI stays for an agent's local work (hooks, plugins, `board agent`, files). npm refuses to
  install a second `board` over it (EEXIST). On a machine where agents use the board, keep the npm CLI.
- **Later, spec only:** the npm CLI sends these same commands to the board's `POST /cli`, so the board is their one
  source and the npm package keeps only the local work. On the server, the commands can become toolport tools over the
  board's MCP server (AUI-405); the client never knows.
