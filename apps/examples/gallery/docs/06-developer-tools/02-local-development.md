# Run your app locally

Build a small web app with Vite, then open it in Alto with live rebuilds. You’ll get a reading-time calculator that works without a cloud account. You need Node.js 22.18 or newer, npm and the [Alto CLI](01-cli.md#install).

For a head start, choose **Download project**, unzip it and run `npm install` in the folder with `package.json`. Then [try it in Alto](#try-it-in-alto). To make the project yourself, start below.

Already built something in the browser? [Start from an Alto draft](#start-from-an-alto-draft).

## Create a project

In an empty working directory, run these commands in a terminal on macOS or Linux.

```sh
mkdir reading-time
cd reading-time
npm init -y
npm install @alto-os/sdk
npm install -D vite@8
npm pkg set scripts.build="vite build"
```

Save this as `index.html`.

```html index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Reading time</title>
    <style>
      body { font: 1rem/1.45 system-ui; margin: auto; max-width: 32rem; padding: 1rem; }
      header { display: flex; align-items: baseline; justify-content: space-between; }
      h1 { font-size: 1.2rem; margin: 0 0 1rem; }
      textarea, button { font: inherit; padding: .5rem .75rem; border-radius: .5rem; }
      textarea { box-sizing: border-box; width: 100%; margin: .4rem 0; }
      button { color: Canvas; background: CanvasText; border: 0; min-height: 44px; }
      button:disabled { opacity: .5; }
      output { display: block; font-weight: 600; }
    </style>
  </head>
  <body>
    <main>
      <header><h1>Reading time</h1><small id="version"></small></header>
      <label for="copy">Paste a draft</label>
      <textarea id="copy" rows="4"></textarea>
      <output for="copy">0 words · 0 min</output>
    </main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

Create `main.js` beside it.

```js main.js
import { alto } from "@alto-os/sdk";

const field = document.querySelector("#copy");
const result = document.querySelector("output");

function measure() {
  const words = field.value.match(/\S+/g)?.length ?? 0;
  const minutes = Math.ceil(words / 220);
  result.value = words + (words === 1 ? " word" : " words") +
    " · " + minutes + " min";
}

field.addEventListener("input", measure);
measure();

if (window.parent !== window) {
  alto.ready().then(({ version }) => {
    document.querySelector("#version").textContent = "Version " + version;
  }).catch(console.error);
}
```

The calculator runs entirely in the page. In Alto, `ready()` also asks the surrounding shell for the app’s version. A project without a version shows `0`. Keeping the calculator independent of that call makes it easy to check in a plain browser.

## Build the bundle

Create `vite.config.mjs`.

```js vite.config.mjs
import { defineConfig } from "vite";
import { alto } from "@alto-os/sdk/vite";

export default defineConfig({
  plugins: [alto()],
});
```

```sh
npm run build
```

You should have `dist/app.wbn`. The plugin adds a web app manifest using the page title when you haven’t supplied one. It stages the web files in `node_modules/.alto/dist`. The output in `dist` is the **bundle**, so use `npx vite` for a plain browser preview.

## Try it in Alto

From the project folder, run the following command and keep the terminal open.

```sh
alto dev .
```

Open the link the CLI prints on the same computer. If your browser asks whether Alto can reach the local network, allow it for this test. In Safari, choose **Connect to alto dev** if prompted and allow the small window to open. Keep the link private.

Type *Pack the blue mug*. Expect **4 words · 1 min** and a version line. Change `220` to `2` in `main.js`, save, wait for the new build and type the same words again. You should see **4 words · 2 min**. Restore `220` when you’re done.

Stop the development server with Ctrl+C. This preview doesn’t install an app on Home. Your source files stay in the project folder.

## Start from an Alto draft

For a plain HTML app like [Pocket tally](../05-building-apps/01-build-in-alto.md), you only need the [CLI](01-cli.md#install) and your editor. Skip the Vite setup.

1. In the draft, choose **Show code → Download zip**. Unzip it and open the folder containing `index.html` in your editor.
2. Put `manifest.webmanifest` beside `index.html` and link it in `<head>`. Use the [minimal manifest and link](../07-app-development/01-manifest.md#a-minimal-manifest) with your own app’s name. If you already have a manifest, keep its settings.
3. Run `alto dev .` in that folder and [open the preview](#try-it-in-alto). Test a change. For the tally, change the button to *Add two* and `points + 1` to `points + 2`.

**The ZIP has the code, not the key the browser signs with.** You can [save that release key](../02-apps-and-files/06-send-an-app.md#update-from-another-computer) to go on in Alto in another browser, but the CLI can’t sign with it. [Choose a release identity](03-distribute.md#choose-an-identity) and use it for every version you send. If someone else will sign future versions, a domain lets you change keys.

Already sent the browser version? Keep updating it from the [original draft](../02-apps-and-files/06-send-an-app.md#send-a-later-change) in that browser. A CLI release installs separately. [Plan how to move people’s data](03-distribute.md#if-you-already-shipped).

## Use an existing project

- **Vite.** Add `alto()` to your current plugins. Set `alto({ out: "dist/reader.wbn" })` for another output name. Keep the bundle outside any directory you’ll pack again.
- **Plain HTML or another bundler.** Run `npx alto-sdk pack site --out dist/app.wbn` with the SDK installed. Replace `site` with the folder containing the built `index.html`. If that was built for a sub-path, such as `/repo/` on GitHub Pages, build it with `/` as its base path first.
- **Next.js.** Use the [Next.js adapter](04-nextjs-app.md) for a project that builds pages and route handlers.

## If the preview won’t open

- **Open the link alto dev printed.** Use the full link from this folder’s process. A bare `/dev/run` address can’t find your build. Try `alto dev . --no-open` to choose the browser yourself.
- **A new build failed.** The last good one can stay on screen. Look at the terminal, fix the first error and save again.
- **It runs in Vite but not Alto.** Check that the bundle has all the files it needs. Imports have to work from the app’s own origin. [Debug the app](05-debug-an-app.md).

Next, [give the app an explicit manifest](../07-app-development/01-manifest.md), [embed it in a site](../03-embed-an-app.md) or [sign a release](03-distribute.md).
