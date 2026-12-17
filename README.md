# appOS

appOS is a home screen on the web. It runs signed app bundles, each on its own sandboxed origin. An app can have a backend that runs in appOS's cloud.

## Develop

```sh
pnpm install
pnpm dev        # appOS on http://localhost:10031, with its sign-in and a local cloud
pnpm sandbox    # the app sandbox on :10032, <key>.localhost:10032 per app
```

`pnpm dev` also runs the dashboard Worker (:10033) and appOS's cloud (:10034) under `wrangler dev`, their data in
`.wrangler/`; the page reaches them through `/api/*` (scripts/dev-backend.ts). Sign in at http://localhost:10031: it goes
through staging accounts (https://accounts.aui.dev) as the client `http://localhost:10031`, which needs no registration,
and accounts asks you to authorize it at each sign-in, as it does any app it hasn't verified (a sign-in lasts until you
sign out, or two weeks unused). Staging lets in only the addresses in its `staff_access` table, so ask for yours there
(staging@assistant-ui.com is a shared test account, its password `STAGING_TEST_PASSWORD` in Infisical `/accounts`).
Against accounts running on your machine:

```sh
AUI_ISSUER=http://localhost:3000 pnpm dev
```

The dev server never talks to the deployed cloud, and the deployed cloud refuses staging's tokens.

Make an app with `pnpm app:new <name>`, run it with `pnpm app dev <name>`, ship it with `pnpm app publish <name>`.

```
apps/       the App Store's apps
packages/   the libraries: appos (@assistant-ui/appos, with Statewire for apps at /statewire), appos-host
            (@assistant-ui/appos-host), appos-cli, appos-land (pnpm land, the Board's too), appos-ui, atif, atif-ui,
            host-kit (the Node host kit nomOS vendors) and apposd (an appOS host you run yourself, on a Mac or Linux,
            each live file in its own box)
workers/    the Cloudflare Workers: dashboard (appos, the page and its API), cloud (appos-cloud),
            sandbox (appos-sandbox, the apps' origins) and app-os (a redirect to appos)
scripts/    the repo's tooling: `appos` run from source (scripts/appos.mjs), app tooling, deploys
```

Some apps and packages have their own README; the rest explain themselves in comments at the top of their code. Example apps and the docs for app authors are
apps/examples, the gallery app in appOS's App Store (https://appos.assistant-ui.workers.dev/a/did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples).
