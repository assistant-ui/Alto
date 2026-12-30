# Alto examples

Try a small app, find the code that makes it work, then build your own copy.
Start with [a React counter](https://alto-os.com/docs/hello) or [a site that supplies an AI service](https://alto-os.com/docs/ai).
**Download project** includes the app, its site if it has one, and a README with the commands to run it.

- The app uses [`@alto-os/sdk`](https://www.npmjs.com/package/@alto-os/sdk) to call Alto and build a bundle with Vite, Next.js or `pack()`.
- The site uses [`@alto-os/shell`](https://www.npmjs.com/package/@alto-os/shell) to embed the app with `<AltoApp>` or `embedApp` and provide services.

Inside this repository, the examples and gallery use both packages from the workspace. The gallery’s Code tab
and the ZIPs in [Alto docs](https://alto-os.com/docs) use the npm versions listed in
[`gallery/published.ts`](gallery/published.ts). A new version can land on main before npm makes it available.

Before updating the downloads, check that the release appears in `npm view @alto-os/shell versions` or
`npm view @alto-os/sdk versions`. Update `gallery/published.ts` and run `pnpm explore:build` at the repository root.
Unzip a project from `workers/dashboard/dist/explore/docs/projects/` outside the workspace and follow its
README to test the install and build before landing the change.

## Edit the docs

Run `pnpm dev` at the repository root and open [localhost:10031/docs](http://localhost:10031/docs). Keep the page you’re writing open as you edit.

- The website and Examples app share Markdown in [`gallery/docs`](gallery/docs) and [`gallery/api`](gallery/api). Name an article `NN-slug.md` and start with one `# Title`. A slug is the public URL. Keep existing slugs and linked headings stable.
- For a guide, put its slug in the reading order in [`gallery/doc-pages.ts`](gallery/doc-pages.ts). API pages use folder order. Link to an article in the same tree with its relative Markdown path. Across trees, use a route like `#/app-sdk` or `#/app-sdk/startup-and-version`. The site generates links for HTML and downloadable Markdown.
- When a first visit to Alto looks different, change what describes it too: the first lines of the repository’s [README](../../README.md), `01-what-is-alto.md`, `01-start-here`, `02-projects/00-stickies.md` and the pictures and their places in [`gallery/tour.tsx`](gallery/tour.tsx). When a button gets another name or place, search `gallery/docs` and that README for the old one.
- If you change a code block with a filename, check [the starter projects](../../workers/dashboard/explore/starters.ts). The ZIP uses that code verbatim. Keep working examples complete and check them outside the workspace against the packages on npm.
- Run `pnpm explore:build`, `pnpm -C apps/examples build` and `pnpm -C apps/examples api-coverage` at the root. Check the article in the browser, including narrow screens, and its Markdown at `/explore/docs/slug.md`. The generated files are in `workers/dashboard/dist/explore/`.

`pnpm explore:build` uses Farm.js and the `@farming-labs/farmjs` adapter for `@farming-labs/docs` to render
the index and each article as HTML. You can read and scroll that page while the controls load.
The reader reuses the first article, fetches chapters when you open other articles or search,
and leaves the app directory until you visit Explore.
Keep editing the shared Markdown. Vite serves your changes during development.

The [public docs](https://alto-os.com/docs) ship with the dashboard. [Publishing the separate gallery app](#deploy) is a different release.

## Why

The examples drive Alto's API design. Each one is written the way we'd want people to write Alto apps. Reading
them is how we find what's awkward: a cast an app shouldn't need, a type that can't be named, two ways to do one
thing. The next step is vetting each example's source and turning what it shows into API changes in Alto. A
problem an example exposes goes to that review; the example shows the API as it is, not a workaround.

Coverage keeps the examples honest about breadth: `pnpm coverage` lists which of the packages' public exports no
example uses yet.

## Run it

```sh
pnpm install      # at the repo's root: the gallery and every example are packages of Alto's workspace
cd apps/examples
pnpm dev          # packs every example's app, then serves the gallery on http://127.0.0.1:10195
```

The website loads each app in Alto’s hosted sandbox, so you need a network connection.
Vite reloads the gallery when you edit it. To rebuild an example’s app, run `pnpm apps <slug>` and refresh.

### Try the installed gallery

Run `pnpm build:app` here to create `dist-app/gallery.wbn`. [Sign your test build](https://alto-os.com/docs/distribute)
and open it in Alto with **App file**. Articles, source, screenshots, project ZIPs and the sample timetable
travel in the bundle. Once the gallery opens, you can disconnect and still read a new article or save a project.

In Alto, each nested app has its own storage. Requests to `/api/<route>` go to the gallery’s
[app server](gallery/app-server.ts). For example, you can test Error reports inside Alto.

The outer site decides which AI service to use, who grants access and how to count spending.
The installed gallery opens the **AI** and **Permissions and spend** examples on **Get project**.
Run the downloaded site to try its model, permission dialog or budget. **AI through your backend**
can make a paid request when you supply `ANTHROPIC_API_KEY` on the server. With no key it demonstrates
the `unavailable` response.

## Layout

An example is one of two kinds, told by which folders it has:

- **An app alone** (`app/` only): the Alto app is the whole lesson. The gallery is its shell, with
  `<AltoApp src="/apps/<slug>.wbn" />`. The Packing examples are this kind.
- **A site and an app** (`host/` and `app/`): the lesson is in the page that embeds the app (services, permissions,
  its own frame…), so the example has that page too. Every other example is this kind.

Either way the app is its own package, and so is the site: each has its own package.json, build and entry, and neither
imports the other's files. The site gets the app's bundle the way any other would, as a built file.

```
examples/
  01-packing/        a feature area: the sidebar's folders
    README.md        its title (the first "# " line) and one line on what it covers
    01-hello/        an example: an app alone
      README.md        title (the first "# " line) and what the example shows, rendered above it; a "## "
                       section after that (Notes) is for its readers here, not shown
      prompt.md        optional: what the agent that made it was asked (its Agent run tab)
      trajectory.json  optional: that agent's run, as a trajectory (its Agent run tab), which
                       `node scripts/trajectory.ts <session log> <area>/<example>` writes from a Claude Code log
      base.json        optional: what the agent started from (one of bases/, or a GitHub folder at a commit), and
                       the base's text of each file it changed, which `node scripts/base.ts <area>/<example>
                       bases/<name>` (or `<GitHub URL> <commit> [<folder>] [<ref>]`) writes; the Code tab then
                       highlights exactly what the agent changed
      app/             the Alto app, a package of its own
        package.json   its dependencies (Alto's packages from the workspace, "workspace:*"; its Code tab
                       shows the tested npm versions), and its scripts: dev, build, typecheck
                       (Without a bundler has only build)
        vite.config.ts alto() packs what vite build writes into dist/app.wbn, so dist/ holds the bundle
                       alone, and gives the page a manifest named for its <title> (a Next.js app instead
                       has a next.config.ts that sets Alto's adapter, which packs dist/app.wbn on next build)
        index.html     the page, and Tailwind (`@import "tailwindcss"`), which styles the app
        main.tsx, tsconfig.json, .gitignore; public/manifest.webmanifest only where the
                       manifest is the lesson (Look before running, Your own frame)
  04-ai/
    README.md
    01-ai/           an example: a site and an app
      README.md
      app/             the Alto app, as above
      host/            the page that embeds it, a package of its own
        package.json   its scripts: dev, build, build:app (builds ../app and copies its dist/app.wbn into
                       public/apps/<slug>.wbn), preview, typecheck
        index.html     the site's page, which src/main.tsx renders
        vite.config.ts the page's build; with api/, it also serves the backend under vite
        src/host.tsx   what embeds the app: a React component as default export (or host.ts exporting
                       mount(el), for a site without React). The gallery runs it too.
        src/main.tsx   renders the site into the page
        api/           optional: the backend, <route>.ts served at /api/<route>
        tsconfig.json, .gitignore, src/index.css
bases/               the apps an example's agent starts from: react-vite/ (React, Vite and TypeScript at their
                     smallest), next/ (a Next.js App Router app at its smallest) and static/ (a page with no build),
                     plain folders outside the workspace, as anyone would copy them. Alto's repository was
                     private at first, so a Bakeoff run starts from a run that wrote one byte for byte (React and Vite's: Run 55;
                     A Next.js app's: Run 56; Without a bundler's: Run 59). A base's bakeoff.json names its setup,
                     the commands Bakeoff runs in it before the agent starts ({ "setup": ["pnpm install
                     --frozen-lockfile"] }: from its committed pnpm-lock.yaml, its package.json naming pnpm); static/
                     has none, as it has nothing to install
gallery/             the gallery site (Vite + React), its dev server routes and its Worker
  docs/              guides and tutorials, with screenshots in screens/ and gallery-only notes in 02-essays/
  api/               package, CLI and platform reference, checked by pnpm api-coverage
  icons/apps/        the app icons a Docs page's ```dock block shows, named for the app (vs-code.png)
scripts/             build-apps, coverage, api-coverage, shots, trajectory, base
```

Why folders rather than a field: the folders are the codebases, so what an example holds is what it is, and there is
nothing to keep in step.

In Alto's pnpm workspace, the gallery (this folder) and each example's app and site are packages of their own. The
examples are grouped by feature area, `examples/<nn>-<area>/<nn>-<slug>/`, and the sidebar is that tree: one folder
per area, each example a file in it. The numbers order areas and examples; the rest of an example's folder name is its
slug, unique across areas, in its URL (`#/hello`) and its bundle's (`/apps/hello.wbn`). `pnpm apps` runs each app's
own `build` and copies its `dist/app.wbn` into the gallery's `public/apps/` as `<slug>.wbn`. The gallery serves every
example's backend on one origin, so a route name (`/api/ai`) belongs to one example only.

### Move between an example and its files

- **App** runs the example. Switch to the code and back to keep what you’ve entered.
- **Code** opens the file used in the [public example](https://alto-os.com/docs/hello).
  Examples with a site have separate **Site code** and **App code** tabs.
  Link to a file with `#/hello/app/vite.config.ts` or `#/ai/host/src/host.tsx`.
  Each tab remembers its selected file. **Copy** copies the whole file.
- **Get project** (`#/hello/project`) has the same ZIP, commands and checks as the website.
  [published.ts](gallery/published.ts) picks the files to highlight and the npm versions.
  The archive builder in [projects.ts](../../workers/dashboard/explore/projects.ts) lists the files that ship.
- **Agent run** (`#/hello/source`) appears when an example includes its prompt or a record of the run.
  Open a tool call to see its result. [transcript.tsx](gallery/transcript.tsx) renders the conversation.

In Code, a dot marks a file with highlighted lines. For an example with `base.json`, the highlights
show what the agent changed. For the others, [essentials.ts](gallery/essentials.ts) identifies the lines
by their contents. The file tree and code viewer use [Trees](https://trees.software) and [Diffs](https://diffs.com).

Each example's folder holds everything it uses, so it runs alone. An example that shows a site feature with another
example's app has a copy of that app (Asking for permission, The built-in dialog, Spend limit and Failing an AI call
have AI in an app's; Your own frame has Look before running's), and the AI examples' hosts each have the stand-in
model; a change to one goes to its copies too.

## Run one on its own

For a standalone copy, choose **Get project** in the gallery, then **Download project**. Unzip it and follow its README.

If you're working from a checkout, copy the example’s folder and set its `"workspace:*"` versions to npm's (as its Code tab in the gallery shows
them), then install each of its packages (`pnpm install` in `app/`, and in `host/` if it has one). A site and an app:

```sh
cd host
pnpm dev          # builds the app in ../app, copies its bundle into public/apps/, then serves the site
pnpm build        # typechecks, builds the app, then the page into dist/
```

An app alone: `pnpm build` in `app/` writes its bundle, `dist/app.wbn`, for any site to serve and embed with
`<AltoApp src>`. `pnpm dev`, where the app has one, serves it as a plain site, outside Alto.


## Add an example

1. Pick one API idea, the way a person would learn it. If an existing example nearly covers it, extend that one.
2. Decide its kind: an app alone when the lesson is all in the app, a site and an app when it is in the page that
   embeds it.
3. Copy the example nearest to it into its feature area, `examples/<nn>-<area>/<nn>-<slug>/` (a new area is a folder
   with a README.md), and rename its packages (`alto-example-<slug>-app`, and `alto-example-<slug>-host` with the
   bundle's name, `/apps/<slug>.wbn`, in `host/package.json`'s `build:app` and `host/src/host.tsx`). Change its `README.md`, `app/` and `host/`. Copy what it needs from other examples, such as an
   app or `echo-model.ts`, rather than importing across folders.
4. Write it as you'd want people to copy it: no workarounds, no comments that restate the code. If the API makes
   that hard, keep the example honest and write the problem down for vetting.
5. Name its essential lines in `gallery/essentials.ts`: only the lines that teach the idea. An example an agent made
   from a base keeps its `prompt.md`, `trajectory.json` and `base.json` instead, and its highlights are what the
   agent changed.
6. `pnpm install` (at the root), `pnpm apps <slug>`, look at it in `pnpm dev` doing what its README says, then
   `pnpm coverage`.
   If coverage went up, `pnpm coverage --update` and commit `coverage.json`.

## Checks

- `pnpm coverage`: the exports of `@alto-os/sdk` and `@alto-os/shell` (each package's
  `public-exports.json`, which Alto's pre-push check keeps equal to what it exports) against what `examples/` imports.
  It fails when the examples use a different set than `coverage.json` lists: an export dropped, or a baseline left
  stale. Alto's pre-push hook (`scripts/pre-push.sh`) runs it on every push to main, so a change
  to either package that breaks an example's use of it doesn't land. `pnpm typecheck` (the gallery, then each app and
  host by its own tsconfig.json) is there to run by hand.
- `pnpm api-coverage` (or `--json`): verifies `gallery/api/` against the live codebase (Frame Protocol wire messages
  and `/__alto/*` endpoints, plus `> **Sources:**` file citations), checks that Alto's code outside this app links
  only to its pages (`#/<slug>`) and cites only its files that are there, and reports coverage across Alto's four API
  surfaces. Alto's pre-push check runs the links on every push (`--push <from> <to>`), and names what the reference
  lacks when a push touches the protocol's code or its two pages: a note, which stops no push.
- `node scripts/shots.ts <dir> <base URL>`: screenshots of every example's App and Code tabs, desktop (Chromium) and
  phone (WebKit).
- `node scripts/guide-shots.ts`: the guides' pictures of Home, a first board, Library and the project folder, wide and
  on a phone, from this checkout's Alto with made-up people and files, and the tours' places on them
  (`gallery/tour-boxes.json`). Look at each one before you commit it.

## Deploy

[Alto examples](https://alto-os.com/a/did:web:alto-os.com:apps:examples) has its own signed release.
Append `#/what-is-alto` to open a guide. Check `#/hello/project` against your new build before release.
Publishing the dashboard updates [the website](https://alto-os.com/docs). A change to the installed
gallery, including its guides or package versions, needs an app release too.

To build the app and compare it with the App Store without publishing, run this from the repository root.

```sh
pnpm app publish examples --check --did did:web:alto-os.com:apps:examples
```

Wait for the host to commit the [app’s identity change](../../workers/dashboard/app-moves.ts)
before putting the new DID in [manifest.json](manifest.json). Once the manifest names the committed DID,
land the changes on main and use the [first-party release process](../../scripts/app-publish.mjs).
Verify the released version by opening the app link and downloading a project.

Bakeoff’s runner takes its own copy of `gallery/docs/` when it builds.
