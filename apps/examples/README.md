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
imports the other's files. The host gets the app's bundle the way any site would, as a built file.

```
examples/
  01-packing/        a feature area: the sidebar's folders
    README.md        its title (the first "# " line) and one line on what it covers
    01-hello/        an example: an app alone
      README.md        title (the first "# " line) and what the example shows, rendered above it; a "## "
                       section after that (Notes) is for its readers here, not shown
      prompt.md        optional: what the agent that made it was asked (its Source tab)
      trajectory.atif.json  optional: that agent's run, as ATIF (its Source tab), which
                       `node scripts/trajectory.ts <session log> <area>/<example>` writes from a Claude Code log
      base.json        optional: what the agent started from (one of bases/, or a GitHub folder at a commit), and
                       the base's text of each file it changed, which `node scripts/base.ts <area>/<example>
                       bases/<name>` (or `<GitHub URL> <commit> [<folder>] [<ref>]`) writes; the Code tab then
                       highlights exactly what the agent changed
      app/             the appOS app, a package of its own
        package.json   its dependencies (appOS's packages from the workspace, "workspace:*"; its Code tab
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
bases/               the apps an example's agent starts from (react-vite/: React, Vite and TypeScript at their
                     smallest), plain folders outside the workspace, as anyone would copy them. appOS's repository
                     is private, so a Bakeoff run starts from one as a run that wrote it byte for byte (React and Vite's: Run 30)
gallery/             the gallery site (Vite + React), its dev server routes and its Worker
  docs/              the Docs pages, after the examples in the sidebar: <nn>-<slug>.md each, then File format, then
                     each <nn>-<folder>/ as a folder of its own (01-spec/, 02-essays/)
  icons/apps/        the app icons a Docs page's ```dock block shows, named for the app (vs-code.png)
scripts/             build-apps, coverage, shots, trajectory, base
tests/               every example in a real embed (Playwright)
```

Why folders rather than a field: the folders are the codebases, so what an example holds is what it is, and there is
nothing to keep in step.

In appOS's pnpm workspace, the gallery (this folder) and each example's app and host are packages of their own. The
examples are grouped by feature area, `examples/<nn>-<area>/<nn>-<slug>/`, and the sidebar is that tree: one folder
per area, each example a file in it. The numbers order areas and examples; the rest of an example's folder name is its
slug, unique across areas, in its URL (`#/hello`) and its bundle's (`/apps/hello.wbn`). `pnpm apps` runs each app's
own `build` and copies its `dist/app.wbn` into the gallery's `public/apps/` as `<slug>.wbn`. The gallery serves every
example's backend on one origin, so a route name (`/api/ai`) belongs to one example only.

An example opens on its App tab, the running app, in its own host page or, for an app alone, the gallery's. Beside it
is a Code tab per codebase, Code for an app alone, Host Code and App Code for a host and an app, each what a
fresh copy of that folder holds, as a tree beside the open file's code. A file in the URL (`#/ai/host/src/host.tsx`,
`#/hello/app/vite.config.ts`) opens its codebase's tab on that file. Each example's essential lines are highlighted,
and its tabs open on the first file that has some: for an example an agent made from a base (base.json), exactly the
lines it changed and the files it added; for the others, the lines it teaches, which `gallery/essentials.ts` names by
their text, so an edit can't move one onto another line. The trees are [`@pierre/trees`](https://trees.software)
and the code [`@pierre/diffs`](https://diffs.com)'s `File`, Pierre's Shiki-based viewer, light or dark with the page.
Last comes Source (`#/<slug>/source`), where the example came from, as a chat: the prompt it was made from as the
person's message, then the agent's turns under the model and effort it ran at, its words and its tool calls (shell
commands as lines after a terminal icon green or red by how they ended, folded by cmdfold; a click opens what came back), and
the run's totals at the end (`gallery/Transcript.tsx`, reading the run with atif-ui's ATIF reader); an example that
keeps neither says so. React and Vite keeps both: `bases/react-vite`, and a Bakeoff run that added appOS to it.

Each example's folder holds everything it uses, so it runs alone. An example that shows a host feature with another
example's app has a copy of that app (Asking for permission, The built-in dialog, Spend limit and Failing an AI call
have AI in an app's; Your own frame has Look before running's), and the AI examples' hosts each have the stand-in
model; a change to one goes to its copies too.

## Run one on its own

Copy an example's folder anywhere, set its `"workspace:*"` versions to npm's (as its Code tab in the gallery shows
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
   app or `echo-model.ts`, rather than importing across folders.
4. Write it as you'd want people to copy it: no workarounds, no comments that restate the code. If the API makes
   that hard, keep the example honest and write the problem down for vetting.
5. Name its essential lines in `gallery/essentials.ts`: only the lines that teach the idea. An example an agent made
   from a base keeps its `prompt.md`, `trajectory.atif.json` and `base.json` instead, and its highlights are what the
   agent changed.
6. `pnpm install` (at the root), `pnpm apps <slug>`, look at it in `pnpm dev` doing what its README says, then
   `pnpm coverage`.
   If coverage went up, `pnpm coverage --update` and commit `coverage.json`.

## Checks

- `pnpm coverage`: the exports of `@assistant-ui/appos` and `@assistant-ui/appos-host` (each package's
  `public-exports.json`, which appOS's pre-push check keeps equal to what it exports) against what `examples/` imports.
  It fails when the examples use a different set than `coverage.json` lists: an export dropped, or a baseline left
  stale. appOS's pre-push hook (`scripts/pre-push.sh`) runs it on every push to main, so a change
  to either package that breaks an example's use of it doesn't land. `pnpm typecheck` (the gallery, then each app and
  host by its own tsconfig.json) is there to run by hand.
- `node scripts/shots.ts <dir> <base URL>`: screenshots of every example's App and Code tabs, desktop (Chromium) and
  phone (WebKit).

## Deploy

The gallery ships as an appOS app: the App Store's "appOS examples" (Mint store `assistant-ui`, app `examples`), opened
at https://appos.assistant-ui.workers.dev/a/did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples (a page
at `#/<slug>`, such as `#/agents`). It is deployed by hand, and goes out with every deploy that changes what the page
runs, such as a change to `@assistant-ui/appos-host`: `pnpm build:app`, then with appOS's Mint CLI
(`apps/mint/cli/mint.ts`) `mint deploy apps/examples/dist-app/gallery.wbn --app examples` and `mint promote examples
<deploy id>`. Installed copies keep running the build before until then: after appOS moved app origins to 52-character
labels, a gallery app built before appos-host 0.0.49 couldn't open its examples. Bakeoff's runner copies the Docs
pages' Markdown (`gallery/docs/`) into its agents' kit from its own build.
