# @assistant-ui/appos

The app side of appOS: the SDK an app's page imports, and the build tools
that make the app a bundle. A website that runs apps imports the host side,
[`@assistant-ui/appos-host`](https://www.npmjs.com/package/@assistant-ui/appos-host).

```ts
import { appos } from "@assistant-ui/appos";

const model = await appos.LanguageModel.create();
console.log(await model.prompt("Hello"));
```

`appos.LanguageModel` is how an app calls a model. The spec says what each capability does (https://appos.assistant-ui.workers.dev/a/did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples#/ai-and-voice).

appOS shows an app once its page has first painted. An app that paints before
it looks ready holds it off: `const show = appos.delayShow()` as it starts,
then `show()` once it's ready (appOS waits a few seconds at most).

## Keeping data

An app's frame storage (cookies, `localStorage`, IndexedDB, OPFS) is an
ephemeral cache. Safari and the iPhone app wipe it every time they quit, and
every browser keeps it apart for each site the app is embedded in. Real data
goes in files or the app's backend: a LiveWorker (`appos.actors`; open the
file's with `appos.liveWorkers.open(file.actor)`), on the host appOS picks for
the person. Keep only what can be rebuilt from there (a view setting, a copy
for speed) in the frame. A secret a person gives the app goes to its backend,
sealed with `env.appos.sealKey()`.

## Shared state with Statewire

`@assistant-ui/appos/statewire` serves a file's state from its LiveWorker
with [Statewire](https://www.npmjs.com/package/statewire), live to the page
and as an MCP server to agents. Install `statewire` (0.38) beside it; an app
that doesn't use Statewire needs neither.

```ts
// the LiveWorker: one Statewire host is the file, its data in the LiveWorker's SQLite
import { fileEvents, statewireFile } from "@assistant-ui/appos/statewire";
#serve(request) { return (this.#host ??= statewireFile(() => NotesHost(this), this.env, this.ctx.storage.sql))(request); }
fetch(request) { return this.#serve(request); } // the page, at /sw
onMcp(request) { return this.#serve(request); } // agents

// the page
import { cloudTransport } from "@assistant-ui/appos/statewire";
const { state, commands } = useStatewire({ transport: cloudTransport(await appos.liveWorkers.open(id)) });
```

Callers are the people appOS verified (`this.caller.auth`, their roles in
`this.caller.claims`; `canWrite(this)` for an owner or editor), and a page
attaches only from appOS's own pages.

## Making the bundle

Pack a built app (an unsigned `.wbn`, which a site embeds from its own URL):

```ts
import { pack } from "@assistant-ui/appos/pack";

const { out, hash } = await pack({ dir: "assistant/dist", out: "public/apps/assistant.wbn" });
// "[hash]" in `out` becomes the first 12 hex digits of the SHA-256: assistant.[hash].wbn
```

or from a shell, with the package's `appos-pack` bin (a hand-written page, or
another bundler's output; `--out` defaults to `dist/app.wbn`, and must be
outside the folder it packs):

```sh
appos-pack site --out dist/app.wbn
# appos: packed site into dist/app.wbn (3 files, 2 KB)
```

A content-hashed name gives the app a new identity, and new
storage, on every change; use a stable name if the app keeps data.

A Vite app can pack itself instead: `appos()` from `@assistant-ui/appos/vite`
has `vite build` write the app into `node_modules/.appos/dist/` and packs it
into `out`, relative to the app's Vite root (default `dist/app.wbn`, in
`build.outDir`, `[hash]` as above): `dist/` holds only the bundle. appOS requires a web
app manifest, which it finds as the web does, by `index.html`'s
`<link rel="manifest">`. When the page links none, `appos()` adds the link: to
`public/manifest.webmanifest` or `public/manifest.json`, or, with neither, to
a `manifest.webmanifest` named for the page's `<title>`, else
`package.json`'s `name` (without its scope), with `start_url` `/`, which the
build writes and `vite` dev serves. With no icon in it, appOS uses the page's
`<link rel="icon">` or `/favicon.*`. The page's own link always wins;
`appos({ manifest: false })` adds nothing.

```ts
// assistant/vite.config.ts
import react from "@vitejs/plugin-react";
import { appos } from "@assistant-ui/appos/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react(), appos({ out: "../../public/apps/assistant.wbn" })] });
```

An app with a LiveWorker names its source in the manifest, and the build bundles it
into the app (one ES module, `backend/<Class>.js`) and names that instead:
`"appos": { "actors": { "Game": { "main": "backend/index.ts" } } }`.

An app with a server names it, as `withAppOS` finds a Next app's route handlers:
`appos({ server: { main: "server.ts", routes: ["/api/chat", "/api/items/[id]"] } })`.
`main`, relative to the Vite root, is a module whose default export is
`{ fetch(request) }` (it may use `import.meta.glob` and the app's aliases);
`routes` are the paths it answers, Next-style. `vite build` bundles it into
`_appos/server.js`, declares it as the manifest's `appos.server`, and puts a
small script first in the page. In appOS the app's requests to those paths
go to its server in the appOS cloud, and only there: signed out they answer
401 `{ "error": "sign-in-required" }` (appOS shows "Sign in to use this app"),
and with the cloud unreachable 503 `{ "error": "cloud-unavailable" }`. Only
with no appOS shell (the page in a tab of its own, or embedded in a site with
appos-host) does the same module run in the app's page. Like every
file of a bundle, the server's code is public: secrets go in `appos secrets`,
which its LiveWorkers get as `env` too (a Next app's `.env` files, else the
app's `.env` or `--env <file>`).

## The APIs an app uses

An app's manifest lists the appOS APIs it may use in `appos.apis`. The list is
a ceiling, not a grant: a call to an API it doesn't list fails at once with a
`CloudError` of code `"not-declared"`, whose message names the entry to add,
and appOS asks the person nothing.

```json
{ "name": "Riff", "appos": { "apis": ["ai", "microphone", "files"] } }
```

| Entry | What it covers | The person is asked |
| --- | --- | --- |
| `"ai"` | `appos.LanguageModel` and `aiCall`; without it, the app's server's model calls are refused too | the first time the app calls a model |
| `"microphone"` | `appos.voice.transcribe` | the first time it listens |
| `"notifications"` | pushing the notices its LiveWorkers send with `env.appos.notify` to the person's devices, even with appOS closed (without it they stay in appOS's account menu, and `notify()` still works); the build adds it when the app's code or built LiveWorker calls `env.appos.notify` | as the app opens, signed in only; the app's page can't ask or read the answer |
| `"files"` | `appos.files` (the Open and New dialogs, `list`, `recent`, the Files app's calls), `newLiveFile`, `openLiveFile`, `shareFile` | never: declared is enough |
| `"install"` | `appos.install` | appOS's install prompt, as before |
| `"sign-in"` | `liveWorker.oauth(client)` (experimental, host-owned sign-in: the provider sends its code to the file's host at `https://<host>/dbcr/<app DID>/callback`, and the file's backend redeems it) | each time `signIn()` takes the tab: appOS asks first, naming the app and the file |

What has a field of its own is declared there, as before: `appos.network`
(what its server and LiveWorkers may fetch), `appos.actors` (LiveWorkers, and
sharing their files), `appos.server`, `appos.connections`, `appos.storage`,
`appos.openWeb`, `appos.mcp`, and `appos.permissions` (`clipboard-read`,
`local-network`). What every app has needs no entry: the file it runs
(`liveFile`, `liveText`), `setTitle`, `reportError`, updates, `restart`,
`openSettings`, `openExternal`, `embed` and `embedFile`.

A manifest without `appos.apis` is from before it: appOS leaves every API open
to it except `"notifications"`, which an app gets only by listing it. `appos()` and `withAppOS` fill the list in the built manifest: they add
each API the app's code calls (`appos()` reads every module the build reads,
`withAppOS` the app's own source files), keep what it lists, and say what they
added. A manifest without the field gets one, so every build declares its
APIs. A call the build can't see (through a package `withAppOS` doesn't read,
say) fails with `"not-declared"`: add the entry it names.

A Next.js app (16.2+) packs itself with the adapter in `@assistant-ui/appos/next`:
wrap next.config in `withAppOS`, and `next build` writes the app as an appOS app in
`.next/appos/` and packs it into `dist/app.wbn` in the app's folder, or the path
`out` names (relative to that folder, `[hash]` as above). `manifest: false` works as
in `appos()`: the build then fails when no page links a manifest. `next dev` is
untouched. Nothing else to install: the adapter bundles route handlers with
`esbuild-wasm`, a dependency with no install script.

A build that sets the adapter with `NEXT_ADAPTER_PATH` instead (as `appos pack`
does, or a site that embeds the app and builds it for appOS) is only for appOS:
it writes to `<distDir>/cache/appos/` (`.next/cache/appos/` by default), which the app's own `next build` leaves alone,
so the two can run at the same time. It checks its own types with
`node_modules/.appos/tsconfig.json`, which extends the app's tsconfig and leaves it
as it is.

```ts
// next.config.ts
import { withAppOS } from "@assistant-ui/appos/next";

export default withAppOS({ reactStrictMode: true }, { out: "../public/apps/nextjs.wbn" });
```

## Install

```sh
pnpm add @assistant-ui/appos
```

Until 0.0.5, `@assistant-ui/appos` was the host side, now
`@assistant-ui/appos-host`.

## Developing it

In the appOS repo, apps import this package's source (`exports`); npm gets
`dist/` (`publishConfig.exports`, which `pnpm pack` puts in their place).
`pnpm client:build` writes it, and nothing in git holds it. A 0.0.x patch bump
of its package.json on main publishes it; any other version needs a manual run
of `.github/workflows/npm-publish.yml` with dry_run unticked.
`pnpm appos pack ./assistant --out public/apps/assistant.wbn` packs an app
there, after running the folder's `build` script (`--no-build` skips it).
