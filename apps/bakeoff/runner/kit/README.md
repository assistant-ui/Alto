# appOS, for an agent making an app

This folder is a read-only copy of what you need from appOS to make an app: its docs, its SDK with its guide, and two example apps.
appOS itself can't be reached from here; the npm registry can. Copy what you use into your repository.

## What an appOS app is

One signed file, a `.swbn` web bundle: a static web page (`index.html` and its assets) and its web app manifest, and,
when the app keeps state on a server, a backend that runs in appOS's cloud as a **LiveWorker** (a Durable Object
class, one instance per file of the app). There is no other server.

- The page runs in a sandboxed frame on an origin of its own. It can fetch only its own files: no fetch, WebSocket or
  EventSource to another host. It reaches its LiveWorker through `appos-client` (`appos.liveWorkers`, its `fetch()`,
  `websocket()` and `call()`), which appOS relays with the person's sign-in.
- The manifest is the page's web app manifest (`<link rel="manifest" href="/manifest.json">`) with an `appos` object:
  `actors` names the LiveWorker classes and their module, `network` the hosts the backend may fetch. `examples/draw/manifest.json`
  and `examples/baseline/manifest.json` are two (the build adds the version and build number).
- The LiveWorker's module is one bundled ES module (`backend.js`) that may import only `cloudflare:workers` and
  `node:*`. It keeps its data in its own SQLite (`this.ctx.storage.sql`). Read `docs/01-spec/04-cloud.md` and
  `docs/01-spec/08-live-workers.md`; `examples/draw/backend/` is one.
- Statewire is how appOS apps sync state between the page and the LiveWorker: `appos-statewire/server`'s
  `statewireFile` serves a Statewire host from the LiveWorker, and `appos-statewire/client`'s `cloudTransport` is the
  page's transport to it.

## What is here

| | |
|---|---|
| `docs/` | appOS's docs for app authors: `01-spec/` (app files, signing, updates, cloud backends, LiveWorkers, AI, connections, hosting, agents) and the guides beside it (`01-what-is-appos.md`, `03-embed-an-app.md`) |
| `packages/appos-client/` | the SDK the page uses (`appos`, `LiveWorker`, `backend`), built: `dist/index.js` and its types; `README.md` says how an app uses it. Its build tools are left out: skip its README's "Making the bundle" and its `./vite`, `./next` and `./pack` exports, and pack with `scripts/appos.mjs` below |
| `packages/appos-statewire/` | Statewire for appOS: `./server` (`statewireFile`, `fileEvents`) and `./client` (`cloudTransport`), TypeScript source |
| `examples/baseline/` | an appOS app built in appOS's own repository: a Statewire host on a LiveWorker (`backend/src/`) and its page (`src/main.tsx`). Its build (`apps/static-app.vite.ts`) and its `workspace:` dependencies are that repository's |
| `examples/draw/` | an appOS app whose LiveWorker is one entry file: `backend/index.ts`, bundled into `dist/backend.js` after the page by `apps/static-app.vite.ts` |
| `apps/static-app.vite.ts` | how appOS's own apps build (React, Tailwind, the backend bundled after the page). It imports appOS's sources, which aren't here: read it, don't copy it |
| `scripts/appos.mjs` | appOS's CLI: `node /appos/scripts/appos.mjs pack dist --no-build` packs a built folder into a `.wbn` and checks it |

Copy both packages into your repository side by side (for example `vendor/appos-client` and `vendor/appos-statewire`)
and depend on them with `file:` paths. `appos-statewire` is TypeScript source with `exports` pointing at `src/`,
which Vite compiles as it is, and expects `statewire` (npm) as a peer.
