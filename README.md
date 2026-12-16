# appOS

appOS is a home screen on the web. It runs signed app bundles, each on its own sandboxed origin. An app can have a backend that runs in appOS's cloud.

```sh
pnpm install
pnpm dev        # appOS on :10031
pnpm sandbox    # the app sandbox on :10032, <key>.localhost:10032 per app
```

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
