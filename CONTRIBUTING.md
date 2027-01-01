# Work on Alto

How to run Alto from this repository. To make an app of your own, you don’t need it: [start in the browser](https://alto-os.com/docs/build-in-alto) or [from an empty folder](https://alto-os.com/docs/local-development).

You need Node.js 26 and pnpm. In a clone of this repository, run the following.

```sh
pnpm install
pnpm dev
```

Open [Alto](http://localhost:10031) or [the docs](http://localhost:10031/docs). To open apps, also run `pnpm sandbox` in a second terminal. It serves the sandbox on port 10032.

Signing in to a local Alto works for the team only for now. Signed out, you can add Canvas and Stickies from Explore. Their boards are drafts in your local cloud, deleted 24 hours after they were last open.

## Run one app

For an app under [`apps/`](apps), substitute its directory name.

```sh
pnpm app:stub draw    # Page and backend with a local stand-in for Alto
pnpm app dev clock    # Page alone
```

## Add an app to this repository

This is for the team, as the app is published under Alto’s name. To publish an app of your own, [use Alto itself](https://alto-os.com/docs/publish-an-app). Sign in with `node apps/mint/cli/mint.ts login`, then run `pnpm app:new <name>`. Mint creates and holds the app’s signing key. Once the app is on main, `pnpm app publish <name> --first` releases it.

## Work on the docs and packages

The [guides](apps/examples/gallery/docs) and [reference](apps/examples/gallery/api) feed the website and the Alto examples app. [How to edit and check the docs](apps/examples/README.md#edit-the-docs).

Workspace apps import [`@alto-os/sdk`](packages/sdk) and [`@alto-os/shell`](packages/shell) from source. Use `pnpm client:build` and `pnpm shell:build` for the compiled packages. The [npm workflow](.github/workflows/npm-publish.yml) publishes new 0.0.x patch versions from main. The [downloadable projects](apps/examples/gallery/published.ts) track published versions separately.
