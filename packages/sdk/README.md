# @alto-os/sdk

Build an Alto app from a web page. You can ship it as one file (`.wbn`), open it in Alto and give each document its own backend. Use [`@alto-os/shell`](https://alto-os.com/docs/embed-an-app) on a website that **runs** the app.

[Build your first app](https://alto-os.com/docs/build-an-app) · [App SDK reference](https://alto-os.com/docs/app-sdk) · [Examples and Markdown for agents](https://alto-os.com/llms.txt)

## Try it with Vite

Make a word counter. You need Node.js 22.18 or newer and npm. No account or API key required.

```sh
mkdir word-count
cd word-count
npm init -y
npm install @alto-os/sdk
npm install -D vite@8
npm pkg set scripts.build="vite build"
```

Create `index.html`.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Word count</title>
  </head>
  <body>
    <label for="draft">Draft</label>
    <textarea id="draft"></textarea>
    <p>Words: <output for="draft">0</output></p>
    <small></small>
    <script type="module">
      import { alto } from "@alto-os/sdk";

      const draft = document.querySelector("#draft");
      draft.oninput = () => {
        document.querySelector("output").value = draft.value.match(/\S+/g)?.length ?? 0;
      };
      if (window.parent !== window) {
        const { version } = await alto.ready();
        document.querySelector("small").textContent = "Version " + version;
      }
    </script>
  </body>
</html>
```

Save `vite.config.mjs` next to it.

```js
import { alto } from "@alto-os/sdk/vite";

export default { plugins: [alto()] };
```

```sh
npm run build
```

Look for **`dist/app.wbn`**. The plugin supplies a default [web app manifest](https://alto-os.com/docs/manifest) and packs the page with the SDK.

- **Try the counter.** Run `npx vite` and open its local URL. Enter *Pack the blue mug*. Expect **Words: 4**. Press Ctrl+C in the terminal to stop Vite.
- **Try the same page in Alto.** [Install the Alto CLI](https://alto-os.com/docs/cli#install), run `alto dev .` here and keep the terminal open. You should also see **Version 0**. That’s the default version the page gets from its host. Edit the page and save to rebuild. [How local development works](https://alto-os.com/docs/local-development).
- **Send it to someone.** [Sign the bundle](https://alto-os.com/docs/distribute) for Alto, or [serve the unsigned bundle from your own website](https://alto-os.com/docs/embed-an-app#4-show-it).

## Where does the text go?

The counter forgets the draft on reload. For work someone needs to keep, [open or create a file](https://alto-os.com/docs/sdk#choose-how-to-open-a-file). For collaboration, give each file a [LiveWorker](https://alto-os.com/docs/live-files). Check the caller’s role there before writing. Browser storage can disappear or belong to another copy of the app.

Use `await alto.liveWorkers.create("Board", { title: "Launch plan" })` to suggest a file name when creating a LiveWorker. The second argument is optional and experimental. Alto numbers duplicate names. Older shells and hosts may ignore the title.

The app and all its bundled code are readable by anyone with the bundle. Keep secrets on the server. [Choose a backend](https://alto-os.com/docs/backends).

## Pick the import

| Import | What it does |
| --- | --- |
| [`@alto-os/sdk`](https://alto-os.com/docs/app-sdk) | The page’s `alto` object. Work with files, ask for permissions and use services the host offers. |
| [`@alto-os/sdk/vite`](https://alto-os.com/docs/build-tools#vite-plugin) | Build the page and its workers into one bundle. |
| [`@alto-os/sdk/next`](https://alto-os.com/docs/nextjs-app) | Build an app with Next.js and supported route handlers. |
| [`@alto-os/sdk/pack`](https://alto-os.com/docs/build-tools#pack-a-folder) | Pack a finished web folder from Node. In a terminal, run `npx alto-sdk pack site --out dist/app.wbn`. |
| [`@alto-os/sdk/statewire`](https://alto-os.com/docs/statewire) | Keep open views of the same file in sync. Install `statewire` 0.38.16 or 0.39 alongside the SDK. |

## Add a feature

- [Ask a model to suggest a title](https://alto-os.com/docs/ai-and-permissions). Declare `"ai"` in `alto.apis`. Let the person start the request and handle a refusal.
- [Give a file tools for agents](https://alto-os.com/docs/mcp) and [get an answer from a session](https://alto-os.com/docs/agent-results).
- [Call another file](https://alto-os.com/docs/liveworker-runtime#call-another-file) or [connect to another service](https://alto-os.com/docs/connections).
- [Debug a failing app](https://alto-os.com/docs/debug-an-app) or [ship an update](https://alto-os.com/docs/release-channels).

This package was formerly `@assistant-ui/appos`.
