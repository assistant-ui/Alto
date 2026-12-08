# Hosting

Every app runs on its own sandbox origin, served by a service worker from the bundle. The dashboard and the sandbox are two builds.

## Production

Apps run at `https://<app-key>.apps.auiusercontent.com`. `auiusercontent.com` is on the Public Suffix List, so each app is its own site: no shared cookies or storage between apps, or with appOS.

An app's companion origin, `https://<app-key>-companion.apps.auiusercontent.com`, is a site of its own too. The sandbox's service worker serves the app's verified bundle there for code the app runs but doesn't trust, such as VS Code's extensions, on storage apart from the app's. The same wildcard host and certificate cover it. It opens only the pages the app's manifest lists in `appos.companion`, in frames of the app, and serves only the bundle the app vouches for; erasing the app erases it too.

Build the dashboard with the sandbox origin template:

```sh
VITE_APPOS_SANDBOX_ORIGIN="https://{key}.apps.auiusercontent.com" pnpm build
```

The sandbox only accepts bundles from, and only reports logs to, the parent origins in `sandbox/src/config.ts` (`ALLOWED_PARENTS`). The worker turns the same list into the CSP `frame-ancestors`. To allow a production dashboard, add its origin there and deploy:

```sh
pnpm sandbox:deploy
```

## Light and dark

- A shell (the dashboard, or a site with `appos-host`) gives each app frame one hint: `light` or `dark`. No colors or fonts.
- It sets CSS `color-scheme` on the iframe element. WebKit maps that onto the app's `prefers-color-scheme`; Chromium doesn't.
- It sends `{ type: "appos:color-scheme", scheme }` after `appos:ready`, after each `appos:location`, and on every change. The boot page keeps it in sessionStorage for the app's first paint.
- The sandbox's script at the top of each app page applies it before the app's scripts run: the `dark` class and `color-scheme` on `<html>`, plus `data-appos-color-scheme`. `<html data-appos-theme="manual">` keeps the class and `color-scheme` off.
- `appos.theme` (appos-client also exports it as `theme`): `get()` answers `light` or `dark`, `onChange(fn)` hears each change and returns the unsubscribe, and `autoApply(false)` leaves `<html>` to the app, as `data-appos-theme="manual"` does. Outside a shell it follows the system.
- The dashboard's own theme is the system's. Embeds pass `colorScheme` (`light`, `dark`, or `system`, the default).

## Routes, badges, errors and the header

Optional on both sides: an app or a shell that leaves them out works as before (`docs/host-contract.md`, section 8).

- A shell can move an app to a route after boot: `{ type: "appos:navigate", path }`. The sandbox's script does it for every app: `history.pushState`, then `popstate`, so the app's router follows. Only paths on the app's own origin. Nothing happens when the app is already there.
- `appos.setBadge(count)` asks the shell to show a count on the app's tile or tab; `0` clears it. A shell may ignore it. appOS doesn't show it yet.
- `await appos.markSpace()`: the CSS px of the shell's own chrome over the start of the app's header, to pad it by. 0 in appOS.
- `appos.reportError(code, error)` reports an error the app caught and showed (a screen that says something failed). It sends the shell `{ type: "appos:error-report", report: { code, message, route } }`, as the sandbox's script does for uncaught errors: `code` a steady name for what failed (`runs-didnt-load`), `message` the error's first line, `route` the page's path. appOS files it with the host of the file the app has open, or its own log, once per code and message, its repeats as a count. A site that embeds the app with `appos-host` gets it at its `forwardErrors` URL, batched the same way. Never put what people wrote in either. Outside a shell it does nothing.
- A shell can keep its own shortcuts while focus is in the app: the sandbox's script sends `{ type: "appos:key", key, code, meta, ctrl, alt, shift }` for a key with ⌘ or Ctrl held that the app didn't take (`preventDefault()` keeps one the app's). Never plain typing or key repeats. appOS ignores it.

## Development

- **Dashboard**: `:10031` (`pnpm dev`), with the dev relay for `appos push` and MCP.
- **Sandbox**: `:10032` (`pnpm sandbox`). On localhost each app gets `<key>.localhost:10032`; on the tailnet all apps share `:10032`.
- **Other ports**: `VITE_APPOS_SANDBOX_PORT` for the dashboard, plus `VITE_APPOS_TEST_PARENTS` for a test sandbox build.
- **Local app servers**: apps from a URL may also come from the origins in `VITE_APPOS_DEV_REMOTE_ORIGINS` (comma-separated, http allowed; empty by default), for a dev dashboard and the local sandbox. The deployed sandbox takes only public https hosts.
- **Local update feeds**: a dev dashboard and the local sandbox also fetch updates from the origins in `VITE_APPOS_DEV_UPDATE_ORIGINS` (comma-separated, any port; `https://mac-mini.taile68139.ts.net:10061` by default). The deployed sandbox ignores it.
