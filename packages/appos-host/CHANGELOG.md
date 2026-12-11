# @assistant-ui/appos

## Unreleased

### `clipboard`: reading the clipboard, for an app that declares it

`permissions` takes `clipboard` beside `ai`. An app whose manifest lists `"clipboard-read"` in `appos.permissions`
gets `allow="clipboard-read"` on its frame only once it's granted: `"prompt"` (the default) asks the visitor before
the app loads, since a frame's `allow` is set when it navigates. The browser asks the visitor too.

### `pack` keeps a build's own `node_modules` and TypeScript's standard library

`pack` (`@assistant-ui/appos/pack`) now keeps `node_modules` folders below the top of a build's output, a library the
app serves as files, and still leaves out a project folder's installs. It follows no symlink out of the folder, and it
keeps TypeScript's `lib.*.d.ts` files, which an editor in the app reads, while leaving out other declarations.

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
