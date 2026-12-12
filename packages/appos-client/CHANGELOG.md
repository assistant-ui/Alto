# @assistant-ui/appos

## 0.0.12

### The SDK talks only to the parent appOS checked (AUI-874)

In appOS's sandbox the SDK now sends to, and hears from, only the parent the sandbox checked for the page, never
whichever page frames it. Outside appOS's sandbox nothing changes.

## 0.0.11

### `appos.restart()`, and `"clipboard"` as a permission the app asks for (AUI-856)

`Capability` gains `"clipboard"`: an app whose manifest declares `"clipboard-read"` (`appos.permissions`) asks when it
needs to read, with `appos.permissions.request("clipboard")`. Its frame may read only from its next launch, so on
`"granted"` it calls the new `appos.restart()`: appOS starts the app again in a fresh frame, on the page it was on. The
promise never resolves; it rejects where nothing can restart the app, and outside appOS it reloads the page.

## 0.0.10

### `pack` keeps a build's own `node_modules` and TypeScript's standard library (AUI-856)

`pack` (`@assistant-ui/appos/pack`, and so `appos()` for Vite and the Next.js adapter) now keeps `node_modules` folders
below the top of a build's output, a library the app serves as files, and still leaves out a project folder's
installs. It follows no symlink out of the folder, and it keeps TypeScript's `lib.*.d.ts` files, which an editor in the
app reads, while leaving out other declarations.

## 0.0.9

### `"atproto"` is a connection: apps publish to the person's Atmosphere account (AUI-856)

`Capability` gains `"atproto"`. An app declares `appos.connections.atproto { "scopes": ["repo:<collection>"] }`, asks with
`appos.permissions.request("atproto")`, and publishes with `appos.connections.fetch("atproto", …)`: only creating,
changing and deleting records of the declared collections in the person's own repo.

## 0.0.8

### `appos()` for Vite takes the app's server (AUI-844)

`appos({ server: { main: "server.ts", routes: ["/api/chat"] } })`: `vite build` bundles `main` (a module whose default
export is `{ fetch(request) }`) into `_appos/server.js`, declares it as the manifest's `appos.server`, and runs it from
the page where appOS has no cloud for the app, as `withAppOS` does for a Next app's route handlers.

## 0.0.7

### `withAppOS` puts the Next.js adapter in next.config, and it needs no esbuild install (AUI-843)

`import { withAppOS } from "@assistant-ui/appos/next"` and `export default withAppOS(nextConfig, { out, manifest })`:
it sets `adapterPath`, so `next build` packs the app into `out` (relative to the app's folder, default `dist/app.wbn`),
and `manifest: false` works as in `appos()` (the build fails when no page links a manifest). `next dev` is untouched,
and a `NEXT_ADAPTER_PATH` in the environment still wins. `APPOS_OUT` is no longer how an app names its bundle: use
`out`. The adapter now bundles with `esbuild-wasm`, a dependency with no install script, in place of the optional
`esbuild` peer: a Next.js app drops `esbuild` from its devDependencies (and pnpm's `allowBuilds` entry for it).

### `appos.connections`: accounts at other services, GitHub the first (AUI-800)

`appos.connections` lists, adds, removes and fetches through a person's connections (`list()`, `add({ url, label })`,
`remove(id)`, `fetch(id, url, init)`), declared in the manifest's `appos.connections`; the app never sees a token or a
key. New types `Connection` and `ConnectionInit`. `appos.github` stays, now a connection; its `fetch` takes a
`ConnectionInit` (`GithubInit` is gone).

### `appos-pack <dir> [--out <file>]`, a bin (AUI-843)

The package now has a command for `pack()`, for an app built without Vite or Next.js: `appos-pack site --out
dist/app.wbn` packs the folder (`--out` defaults to `dist/app.wbn` and must be outside it; `[hash]` works as in
`pack()`) and prints what it packed, as `appos()` does. `--help` says the rest.

## 0.0.6

### Breaking: `@assistant-ui/appos` is the app side; the host side moves to `@assistant-ui/appos-host` (AUI-843)

`@assistant-ui/appos` is now what an app imports: the SDK (`appos`, `appos.LanguageModel`, the backend handle,
LiveWorkers, …, until now the unpublished `appos-client`), `./ai-sdk` (`apposModel`), and the build tools `./vite`,
`./next` and `./pack`, unchanged. What a website that runs apps imports (`embedApp`, `loadBundle`, `aiGateway`, the
types, `./react` with `<AppOSApp>`, `./server` with `aiResponse`, `aiErrorResponse`, `readErrorReports`) moves to
`@assistant-ui/appos-host`, under the same names. No re-exports: a site imports
`@assistant-ui/appos-host`, `@assistant-ui/appos-host/react` and `@assistant-ui/appos-host/server` in place of
`@assistant-ui/appos`, `/react` and `/server`, and an app imports `@assistant-ui/appos` in place of `appos-client`.

### `appos()` links the app's manifest, and writes one for an app without (AUI-843)

appOS requires a web app manifest and finds it as the web does, by `index.html`'s `<link rel="manifest">`. When the
page links none, `appos()` now adds the link: to `public/manifest.webmanifest` or `public/manifest.json`, or, for an app
with neither, to a `manifest.webmanifest` it writes into the build and serves in `vite` dev, named for the page's
`<title>`, else `package.json`'s `name` without its scope, starting at `/`. The page's own link always wins.
`appos({ manifest: false })` adds nothing (a new option). The Next.js adapter likewise links `public/`'s manifest or
the one it writes from every page that links none, and names the one it writes the same way (a `<title>` with `&amp;`
now reads `&`, and a package name loses its scope).

### Breaking: `vite build` and `next build` write only the bundle, `dist/app.wbn` (AUI-843)

`appos()` now has Vite write the unpacked app into `node_modules/.appos/dist/` and packs it into `dist/app.wbn` (in
`build.outDir`), so `dist/` holds only the bundle; a build empties `dist/` first, as Vite does. The default was
`app.wbn` in the Vite root. `out` still names any other path. The Next.js adapter packs into `dist/app.wbn` too (was
`app.wbn`); `APPOS_OUT` still names any other. `appos sign`, `pack` and `push` find a Vite build in
`node_modules/.appos/dist/`.

## 0.0.5

### Breaking: `<AppOSApp>` moves to `@assistant-ui/appos/react` (AUI-825)

`import { AppOSApp, type AppOSAppProps } from "@assistant-ui/appos/react"`. Everything else stays in
`@assistant-ui/appos`, which now loads no React: a site that uses `embedApp` or `loadBundle` without React builds
without installing it. In 0.0.4 the entry imported `react` at its top, so a bundler failed on it (Vite:
`MISSING_EXPORT`) unless React was installed, though React is an optional peer.

### The Next.js adapter packs the build (AUI-825)

`@assistant-ui/appos/next` now packs the `.next/appos/` folder it writes into an unsigned `.wbn` after `next build`, as
`appos()` does for `vite build`: `app.wbn` in the app's folder, or the path in `APPOS_OUT` (relative to that folder,
`[hash]` as in `pack()`). An app no longer needs its own script calling `pack()`.

