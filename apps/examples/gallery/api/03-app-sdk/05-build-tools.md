# Pack, Vite and Next.js

The SDK has three ways to produce an unsigned `.wbn`. Pack a folder if you already have the finished web files. Use the Vite plugin or Next.js adapter if your project needs a build. To install the result in Alto, [sign it](#/distribute). For a website on the same origin, [embed it directly](#/embed-an-app).

## Pack a folder

Install `@alto-os/sdk` with npm. Put a finished page at `site/index.html` with its assets under `site/`.

```sh
npx alto-sdk pack site --out dist/app.wbn
```

`alto-sdk pack <dir> [--out <file>]` defaults to `dist/app.wbn`. Use one `[hash]` in the output name to include the first 12 hex characters of the bundle’s SHA-256 digest. Quote that path in your terminal.

From Node.js, save this beside `site/` and run `node pack.mjs`.

```js pack.mjs
import { pack } from "@alto-os/sdk/pack";

const result = await pack({
  dir: "site",
  out: "dist/app.[hash].wbn",
});
console.log(result.out, result.files, result.size);
```

**With `[hash]`, an unsigned app starts with empty storage after every change.** Its identity is its URL, so each new name is a new app. Use a stable name like `dist/app.wbn` if the app keeps data. A signed app keeps its identity under any name.

`pack` takes `PackOptions` with required `dir` and `out` strings. `PackResult` contains the absolute output path `out`, full hex `hash`, `size` in bytes, file count `files`, `manifest` when the packer generated one, and `notes`, the sentences about what was left out.

### What goes in

- `index.html` also serves `/`. Check the web app manifest it links, or provide `manifest.webmanifest` or `manifest.json`. With none, the packer adds a default manifest and reports the name. If your page doesn’t link its manifest, the packer adds the link to the page in the bundle. Your files stay as they are. Use your own [manifest](#/manifest) for permissions and files.
- The packer skips symlinks, the output bundle, the top-level `node_modules`, dotfiles apart from build metadata, and files and folders whose name says keys or secrets, such as `.env`, `*.pem`, `secrets.yaml` or `credentials.json`, whatever a `.gitignore` says. A file that holds a private key stays out too. That check is a net, not a promise: a key written in an unusual way goes through, so look at what you publish.
- What git ignores stays out of every folder: by the folder’s own `.gitignore` files, those above it in the repository, `.git/info/exclude` and your own ignore file. Without git, only the `.gitignore` files inside the folder count. An ignore file that your git config reaches through `[include]`, or names by a relative path, isn’t read. A folder that a rule above names, such as `dist`, is packed as a build’s output: the rules above it don’t count inside it.
- `pack()` returns what it left out as `notes`; `alto-sdk pack` prints them. The pack stops when a page’s script or stylesheet tag loads a file that was left out, and when a rule leaves out `index.html`. It also stops when `index.html` was built for a sub-path, such as `/repo/` on GitHub Pages, and names in `notes` any other script or stylesheet that a page loads and the bundle doesn’t have.
- A `package.json` in the input root marks a project. The packer also leaves out package metadata, lockfiles and nested dependency installations.
- The packer doesn’t bundle. If your page’s script imports a package by name, such as `@alto-os/sdk`, with no import map, the browser can’t load that script. The packer warns you. Build with the Vite plugin instead.
- Use a clean, dedicated input directory. Check the resulting app files before publishing. Configuration, test data or source maps under a build directory can be visible to everyone who gets the app.

[Try the plain HTML example](#/pack) or [look inside the bundle](#/file-format).

## Vite plugin

Import `alto` from `@alto-os/sdk/vite` in the Vite config. It returns a Vite plugin. This import is separate from the page SDK.

```js vite.config.mjs
import { defineConfig } from "vite";
import { alto } from "@alto-os/sdk/vite";

export default defineConfig({
  plugins: [alto({ out: "dist/counter.wbn" })],
});
```

`AltoPluginOptions` accepts the following fields.

| Field | Meaning |
| --- | --- |
| `out` | Output relative to the Vite root. Defaults to `app.wbn` inside `build.outDir`. Supports `[hash]`. |
| `manifest` | Defaults to `true`. The plugin links or generates a manifest when the page has none. With `false`, make sure the page links its own. |
| `views` | Experimental, unreleased. [JSON Schemas by page path](#/manifest/view-schemas) for the build to put in `alto.views`. |
| `server` | `{ main, routes }` for a [server module](#/backends/a-server-module-answers-routes). Use a source path relative to the project and 1–256 routes. |

`vite build` stages the web files in `node_modules/.alto/dist/`. Normally the output directory ends up containing the bundle alone. A build can empty that output directory first. Keep keys, feeds and previous releases somewhere else.

With `server`, the plugin adds a script to each HTML page before packing. For example, `public/help/index.html` can call the same routes as `index.html` as soon as it loads. The source files stay unchanged. Rebuild with SDK 0.0.16 or newer to include pages copied from `public/`.

The Vite plugin and the Next.js adapter always treat the build’s root `index.html` as a page, even if it starts with `<link>` or `<title>`. Start other pages with `<!doctype html>`, `<html>` or `<head>`. Both tools recognize the compact `<!doctypehtml>` too.

The Vite plugin adds the missing space in `<!doctypehtml>` at the start of any HTML entry, including `about.html` and `help/index.html`. This keeps the doctype ahead of Vite’s scripts and stylesheets. Only the root `index.html` gets an automatic manifest link.

HTML fragments stay unchanged. For example, a `public/part/row.html` containing `<li>partial</li>` goes into the bundle without a page script or manifest link.

If `alto.actors` names a worker source outside the built files, the plugin bundles it, then writes the new module path into the built manifest. A file copied as-is from `public/` must already be runnable. Compare the [single-module worker](#/live-files) with [a worker that imports Statewire](#/statewire).

## Next.js adapter

For Next.js 16.2 or newer, import `withAlto` from `@alto-os/sdk/next`. Call `withAlto(nextConfig, options?)` with your existing configuration. The module’s `default` export is the adapter object for Next itself.

```js next.config.mjs
import { withAlto } from "@alto-os/sdk/next";

export default withAlto({}, { out: "dist/temperature.wbn" });
```

`AltoNextOptions` accepts `out` (relative to the project, default `dist/app.wbn`) and `manifest` (default `true`). A custom output path can include `[hash]`. Run `next build`. The unpacked files appear in `<distDir>/alto/`. `next dev` runs the normal site.

Prerendered pages, prerendered `GET` responses with status 200 and public assets become bundle files. The build warns separately about pages, route handlers and metadata files with [time-based revalidation](#/nextjs-app/what-runs-where). Metadata routes must stay static. The build suggests making a handler dynamic only when Alto finds its source file.

Dynamic route handlers run in an **experimental** server module. [Test a route inside the packaged app](#/nextjs-app/test-the-route).

## Which command to run

| Task | Command |
| --- | --- |
| Pack existing web files with the SDK dependency | `npx alto-sdk pack site` |
| Use your project’s Vite plugin or Next adapter | `npm run build` with the matching build script |
| Rebuild and open in Alto as you edit | `alto dev .` with the [Alto CLI](#/cli) |
| Sign a build for other people | [`alto sign` or `alto publish`](#/distribute) |
