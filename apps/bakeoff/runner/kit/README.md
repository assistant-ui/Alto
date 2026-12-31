# Alto, for an agent making an app

An Alto app is one bundle: a static page and its web app manifest, and, when the app keeps state on a server, a
backend that runs in Alto's cloud as a **LiveWorker** (a Durable Object class, one instance per file of the app).
There is no other server. Its page runs in a sandboxed frame that can fetch only its own files; it reaches its
LiveWorker through the SDK.

## Making one: a manifest, then a build

The SDK is `@alto-os/sdk` on npm: its build tools are in it, and so is Statewire for Alto
(`@alto-os/sdk/statewire`, with `statewire` installed beside it). Nothing needs copying from here.

```sh
npm install @alto-os/sdk statewire@0.38.12 @modelcontextprotocol/server react react-dom
npm install -D vite @vitejs/plugin-react
```

`vite.config.ts`:

```ts
import react from "@vitejs/plugin-react";
import { alto } from "@alto-os/sdk/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react(), alto()] });
```

`public/manifest.json`, with each LiveWorker's source (leave out `alto` for an app with no backend):

```json
{
  "name": "Tic-tac-toe",
  "start_url": "/",
  "display": "standalone",
  "alto": { "actors": { "Game": { "main": "backend/index.ts" } }, "mcp": true }
}
```

Then `npx vite build`: it builds the page, bundles each LiveWorker's source into one module and names it in the
manifest, and packs it all into `dist/app.wbn`. `"mcp": true` makes each file an MCP server (the LiveWorker's
`onMcp`).

## The backend and the page

- The LiveWorker module exports its class (`export class Game extends DurableObject`, from `cloudflare:workers`) and
  keeps its data in its own SQLite (`this.ctx.storage.sql`).
- With Statewire: the LiveWorker serves a Statewire host with `statewireFile` from `@alto-os/sdk/statewire`, and
  the page connects with `useStatewire` from `statewire` over `cloudTransport` from `@alto-os/sdk/statewire`.
  In `examples/baseline/`, `backend/src/index.ts` uses `examples/shared/statewire-app.ts` to serve the host in
  `backend/src/host.ts`. The page is in `src/main.tsx`.
- The page talks to Alto with `alto` from `@alto-os/sdk`; [App SDK](docs/api/03-app-sdk/01-app-sdk.md) is its guide.

## What else is here

| | |
|---|---|
| `docs/` | Start with [web apps as files](docs/02-web-apps-as-files.md). For a backend, see [live files](docs/07-app-development/03-live-files.md), [Statewire](docs/07-app-development/04-statewire.md) and [tools](docs/07-app-development/07-mcp.md). |
| `docs/api/` | [App SDK](docs/api/03-app-sdk/01-app-sdk.md), file operations, build tools and platform reference. The CLI is `scripts/alto.mjs` here (`node /alto/scripts/alto.mjs pack --help`). |
| `examples/baseline/`, `examples/draw/` | two Alto apps from Alto's own repository (their builds and `workspace:` dependencies are that repository's: read them, don't copy them) |
| `packages/sdk/` | the SDK as npm has it, with its types, for reading: install `@alto-os/sdk` from npm |
