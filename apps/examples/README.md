# appOS examples

Small appOS apps, each showing one idea of the API, in a gallery that runs every one embedded beside its full source.
Its Docs pages say what appOS is, why apps are files, how to embed one in a site and how a bundle is laid out, and
hold the spec for app authors and the essays.
appOS has two packages: [`@assistant-ui/appos`](https://www.npmjs.com/package/@assistant-ui/appos), what an app
imports (its SDK, and `appos()`, the Next.js adapter and `pack()`, which build it into a bundle), and
[`@assistant-ui/appos-host`](https://www.npmjs.com/package/@assistant-ui/appos-host), what a site that embeds apps
imports (`<AppOSApp>`, `embedApp`, `./server`). Apps depend on the first, hosts and this gallery on the second.
The gallery lives in appOS's repo (`apps/examples`), and every example, the gallery and its tests take both packages
from the workspace (`"workspace:*"`), so they always run main's, and go live with it.

## Why

The examples drive appOS's API design. Each one is written the way we'd want people to write appOS apps. Reading
them is how we find what's awkward: a cast an app shouldn't need, a type that can't be named, two ways to do one
thing. The next step is vetting each example's source and turning what it shows into API changes in appOS. A
problem an example exposes goes to that review; the example shows the API as it is, not a workaround.

Coverage keeps the examples honest about breadth: `pnpm coverage` lists which of the packages' public exports no
example uses yet.

## Run it

```sh
pnpm install      # at the repo's root: the gallery and every example are packages of appOS's workspace
cd apps/examples
pnpm dev          # packs every example's app, then serves the gallery on http://127.0.0.1:10195
```

The apps run in appOS's hosted sandbox (`https://{key}.apps.auiusercontent.com`), exactly as on a real site, so the
gallery needs the network.
`vite` doesn't rebuild apps: after changing one, run `pnpm apps` (or `pnpm apps <slug>`) and reload.

The gallery is also an appOS app: `pnpm build:app` packs it, every example's bundle inside, into
`dist-app/gallery.wbn`. Open that in appOS and each example runs as an app inside the gallery app, on an origin of its
own for that place, with storage of its own. Two things differ there. The examples' `/api/<route>` files are the app's
server (`gallery/app-server.ts`, `appos({ server })`), which appOS runs in its cloud or, without one, in the gallery's
page; Error reports works as on the site. And inside an app, an
embedded app's AI calls and permission asks go up to appOS, which asks you and counts the spend: the host page's own
`services`, `permissions`, `onPermissionRequest` and `spendLimit` answer none of them, so the AI, Permissions and spend
examples show appOS's AI and prompts rather than their own host's.

The AI-through-your-backend example answers with a real model when the server has `ANTHROPIC_API_KEY`; without it,
it shows the "unavailable" error a keyless site gives.

## Layout

An example is one of two kinds, told by which folders it has:

- **An app alone** (`app/` only): the appOS app is the whole lesson. The gallery is its host, with
  `<AppOSApp src="/apps/<slug>.wbn" />`. The Packing examples are this kind.
- **A host and an app** (`host/` and `app/`): the lesson is in the page that embeds the app (services, permissions,
  its own frame…), so the example has that page too. Every other example is this kind.

Either way the app is its own package, and so is the host: each has its own package.json, build and entry, and neither
imports the other's files (`pnpm test` checks). The host gets the app's bundle the way any site would, as a built file.

```
examples/
  01-packing/        a feature area: the sidebar's folders
    README.md        its title (the first "# " line) and one line on what it covers
    01-hello/        an example: an app alone
      README.md        title (the first "# " line) and what the example shows, rendered above it
      app/             the appOS app, a package of its own
        package.json   its dependencies (appOS's packages from the workspace, "workspace:*"; its Source tab
                       shows them at main's published versions), and its scripts: dev, build, typecheck
        vite.config.ts appos() packs what vite build writes into dist/app.wbn, so dist/ holds the bundle
                       alone, and gives the page a manifest named for its <title> (a Next.js app instead
                       has a next.config.ts that sets appOS's adapter, which packs dist/app.wbn on next build)
        index.html     the page, and Tailwind (`@import "tailwindcss"`), which styles the app
        main.tsx, tsconfig.json, .gitignore; public/manifest.webmanifest only where the
                       manifest is the lesson (Look before running, Your own frame)
  04-ai/
    README.md
    01-ai/           an example: a host and an app
      README.md
      app/             the appOS app, as above
      host/            the page that embeds it, a package of its own
        package.json   its scripts: dev, build, build:app (builds ../app and copies its dist/app.wbn into
                       public/apps/<slug>.wbn), preview, typecheck
        index.html     the host page, which src/main.tsx renders
        vite.config.ts the page's build; with api/, it also serves the backend under vite
        src/host.tsx   what embeds the app: a React component as default export (or host.ts exporting
                       mount(el), for a host without React). The gallery runs it too.
        src/main.tsx   renders the host into the page
        api/           optional: the backend, <route>.ts served at /api/<route>
        tsconfig.json, .gitignore, src/index.css
gallery/             the gallery site (Vite + React), its dev server routes and its Worker
  docs/              the Docs pages, after the examples in the sidebar: <nn>-<slug>.md each, then File format, then
                     each <nn>-<folder>/ as a folder of its own (01-spec/, 02-essays/)
  icons/apps/        the app icons a Docs page's ```dock block shows, named for the app (vs-code.png)
scripts/             build-apps, coverage, shots
tests/               every example in a real embed (Playwright)
```

Why folders rather than a field: the folders are the codebases, so what an example holds is what it is, and there is
nothing to keep in step.

In appOS's pnpm workspace, the gallery (this folder) and each example's app and host are packages of their own. The
examples are grouped by feature area, `examples/<nn>-<area>/<nn>-<slug>/`, and the sidebar is that tree: one folder
per area, each example a file in it. The numbers order areas and examples; the rest of an example's folder name is its
slug, unique across areas, in its URL (`#/hello`) and its bundle's (`/apps/hello.wbn`). `pnpm apps` runs each app's
own `build` and copies its `dist/app.wbn` into the gallery's `public/apps/` as `<slug>.wbn`. The gallery serves every
example's backend on one origin, so a route name (`/api/ai`) belongs to one example only; `pnpm test` checks.

An example opens on its App tab, the running app, in its own host page or, for an app alone, the gallery's. Beside it
is a Source tab per codebase, Source for an app alone, Host Source and App Source for a host and an app, each what a
fresh copy of that folder holds, as a tree beside the open file's code. A file in the URL (`#/ai/host/src/host.tsx`,
`#/hello/app/main.tsx`) opens its codebase's tab on that file. Each example's essential lines, the ones it teaches,
are highlighted, and its tabs open on the first file that has some; `gallery/essentials.ts` names them by their text,
so `pnpm test` fails when an edit removes or duplicates one. The trees are [`@pierre/trees`](https://trees.software)
and the code [`@pierre/diffs`](https://diffs.com)'s `File`, Pierre's Shiki-based viewer, light or dark with the page.

Each example's folder holds everything it uses, so it runs alone. An example that shows a host feature with another
example's app has a copy of that app (Asking for permission, The built-in dialog, Spend limit and Failing an AI call
have AI in an app's; Your own frame has Look before running's), and the AI examples' hosts each have the stand-in
model; `pnpm test` checks the copies match.

## Run one on its own

Copy an example's folder anywhere, set its `"workspace:*"` versions to npm's (as its Source tab in the gallery shows
them), then install each of its packages (`pnpm install` in `app/`, and in `host/` if it has one). A host and an app:

```sh
cd host
pnpm dev          # builds the app in ../app, copies its bundle into public/apps/, then serves the host page
pnpm build        # typechecks, builds the app, then the page into dist/
```

An app alone: `pnpm build` in `app/` writes its bundle, `dist/app.wbn`, for any site to serve and embed with
`<AppOSApp src>`; `pnpm dev` serves it as a plain site, outside appOS.


## Add an example

1. Pick one API idea, the way a person would learn it. If an existing example nearly covers it, extend that one.
2. Decide its kind: an app alone when the lesson is all in the app, a host and an app when it is in the page that
   embeds it.
3. Copy the example nearest to it into its feature area, `examples/<nn>-<area>/<nn>-<slug>/` (a new area is a folder
   with a README.md), and rename its packages (`appos-example-<slug>-app`, and `appos-example-<slug>-host` with the
   bundle's name, `/apps/<slug>.wbn`, in `host/package.json`'s `build:app` and `host/src/host.tsx`). Change its `README.md`, `app/` and `host/`. Copy what it needs from other examples, such as an
   app or `echo-model.ts`, rather than importing across folders; a copied app goes in `COPIES` in
   `scripts/examples.test.ts`.
4. Write it as you'd want people to copy it: no workarounds, no comments that restate the code. If the API makes
   that hard, keep the example honest and write the problem down for vetting.
5. Name its essential lines in `gallery/essentials.ts`: only the lines that teach the idea.
6. Add a test to `tests/examples.spec.ts` that does what the README says.
7. `pnpm install` (at the root), `pnpm apps <slug>`, look at it in `pnpm dev`, then `pnpm test` and `pnpm coverage`.
   If coverage went up, `pnpm coverage --update` and commit `coverage.json`.

## Checks

- `pnpm coverage`: the exports of `@assistant-ui/appos` and `@assistant-ui/appos-host` (each package's
  `public-exports.json`, which appOS's pre-push check keeps equal to what it exports) against what `examples/` imports.
  It fails when the examples use a different set than `coverage.json` lists: an export dropped, or a baseline left
  stale. appOS's pre-push hook (`scripts/pre-push.sh`) runs it, and `pnpm test`, on every push to main, so a change
  to either package that breaks an example's use of it doesn't land. `pnpm typecheck` (the gallery, then each app and
  host by its own tsconfig.json) is there to run by hand.
- `pnpm test:e2e`: every example, built and served as in production on its own port (10295), in Chromium, and light
  and dark in WebKit too. `BASE_URL=<url>` tests a gallery already running. On demand in CI
  (`gh workflow run examples-e2e.yml -R assistant-ui/appOS`, optionally `-f base_url=<url>`).
- `node scripts/shots.ts <dir> <base URL>`: screenshots of every example's App and Source tabs, desktop (Chromium) and
  phone (WebKit).

## Deploy

The gallery is a Cloudflare Worker with static assets (`wrangler.jsonc`, `appos-examples`), deployed with appOS on
every push to main: appOS's deploy (`scripts/deploy.mjs`, which its deploy runner runs) builds it with
`pnpm deploy:build` and puts it live with the sandbox and the cloud, since its examples embed on main's sandbox. By
hand: `pnpm deploy:build`, then `node scripts/deploy-worker.mjs apps/examples/wrangler.jsonc` from the repo's root.
The Worker answers each example's `/api/` routes (`gallery/worker.ts`); everything else is
`dist/`, which also serves the Docs pages' Markdown as it is at `/docs/<path>`, listed in `/docs/index.json` (Bakeoff's
runner copies them into its agents' kit). Optionally `wrangler secret put ANTHROPIC_API_KEY` for real AI answers.

The gallery as an appOS app (the App Store's "appOS examples", Mint store `assistant-ui`, app `examples`) is a deploy
of its own, by hand, and goes out with every deploy that changes what the page runs, such as a change to
`@assistant-ui/appos-host`: `pnpm build:app`, then with appOS's Mint CLI (`apps/mint/cli/mint.ts`) `mint deploy
apps/examples/dist-app/gallery.wbn --app examples` and `mint promote examples <deploy id>`. Installed copies keep running the build before until then: after
appOS moved app origins to 52-character labels, a gallery app built before appos-host 0.0.49 couldn't open its examples.
