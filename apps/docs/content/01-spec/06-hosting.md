# Hosting

Every app runs on its own sandbox origin, served by a service worker from the bundle. The dashboard and the sandbox are two builds.

## Production

Apps run at `https://<app-key>.apps.auiusercontent.com`. `auiusercontent.com` is on the Public Suffix List, so each app is its own site: no shared cookies or storage between apps, or with appOS.

Build the dashboard with the sandbox origin template:

```sh
VITE_APPOS_SANDBOX_ORIGIN="https://{key}.apps.auiusercontent.com" pnpm build
```

Two kinds of parent may frame an app (`sandbox/src/frame-policy.ts`). appOS shells, the origins in `sandbox/src/config.ts` (`ALLOWED_PARENTS`), get the whole protocol: updates, apps from a URL, erase and takeover. Any other https site, or http on `localhost` or `127.0.0.1`, may embed an app with `@assistant-ui/appos-host`, with less of the protocol (`packages/appos-host/GUIDE.md`, "Who may embed"). So may an app: an app's page can host other apps, at any depth. An app runs on its own origin only right under appOS or in a site that is the top page; under a parent that is itself framed (appOS → app A → app B, a site in a site) it runs on an origin of its own for that parent, a hash of its id and the parent's origin, with its own storage, which starts empty, and its permission and AI asks go up to appOS as the hosting app's (`sandbox/src/frame-policy.md` has the threat model). The worker turns the list plus `https:` and local http into the CSP `frame-ancestors`. To give a production dashboard the whole protocol, add its origin there and deploy:

```sh
pnpm sandbox:deploy
```

## Light and dark

- A shell (the dashboard, or a site with `@assistant-ui/appos-host`) gives each app frame one hint: `light` or `dark`. No colors or fonts.
- It sets CSS `color-scheme` on the iframe element, `light` or `dark`. The browser makes that the app's own `prefers-color-scheme` (WebKit, and Chrome from 159), from the first paint and live as it changes.
- Apps use plain `prefers-color-scheme`: `@media (prefers-color-scheme: dark)`, `light-dark()`, Tailwind's `dark:` on the media query, and `matchMedia` with its `change` event to read it. There is no appOS message, class or API for it, and the same CSS follows the system outside a shell.
- The dashboard's own theme is the system's. Embeds pass `colorScheme` (`light`, `dark`, or `system`, the default).

## Routes, badges, errors and the header

Optional on both sides: an app or a shell that leaves them out works as before (`docs/host-contract.md`, section 8).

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
- **Local update feeds**: a dev dashboard and the local sandbox also fetch updates from the origins in `VITE_APPOS_DEV_UPDATE_ORIGINS` (comma-separated, any port; `https://mac-mini.taile68139.ts.net:10061` by default). The deployed sandbox ignores it.