### esbuild is an optional peer (AUI-825)

Only the Next.js adapter uses esbuild, so it is no longer a dependency: installing `@assistant-ui/appos` runs no install
script, and pnpm 10+ no longer stops a fresh install to ask about esbuild's. A Next.js app adds `esbuild` to its
devDependencies; without it the adapter says so. esbuild works without its install script (with pnpm,
`allowBuilds: { esbuild: false }`).

## 0.0.4

### Breaking: `appos.ai.stream()` is gone; `appos.LanguageModel` is the Prompt API (AUI-799)

`appos-client`'s `appos.LanguageModel` (also exported as `LanguageModel`) has the browser's Prompt API shape
(`availability()`, `create()`, `params()`; `prompt()`, `promptStreaming()`, `append()`, `clone()`, `destroy()`,
`measureContextUsage()`; `initialPrompts`, `responseConstraint`, `tools` with `execute`, `signal`), over the same
`appos:ai` call, with appOS's `model` hint, `usage` and `reasoning` as additions. `appos.ai.stream()` and the `ai`
namespace are removed: use `session.promptStreaming()`, or `apposModel()` from `appos-client/ai-sdk`.

The host's `ai` port (`serveAiPort`) now adds what each call cost to its `finish` part, as `providerMetadata.appos`
(`{ model, costUsd }`).

### Breaking: `@assistant-ui/appos/next` no longer exports `serverEnvNames` (AUI-777)

Nothing called it: the adapter reads the app's server env itself when it builds. The build still lists the server env
names it finds, as before.

### Breaking: light or dark is plain `prefers-color-scheme` (AUI-799)

`colorScheme` on `<AppOSApp>` and `embedApp` is unchanged: it sets the iframe's CSS `color-scheme`, which the browser
makes the app's own `prefers-color-scheme` (WebKit, and Chrome from 159), from the app's first paint and live as it
changes. That is now the only channel. Removed:

- The `appos:color-scheme` message. The host no longer sends it, and the sandbox ignores it from older hosts.
- What the sandbox did with it in the app's page: the `dark` class, `color-scheme` and `data-appos-color-scheme` on
  `<html>`, the `appos:color-scheme` window event, and `<html data-appos-theme="manual">`.
- `theme` (`get`, `onChange`, `autoApply`), `appos.theme` and the `ColorScheme` type from `appos-client`.

An app styles with `@media (prefers-color-scheme: dark)`, `light-dark()` or Tailwind's `dark:` on the media query
(`@custom-variant dark (@media (prefers-color-scheme: dark))`, not `.dark`), and reads the scheme with
`matchMedia("(prefers-color-scheme: dark)")` and its `change` event. In Chromium before 159 the app follows the
system instead.

### Added: `@assistant-ui/appos/vite` (AUI-799)

`appos({ out })` is a Vite plugin that packs what `vite build` writes into an unsigned .wbn at `out`, relative to the
Vite root (default `app.wbn`; `[hash]` as `pack()` takes it). It runs on `vite build` only, and a failed build is left
alone. `vite` is an optional peer (`^8`).
