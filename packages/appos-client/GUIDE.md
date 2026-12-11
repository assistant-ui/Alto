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
SDK. The spec says what each capability does (apps/docs/content/01-spec).

## Making the bundle

Pack a built app (an unsigned `.wbn`, which a site embeds from its own URL):

```ts
import { pack } from "@assistant-ui/appos/pack";

const { out, hash } = await pack({ dir: "examples/assistant/dist", out: "public/apps/assistant.wbn" });
// "[hash]" in `out` becomes the first 12 hex digits of the SHA-256: assistant.[hash].wbn
```

or from a shell: `appos pack examples/assistant --out public/apps/assistant.wbn`
(it runs the folder's `build` script first, like `appos sign`; `--no-build`
skips it). A content-hashed name gives the app a new identity, and new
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
// examples/assistant/vite.config.ts
import react from "@vitejs/plugin-react";
import { appos } from "@assistant-ui/appos/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [react(), appos({ out: "../../public/apps/assistant.wbn" })] });
```

A Next.js app (16.2+) packs itself with the adapter in `@assistant-ui/appos/next`:
`next build` writes the app as an appOS app in `.next/appos/` and packs it into
`dist/app.wbn` in the app's folder, or the path `APPOS_OUT` names (relative to that
folder, `[hash]` as above). The adapter bundles with esbuild, an optional
peer: add `esbuild` to the app's devDependencies (with pnpm,
`allowBuilds: { esbuild: false }` skips its install script, which it doesn't
need). Details: docs/nextjs.md in the appOS repo.

```ts
// next.config.ts
const config = { adapterPath: import.meta.resolve("@assistant-ui/appos/next") };
export default config;
```

```sh
APPOS_OUT=../public/apps/nextjs.wbn next build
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
