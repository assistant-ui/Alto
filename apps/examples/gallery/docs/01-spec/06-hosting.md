# Hosting

Every app runs on its own sandbox origin, served by a service worker from the bundle. The dashboard and the sandbox are two builds.

## Production

Apps run at `https://<app-key>.apps.auiusercontent.com`. `auiusercontent.com` is on the Public Suffix List, so each app is its own site: no shared cookies or storage between apps, or with appOS.

An app's companion origin, `https://<app-key>-companion.apps.auiusercontent.com`, is a site of its own too. The sandbox's service worker serves the app's verified bundle there for code the app runs but doesn't trust, such as the Code app's VS Code extensions, on storage apart from the app's. The same wildcard host and certificate cover it. It opens only the pages the app's manifest lists in `appos.companion`, in frames of the app, and serves only the bundle the app vouches for; erasing the app erases it too.

Build the dashboard with the sandbox origin template:

```sh
VITE_APPOS_SANDBOX_ORIGIN="https://{key}.apps.auiusercontent.com" pnpm build
```

Any page may frame an app, and every page gets the same protocol (`workers/sandbox/src/frame-policy.ts`): appOS, any https site or http on `localhost` or `127.0.0.1` (with [`@assistant-ui/appos-host`](https://www.npmjs.com/package/@assistant-ui/appos-host), "Who may embed"), and any app's page, at any depth. There are no trusted shells: each page opens, loads, updates, erases and takes over only its own copy of an app, on an origin made for that page (a hash of the app's id and the page's origin, and the page's salt if it brings one; [Signing](02-signing.md#origins)), with its own storage. A hosting app's permission and AI asks for the app it hosts go up to appOS as its own (`workers/sandbox/src/frame-policy.md` has the threat model). An app may also frame its own pages with a plain `<iframe>` on its own origin: the inner page runs as the same app on the same storage, with no entry in appOS and no connection to it. Only the app's top page talks to appOS, so `appos.*` calls belong there, and the app passes what an inner frame needs down itself. The worker's CSP `frame-ancestors` is `https:` and local http. A new dashboard origin needs nothing in the sandbox.

## Light and dark

- A shell (the dashboard, or a site with `@assistant-ui/appos-host`) gives each app frame one hint: `light` or `dark`. No colors or fonts.
- It sets CSS `color-scheme` on the iframe element, `light` or `dark`. The browser makes that the app's own `prefers-color-scheme` (WebKit, and Chrome from 159), from the first paint and live as it changes.
- Apps use plain `prefers-color-scheme`: `@media (prefers-color-scheme: dark)`, `light-dark()`, Tailwind's `dark:` on the media query, and `matchMedia` with its `change` event to read it. There is no appOS message, class or API for it, and the same CSS follows the system outside a shell.
- The dashboard's own theme is the system's. Embeds pass `colorScheme` (`light`, `dark`, or `system`, the default).

## Routes, badges, errors and the header

Optional on both sides: an app or a shell that leaves them out works as before.

- A shell can move an app to a route after boot: `{ type: "appos:navigate", path }`. The sandbox's script does it for every app: `history.pushState`, then `popstate`, so the app's router follows. Only paths on the app's own origin. Nothing happens when the app is already there.
- `appos.setBadge(count)` asks the shell to show a count on the app's tile or tab; `0` clears it. A shell may ignore it. appOS doesn't show it yet.
- `await appos.markSpace()`: the CSS px of the shell's own chrome over the start of the app's header, to pad it by. 0 in appOS.
- `appos.reportError(code, error)` reports an error the app caught and showed (a screen that says something failed). It sends the shell `{ type: "appos:error-report", report: { code, message, route } }`, as the sandbox's script does for uncaught errors: `code` a steady name for what failed (`runs-didnt-load`), `message` the error's first line, `route` the page's path. appOS files it with the host of the file the app has open, or its own log, once per code and message, its repeats as a count. A site that embeds the app with `@assistant-ui/appos-host` gets it at its `forwardErrors` URL, batched the same way. Never put what people wrote in either. Outside a shell it does nothing.
- A shell can keep its own shortcuts while focus is in the app: the sandbox's script sends `{ type: "appos:key", key, code, meta, ctrl, alt, shift }` for a key with ⌘ or Ctrl held that the app didn't take (`preventDefault()` keeps one the app's). Never plain typing or key repeats. appOS ignores it.

## Development

- **Dashboard**: `:10031` (`pnpm dev`), with the dev relay for `appos push` and MCP.
- **Sandbox**: `:10032` (`pnpm sandbox`). On localhost each app gets `<key>.localhost:10032`; on the tailnet all apps share `:10032`.
- **Other ports**: `VITE_APPOS_SANDBOX_PORT` for the dashboard.
- **Local app servers**: apps from a URL may also come from the origins in `VITE_APPOS_DEV_REMOTE_ORIGINS` (comma-separated, http allowed; empty by default), for a dev dashboard and the local sandbox. The deployed sandbox takes only public https hosts.
- **Local update feeds**: a dev dashboard also reads updates, in the browser, from the origins in `VITE_APPOS_DEV_UPDATE_ORIGINS` (comma-separated, any port; `https://mac-mini.taile68139.ts.net:10061` and `http://127.0.0.1:10061` by default), which must send `Access-Control-Allow-Origin: *` like any feed. A production build ignores it. The sandbox fetches no feeds.
