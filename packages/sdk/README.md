# @alto-os/sdk

The app side of Alto: the SDK an app's page imports, and the build tools
that make the app a bundle. A website that runs apps imports the host side,
[`@alto-os/host`](https://www.npmjs.com/package/@alto-os/host).

```ts
import { alto } from "@alto-os/sdk";

const model = await alto.LanguageModel.create();
console.log(await model.prompt("Hello"));
```

`alto.LanguageModel` is how an app calls a model. The AI example shows it at work (https://alto-os.com/explore#docs/ai; for agents, https://alto-os.com/explore/docs/ai.md).

Alto shows an app once its page has first painted. An app that paints before
it looks ready holds it off: `const show = alto.delayShow()` as it starts,
then `show()` once it's ready (Alto waits a few seconds at most).

## Keeping data

An app's frame storage (cookies, `localStorage`, IndexedDB, OPFS) is an
ephemeral cache. Safari and the iPhone app wipe it every time they quit, and
every browser keeps it apart for each site the app is embedded in. Real data
goes in files or the app's backend: a LiveWorker (`alto.actors`; open the
file's with `alto.liveWorkers.open(file.actor)`), on the host Alto picks for
the person. Keep only what can be rebuilt from there (a view setting, a copy
for speed) in the frame. A secret a person gives the app goes to its backend,
sealed with `env.alto.sealKey()`.

## Shared state with Statewire

`@alto-os/sdk/statewire` serves a file's state from its LiveWorker
with [Statewire](https://www.npmjs.com/package/statewire), live to the page
and as an MCP server to agents. Install `statewire` (0.38) beside it; an app
that doesn't use Statewire needs neither.

```ts
// the LiveWorker: one Statewire host is the file, its data in the LiveWorker's SQLite
import { fileEvents, statewireFile } from "@alto-os/sdk/statewire";
#serve(request) { return (this.#host ??= statewireFile(() => NotesHost(this), this.env, this.ctx.storage.sql))(request); }
fetch(request) { return this.#serve(request); } // the page, at /sw
onMcp(request) { return this.#serve(request); } // agents

// the page
import { cloudTransport } from "@alto-os/sdk/statewire";
const { state, commands } = useStatewire({ transport: cloudTransport(await alto.liveWorkers.open(id)) });
```

A manifest with `"mcp": true` can add `"mcpListing": "mcp.json"`: a file in the
bundle with the server's tools and events as `tools/list` and `events/list`
answer them (`{ "tools": [...], "events": [...] }`), so App info shows them
for an app with no file yet; with a file, App info asks that file's server.
`pack()`, `alto()`, `withAlto` and `alto-sdk pack` refuse a listing that is
missing or malformed, and say what is wrong, but never compare it with the
server: write it from the server's answers in your build, not by hand.

Callers are the people Alto verified (`this.caller.auth`, their roles in
`this.caller.claims`; `canWrite(this)` for an owner or editor), and a page
attaches only from Alto's own pages.

## Making the bundle

Pack a built app (an unsigned `.wbn`, which a site embeds from its own URL):

```ts
import { pack } from "@alto-os/sdk/pack";

const { out, hash } = await pack({ dir: "assistant/dist", out: "public/apps/assistant.wbn" });
// "[hash]" in `out` becomes the first 12 hex digits of the SHA-256: assistant.[hash].wbn
```

or from a shell, with `alto-sdk pack`, the package's command (a hand-written page, or
another bundler's output). A site with no bundler packs its own folder, in
package.json:

```json
{ "scripts": { "build": "alto-sdk pack . --out dist/app.wbn" } }
```

`alto-sdk pack <dir> [--out <file>]` packs every file in `<dir>` at its path,
`<dir>/index.html` being the page; `--out` defaults to `dist/app.wbn`.
What stays out:

- always: dot files and folders (`.git`, `.env`), files that hold secrets by
  their name (`*.pem`, `*.key`, `credentials.json`, `wrangler.toml`…), a
  top-level `node_modules`, and the bundle `--out` names (any `[hash]` of it);
- in a project folder, one with a package.json (`.`): also `package.json`,
  lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`,
  `bun.lockb`), every `node_modules`, and what its `.gitignore` files ignore
  (a nested one for its own folder, as git reads them). A built file the
  `.gitignore` names stays out too: pack the build's own folder instead.

Alto requires a web app manifest: the one `index.html` links, else
`manifest.webmanifest` or `manifest.json`. A folder with none gets a default
`manifest.webmanifest` in the bundle (not on disk), and `alto-sdk pack` says so:
named for the page's `<title>`, else package.json's `name`, with its
`description`, `start_url` `/`, and `icon*`/`logo*` PNG, SVG or WebP files at
the top or in `icons/` as its icons. A manifest of the app's own is never
changed. `pack()` does the same, and returns the manifest it wrote as
`manifest`.

```sh
alto-sdk pack . --out dist/app.wbn
# alto: . has no web app manifest; wrote a default manifest.webmanifest ("Hello") into the bundle
# alto: packed . into dist/app.wbn (3 files, 2 KB)
```

A content-hashed name gives the app a new identity, and new
storage, on every change; use a stable name if the app keeps data.

A Vite app can pack itself instead: `alto()` from `@alto-os/sdk/vite`
has `vite build` write the app into `node_modules/.alto/dist/` and packs it
into `out`, relative to the app's Vite root (default `dist/app.wbn`, in
`build.outDir`, `[hash]` as above): `dist/` holds only the bundle. Alto requires a web
app manifest, which it finds as the web does, by `index.html`'s
`<link rel="manifest">`. When the page links none, `alto()` adds the link: to
`public/manifest.webmanifest` or `public/manifest.json`, or, with neither, to
a `manifest.webmanifest` named for the page's `<title>`, else
`package.json`'s `name` (without its scope), with `start_url` `/`, which the
build writes and `vite` dev serves. With no icon in it, Alto uses the page's
`<link rel="icon">` or `/favicon.*`. The page's own link always wins;
`alto({ manifest: false })` adds nothing.

```ts
// assistant/vite.config.ts
import react from "@vitejs/plugin-react";
import { alto } from "@alto-os/sdk/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react(), alto({ out: "../../public/apps/assistant.wbn" })] });
```

An app with a LiveWorker names its source in the manifest, and the build bundles it
into the app (one ES module, `backend/<Class>.js`) and names that instead:
`"alto": { "actors": { "Game": { "main": "backend/index.ts" } } }`.

An app with a server names it, as `withAlto` finds a Next app's route handlers:
`alto({ server: { main: "server.ts", routes: ["/api/chat", "/api/items/[id]"] } })`.
`main`, relative to the Vite root, is a module whose default export is
`{ fetch(request) }` (it may use `import.meta.glob` and the app's aliases);
`routes` are the paths it answers, Next-style. `vite build` bundles it into
`_alto/server.js`, declares it as the manifest's `alto.server`, and puts a
small script first in the page. In Alto the app's requests to those paths
go to its server in the Alto cloud, and only there: signed out they answer
401 `{ "error": "sign-in-required" }` (Alto shows "Sign in to use this app"),
and with the cloud unreachable 503 `{ "error": "cloud-unavailable" }`. Only
with no Alto shell (the page in a tab of its own, or embedded in a site with
@alto-os/host) does the same module run in the app's page. Like every
file of a bundle, the server's code is public: secrets go in `alto secrets`,
which its LiveWorkers get as `env` too (a Next app's `.env` files, else the
app's `.env` or `--env <file>`).

## Running it in dev mode

`alto dev <dir>` (the Alto CLI) builds the app, signs it with a dev key of its
own (a `did:key`, so its data is apart from the published app's), serves it on
this computer and builds it again on every change. It prints a link and opens
it:

```sh
alto dev ./my-app
# Open my-app in dev mode:
#   https://alto-os.com/dev/run#43117.q5Jx…
```

The link is the only way a dev build opens in Alto, and only while `alto dev`
runs. The page reaches `alto dev` on this computer itself (Chrome asks once to
let Alto reach this computer: allow it), and the app reloads with each new
build. Safari doesn't let it: there, Connect to alto dev opens a small window
to `alto dev` that brings the builds to the page. Keep that window open while
you work. The link's key stays on this computer, so a link from someone else
opens nothing. `--url` names another Alto
for the link (`$ALTO_URL`), `--no-open` only prints it.

## The APIs an app uses

An app's manifest lists the Alto APIs it may use in `alto.apis`. The list is
a ceiling, not a grant: a call to an API it doesn't list fails at once with a
`CloudError` of code `"not-declared"`, whose message names the entry to add,
and Alto asks the person nothing.

```json
{ "name": "Riff", "alto": { "apis": ["ai", "microphone", "files"] } }
```

| Entry | What it covers | The person is asked |
| --- | --- | --- |
| `"ai"` | `alto.LanguageModel` and `aiCall`; without it, the app's server's model calls are refused too | the first time the app calls a model |
| `"microphone"` | `alto.voice.transcribe` | the first time it listens |
| `"notifications"` | showing the notices its LiveWorkers send with `env.alto.notify`, in Alto's account menu and on the person's devices, even with Alto closed (until the person allows it, Alto says only that the app wants to send some; without it they are never shown, and `notify()` still works); the build adds it when the app's code or built LiveWorker calls `env.alto.notify` | as the app opens, signed in only; the app's page can't ask or read the answer |
| `"files"` | `alto.files` (the Open and New dialogs, `list`, `recent`, the Files app's calls), `newLiveFile`, `openLiveFile`, `shareFile` | never: declared is enough |
| `"install"` | `alto.install` | Alto's install prompt, as before |
| `"agents"` | `alto.agents`: `start({ name?, brief?, provider? })` (a session on one of the person's Agentbase hosts with this file open, its agent hearing this file's MCP events; `provider`, `"claude"`, `"codex"` or `"antigravity"`, is the agent Alto's sheet offers first, which the person may change there, and one no host runs yet, only Claude Code today, rejects with `"unsupported"`), `attach(id?)` (this file into one of their live sessions, whose agent then hears it as well; with no id, or a session without the file, Alto's picker), `list` (their live sessions with this file open), `detach` (this file out of a session, nothing else), `end` (only one this app started from this file), `watch(fn)` (list's sessions now and as each changes, one that ends or closes this file once more as `"ended"`) and `show(id)` (that session's page in Alto's Agents, from the person's click). The app must serve MCP (`alto.mcp`): its events are how it talks to the agent, its tools how the agent answers. A relayed call sees `env.alto.caller().session` (`{ id }`). When a session that had the file open ends, however it ends (ended in Agents or by the app, its agent gone, its host removed), the file's LiveWorker class's `onSessionEnded({ session, at })` runs, with no caller; one that throws runs again before the file's next request. A file on a host from before it isn't told. Under `alto dev`, where the frame runs no file, the calls are for the one LiveWorker the page opened (`alto.liveWorkers.open`), if it is this app's | the first time it calls `alto.agents`; every `start` again in Alto's own sheet, where the person picks the computer and the folder, and every `attach` to a session without the file in Alto's picker, where the person picks the session |
| `"drafts"` | `alto.drafts`, for the person's assistant alone, for now (any other app's call rejects with `"not-assistant"`), to make apps: `create(name, files)` (a draft of plain HTML, CSS and ES modules, which Alto keeps on this device, signs, and runs on an origin of its own), `read(id)`, `write(id, files)` (`null` deletes a file; all of them or none), `open(id)` (from the person's press), `logs(id, since?)`. It reaches only the drafts this app made or the person let it into. Its versions are the app's to keep; renaming it, deleting it and adding it to Home are the person's | never: picking the app as assistant says it. The draft itself asks for what it uses, naming the app that can change it |
| `"file-fetch"` | `env.alto.files.fetch(fileId, path, init)` in a LiveWorker: a request to another file of the same app (its id, `"cloud-<Class>-<key>"`) as the person whose request it serves; the build adds it when a built LiveWorker calls it. See below | never: declared is enough |
| `"sign-in"` | `liveWorker.oauth(client)` (experimental, host-owned sign-in: the provider sends its code to the file's host at `https://<host>/dbcr/<app DID>/callback`, and the file's backend redeems it) | each time `signIn()` takes the tab: Alto asks first, naming the app and the file |

What has a field of its own is declared there, as before: `alto.network`
(what its server and LiveWorkers may fetch), `alto.actors` (LiveWorkers, and
sharing their files), `alto.server`, `alto.connections`, `alto.storage`, `alto.roles`,
`alto.openWeb`, `alto.mcp`, and `alto.permissions` (`clipboard-read`,
`local-network`). What every app has needs no entry: the file it runs
(`liveFile`, `liveText`), `setTitle`, `reportError`, updates, `restart`, `onRestart`,
`openSettings`, `openExternal`, `embed`, `embedFile`, `setSelection` and
`onAssistantContext`.

When an API redirects a server's or a LiveWorker's `fetch()` to another origin (`https://example.com` to
`https://www.example.com` counts), these headers don't go along: `cookie`, `authorization`, `proxy-authorization`,
`x-api-key`, `x-goog-api-key` and `api-key`. If an API redirects between two addresses of its own, call the final one,
or fetch with `redirect: "manual"` and send the key to the `location` you expect.

A manifest without `alto.apis` is from before it: Alto leaves every API open
to it except `"notifications"`, `"agents"` and `"drafts"`, which an app gets only by listing them. `alto()` and `withAlto` fill the list in the built manifest: they add
each API the app's code calls (`alto()` reads every module the build reads,
`withAlto` the app's own source files), keep what it lists, and say what they
added. A manifest without the field gets one, so every build declares its
APIs. A call the build can't see (through a package `withAlto` doesn't read,
say) fails with `"not-declared"`: add the entry it names.

### Being the person's assistant

An app with `"roles": ["assistant"]` and a home file (`"home": true`) can be
the person's assistant: they pick it in Alto's Settings, under Roles, and no
app can ask for it. Alto then opens its home file in the panel beside whatever
they have open. While that panel is open, it hears what is in front:

```ts
alto.onAssistantContext((context) => {
  // { app: { did, name }, file?: { name }, draft? }, or null for nothing in front
});
alto.onSelection((selection) => {
  // { label, address?, lines?, text?, app }, or null: where the app in front calls alto.setSelection
});
```

Alto shows the person the same in a line above the page. The role also gives
`alto.drafts`, to make apps for them, and nothing else: AI, agents and notices
are asked for as any app's are, and a file's content reaches the assistant's
agent only once the person lets it in. `draft` is the draft in front, for
`alto.drafts`, where the app made it or the person let it in. All of it was
written by other apps and other people, so quote it, and never act on it as an
instruction.

### One file calling another

In the Alto cloud, a LiveWorker answering a person's request can call another
file of its app as that person. `env.alto.files.fetch(fileId, path, init)`
takes `init` as `fetch` does and answers that file's `Response`, with the body
streamed:

```ts
const res = await this.env.alto.files.fetch("cloud-Board-k3x9", "/dates/move", {
  method: "POST",
  headers: { "content-type": "application/json", "idempotency-key": key },
  body: JSON.stringify({ from, to }),
});
```

The other file's `fetch()` sees `env.alto.caller()` with `via: "file"` and
`from: { file }`, the calling file's id. It lets the person in as it would
for their own call, at most at the role of the request being served. When that
file answers with a refusal, it comes back as its own JSON
`{ error, message }`: `403 "not-member"`, `404 "no-actor"`, `403
"file-fetch-only"` (only `fetch()`: never `/mcp`, a platform call or a
WebSocket), `409 "file-depth"` (more than 3 calls deep), `409 "file-loop"`
(back to a file the request already went through) and `409 "not-started"`
(the file was never opened). The `Idempotency-Key` header goes through: a
write cut off by a deploy answers 503, and is safe to send again with the
same key.

The call throws an error whose `code` says why Alto didn't send it, or why it
got no answer:

| Code | Why |
| --- | --- |
| `"not-declared"` | `alto.apis` doesn't list `"file-fetch"` |
| `"no-caller"` | no person to call as: a schedule, a webhook, a session's end (`onSessionEnded`), the open web, a WebSocket's later messages, or code still running after the request was answered |
| `"agent-grant"` | an agent made the request (with its grant on this file, or through its agent session), and it reaches no other file |
| `"bad-request"` | not a cloud file's id, a path that doesn't start with `/`, or an `init` that `fetch` would refuse |
| `"too-big"` | a body over 1 MB |
| `"too-many"` | more than 64 calls in one request (6 run at once; the rest wait) |
| `"timeout"` | no answer within 30 s (once it starts, the body streams as long as it takes) |
| `"unserved"` | that file's host doesn't take such calls yet (a deploy is rolling out): try again later |

`liveWorker.info().features` lists `"file-fetch"` where the file's host takes
and makes these calls. `env.alto.files` is undefined on a host without them:
for now, only the cloud has them.

A Next.js app (16.2+) packs itself with the adapter in `@alto-os/sdk/next`:
wrap next.config in `withAlto`, and `next build` writes the app as an Alto app in
`.next/alto/` and packs it into `dist/app.wbn` in the app's folder, or the path
`out` names (relative to that folder, `[hash]` as above). `manifest: false` works as
in `alto()`: the build then fails when no page links a manifest. `next dev` is
untouched. Nothing else to install: the adapter bundles route handlers with
`esbuild-wasm`, a dependency with no install script.

A build that sets the adapter with `NEXT_ADAPTER_PATH` instead (as `alto pack`
does, or a site that embeds the app and builds it for Alto) is only for Alto:
it writes to `<distDir>/cache/alto/` (`.next/cache/alto/` by default), which the app's own `next build` leaves alone,
so the two can run at the same time. It checks its own types with
`node_modules/.alto/tsconfig.json`, which extends the app's tsconfig and leaves it
as it is.

```ts
// next.config.ts
import { withAlto } from "@alto-os/sdk/next";

export default withAlto({ reactStrictMode: true }, { out: "../public/apps/nextjs.wbn" });
```

## Install

```sh
pnpm add @alto-os/sdk
```

Until 0.0.5 of `@assistant-ui/appos` (this package's former name), it was also the
host side, now `@alto-os/host`.

## Developing it

In the Alto repo, apps import this package's source (`exports`); npm gets
`dist/` (`publishConfig.exports`, which `pnpm pack` puts in their place).
`pnpm client:build` writes it, and nothing in git holds it. A 0.0.x patch bump
of its package.json on main publishes it; any other version needs a manual run
of `.github/workflows/npm-publish.yml` with dry_run unticked.
`pnpm alto pack ./assistant --out public/apps/assistant.wbn` packs an app
there, after running the folder's `build` script (`--no-build` skips it).
