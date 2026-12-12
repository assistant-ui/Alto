# appOS

appOS is a home screen on the web. It runs signed app bundles, each on its own sandboxed origin. An app can have a backend that runs in appOS's cloud.

```sh
pnpm install
pnpm dev        # appOS on :10031
pnpm sandbox    # the app sandbox on :10032, <key>.localhost:10032 per app
```

Make an app with `pnpm app:new <name>`, run it with `pnpm app dev <name>`, ship it with `pnpm app publish <name>`.

```
apps/       the App Store's apps (and the Desktop prototype)
packages/   the libraries: appos-client (@assistant-ui/appos), appos-host (@assistant-ui/appos-host), appos-cli,
            appos-statewire, appos-ui, atif, atif-ui and host-kit (the Node host kit nomOS vendors)
workers/    the Cloudflare Workers: dashboard (appos, the page and its API), cloud (appos-cloud),
            sandbox (appos-sandbox, the apps' origins) and app-os (a redirect to appos)
scripts/    the repo's tooling: the appos signing CLI, app tooling, deploys
```

Each app and package says more in its own README or GUIDE.md. Example apps and the docs for app authors are
assistant-ui/appos-examples (https://appos-examples.assistant-ui.workers.dev).
