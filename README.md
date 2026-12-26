# Alto

Alto is an OS on top of web app bundles. It runs signed apps on sandboxed origins, with optional cloud or self-hosted backends.

With Node.js 26 and pnpm:

```sh
pnpm install
pnpm dev        # Alto on http://localhost:10031
pnpm sandbox    # app sandbox on :10032, in a second terminal: apps need it to open
```

Signing in on your own copy is for our team for now. Without it you get Home, with Canvas and Stickies kept in your browser, and any one app by itself, as below.

Run one app from `apps/`:

```sh
pnpm app:stub <name>    # its page and backend, with a local stand-in for Alto, e.g. pnpm app:stub draw
pnpm app dev <name>     # its page alone, with no Alto or backend: enough for clock, and the way to run examples
```

Make an app with `pnpm app:new <name>`. It needs an Alto account: sign in first with `node apps/mint/cli/mint.ts login`, as Mint makes the app's signing key and holds it. Once the app is on main, `pnpm app publish <name> --first` releases it.

Docs and example apps are in [apps/examples](apps/examples) and the [Examples app](https://alto-os.com/a/did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples).
