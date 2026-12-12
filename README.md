# appOS

appOS is a home screen on the web. It runs signed app bundles, each on its own sandboxed origin. An app can have a backend that runs in appOS's cloud.

```sh
pnpm install
pnpm dev        # appOS on :10031
pnpm sandbox    # the app sandbox on :10032, <key>.localhost:10032 per app
```

Make an app with `pnpm app:new <name>`, run it with `pnpm app dev <name>`, ship it with `pnpm app publish <name>`.

Everything else is in [docs/](docs/README.md).
