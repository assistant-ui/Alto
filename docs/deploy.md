# Deploying appOS

## CI/CD

Every push to `main` deploys production right away
(`.github/workflows/deploy.yml`; also runs from the Actions tab). One deploy
at a time, never cancelled halfway; a newer push replaces an older one still
waiting. The CLI's package is packed and signed,
then `pnpm cloud:deploy`, `pnpm sandbox:deploy` and `pnpm deploy:dashboard`
(both dashboard Workers) run side by side.

`pnpm cloud:deploy` and `pnpm sandbox:deploy` skip a Worker whose upload
would be the same as the live version (`scripts/deploy-worker.mjs`): they
fingerprint wrangler's dry-run bundle, the static assets, the config file
and wrangler's version, store it as the version's tag, and deploy whenever
the live tag differs or can't be read (no `CLOUDFLARE_API_TOKEN`, a split
deployment, an API error).

There are no test suites (PHILOSOPHY.md, "How we build"): production is the test.

Repo settings:

- Secret `CLOUDFLARE_API_TOKEN`: the `appos-ci-deploy` token. Scopes:
  Workers Scripts Edit on the account, Workers Routes Edit on the
  `auiusercontent.com` zone. Nothing else. Expires 2027-11-16.
- Variable `CLOUDFLARE_ACCOUNT_ID`: `5c52327048f352f85fb041947c406ab4`.

Roll back a bad deploy:

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm exec wrangler deployments list -c wrangler.dashboard.jsonc
pnpm exec wrangler rollback <version-id> -c wrangler.dashboard.jsonc
pnpm exec wrangler rollback <version-id> -c sandbox/wrangler.jsonc  # sandbox
```

Then revert the commit on `main`, or the next push deploys it again.

## Watching production

nomOS watches production and wakes nom when something breaks. Every 5
minutes it reads the four Workers' error events from Workers Logs
(exceptions, 5xx answers, error lines, and the `client-error` lines that
the shell and appOS's own apps send) and their latest deployments, with a
read-only token (Workers Observability Read, Workers Scripts Read). Each
error becomes an error case with source `appos` (`nomos errors list
--source appos`), tagged with the commit its Worker version was built
from: deploys set each version's message to the commit's sha
(`APPOS_DEPLOY_SHA` in deploy.yml). A new case, a fixed one that comes
back, or one whose rate climbs within an hour after a deploy wakes nom
at once, naming the sha, to fix forward or roll back.

## The sandbox

The sandbox runs as the Cloudflare Worker `appos-sandbox`, one origin per app
at `https://<app-key>.apps.auiusercontent.com`.

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm sandbox:deploy   # builds sandbox/dist, then deploys it unless it is live already
```

- `sandbox/wrangler.jsonc`: route `*.apps.auiusercontent.com/*` on the
  `auiusercontent.com` zone, static assets from `sandbox/dist`.
- `sandbox/api.ts`: same-origin `/__appos/did?id=<did>` (fetches did:web
  and did:plc documents: HTTPS, no redirects, JSON, 64 KB, 5 s, never
  cached), `/__appos/fetch-update?type=manifest|bundle&url=…` (update
  manifests and bundles for allowed dashboards only: HTTPS on 443 to a
  public host, no redirects, 256 KB / 32 MB, 10 s / 60 s, served inert),
  `/__appos/remote?base=…&url=…` and `/__appos/remote-manifest?base=…`
  (apps from a URL, `src/lib/remote.ts`: only on the origin whose label is
  the hash of `base`, only from that server, GET, no cookies, same-origin
  redirects, web app file types only (415), 10 MB, 20 s, served inert,
  rate limited per client IP + host (120/min) and per host (600/min) with
  the `REMOTE_CLIENT_LIMIT` / `REMOTE_HOST_LIMIT` bindings (429); the
  manifest one for allowed dashboards) and `/__appos/dns` (DoH for `_appos` TXT; unused for now).
  The service worker serves an app from a URL by fetching each path
  through `/__appos/remote`; the boot page (`appos:remote`) checks the
  origin's label is the hash of that URL first.
- `sandbox/worker.ts`: adds `Service-Worker-Allowed: /` to `sw.js`,
  `Cache-Control: no-cache` to `sw.js` and the HTML pages, a CSP on the HTML
  pages, and long caching on the hashed assets. Paths with no file get
  `index.html`, the "no app here" page.
- Allowed dashboards: `ALLOWED_PARENTS` in `sandbox/src/config.ts`. The boot
  page checks it and the worker turns it, plus `https:` and local http for
  embedding sites (`EMBEDDER_SOURCES`), into CSP `frame-ancestors`. Add a
  new dashboard origin there and redeploy. The signature check, not this
  list, is what protects each origin.

Point a dashboard at the live sandbox with:

```sh
VITE_APPOS_SANDBOX_ORIGIN='https://{key}.apps.auiusercontent.com' pnpm dev
```

One-time zone setup (already done):

- DNS: `CNAME *.apps.auiusercontent.com → auiusercontent.com`, proxied.
- TLS: Universal SSL only covers one level of subdomain, so an advanced
  certificate pack covers `auiusercontent.com, *.apps.auiusercontent.com`
  (Google CA, TXT validation, 90 days, auto-renewing). It uses the zone's
  existing Advanced Certificate Manager subscription.
- `*.auiusercontent.com` is on the Public Suffix List, so each
  `<key>.apps.auiusercontent.com` is its own site.

## The dashboard

The dashboard is one production build, pointed at the deployed sandbox. It
deploys to the Cloudflare Worker `appos`, at
https://appos.assistant-ui.workers.dev: appOS's page and everything programs
fetch. The same build also deploys to `app-os`, where the page lived Dec 2-11,
until that Worker becomes a redirect to appos (app-store.md, "Its addresses").

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm deploy:dashboard   # vite build with the live sandbox origin, wrangler deploy of both Workers
```

- `wrangler.dashboard.jsonc`: `workers_dev` only, no routes, no preview
  URLs. Static assets from `dist/`, unknown paths get `index.html`.
- `dashboard/worker.ts`: CSP (frames only from
  `https://*.apps.auiusercontent.com`, no framing of the dashboard),
  `nosniff`, `Referrer-Policy`, and a 404 for every `/__appos/` path.
- Both origins are in `ALLOWED_PARENTS`. A new dashboard origin needs adding
  there and `pnpm sandbox:deploy`.
- The dev relay lives in the Vite dev server, so the deployed dashboard has no MCP
  server, `appos push` or token. The relay client never runs in a
  production build. WebMCP and
  `window.appos` tools work, since they run in the page.
