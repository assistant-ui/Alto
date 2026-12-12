# @assistant-ui/appos (packages/appos-client)

The app side of appOS: the SDK an app's page imports, and the build tools
that make the app a bundle. A website that runs apps imports the host side,
`@assistant-ui/appos-host` (packages/appos-host/GUIDE.md).

```ts
import { appos } from "@assistant-ui/appos";

const model = await appos.LanguageModel.create();
console.log(await model.prompt("Hello"));
```

`apposModel()` from `@assistant-ui/appos/ai-sdk` is the same model for the AI
SDK. The spec says what each capability does (https://appos-examples.assistant-ui.workers.dev/#/ai-and-voice).

appOS shows an app once its page has first painted. An app that paints before
it looks ready holds it off: `const show = appos.delayShow()` as it starts,
then `show()` once it's ready (appOS waits a few seconds at most).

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

In the appOS repo, `pnpm appos pack ./assistant --out public/apps/assistant.wbn`
does the same after running the folder's `build` script (`--no-build` skips it). A content-hashed name gives the app a new identity, and new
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

An app with a server names it, as `withAppOS` finds a Next app's route handlers:
`appos({ server: { main: "server.ts", routes: ["/api/chat", "/api/items/[id]"] } })`.
`main`, relative to the Vite root, is a module whose default export is
`{ fetch(request) }` (it may use `import.meta.glob` and the app's aliases);
`routes` are the paths it answers, Next-style. `vite build` bundles it into
`_appos/server.js`, declares it as the manifest's `appos.server`, and puts a
small script first in the page. In appOS the app's requests to those paths
go to its server in the appOS cloud, or, where there is none (signed out, or
embedded in a site), to the same module run in the app's page. Like every
file of a bundle, the server's code is public: secrets go in `appos secrets`.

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

Published on npm by `.github/workflows/npm-publish.yml`, from a version bump
of this package.json on main. In this repo, apps import the source
(`exports`); npm gets `dist/` (`publishConfig.exports`, which `pnpm pack`
puts in their place). `pnpm client:build` writes it, and nothing in git holds
it. Until 0.0.5, `@assistant-ui/appos` was the host side, now
`@assistant-ui/appos-host`.
