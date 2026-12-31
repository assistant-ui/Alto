# Save a shared counter in a file

Make a counter for a small event. Two people can count arrivals at different doors. A third person can check the total without changing it.

Each event is a **file**. Each hosted file runs a **LiveWorker**, a small backend with its own SQLite database. This version reads the latest count when you open the file, add a guest or press **Refresh**. For [two doors that update together](../02-web-apps-as-files.md#two-doors-one-file), add [Statewire](04-statewire.md) next.

You can build the bundle without an account. To keep and share an actual counter, you’ll need [a signed-in Alto account](../01-start-here/02-sign-in.md) with a host that runs LiveWorkers. Start with test data. For an app people can use before signing in, [move a device file into an account](11-move-a-file.md).

For the complete version, choose **Download project**, unzip it, run `npm install` in its folder and [build the app](#build-and-try-it). The rest of this guide walks through each file.

## Create the project

With Node.js 22.18 or later, npm and the [Alto CLI](../06-developer-tools/01-cli.md), use an empty working directory.

```sh
mkdir arrivals
cd arrivals
npm init -y
npm install @alto-os/sdk
npm install -D vite@8
npm pkg set scripts.build="vite build"
mkdir public
```

Save `vite.config.mjs`.

```js vite.config.mjs
import { defineConfig } from "vite";
import { alto } from "@alto-os/sdk/vite";

export default defineConfig({ plugins: [alto()] });
```

In `public/manifest.webmanifest`, name the exported class and its file in the bundle. Put the worker in `public` so Vite copies this standalone module unchanged.

```json public/manifest.webmanifest
{
  "name": "Arrivals",
  "description": "Count guests at an event.",
  "version": "1.0.0",
  "start_url": "/",
  "alto": {
    "extension": "arrivals",
    "apis": ["files"],
    "actors": { "Counter": { "main": "counter.js" } }
  }
}
```

## Store one row per arrival

Create `public/counter.js`. The host supplies `cloudflare:workers`. The browser never imports this file.

```js public/counter.js
import { DurableObject } from "cloudflare:workers";

export class Counter extends DurableObject {
  async fetch(request) {
    const role = this.env.alto.caller()?.role;
    const write = role === "owner" || role === "editor";
    if (!write && role !== "viewer") {
      return new Response("No access", { status: 403 });
    }
    if (new URL(request.url).pathname !== "/count") {
      return new Response("Not found", { status: 404 });
    }

    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE IF NOT EXISTS arrivals (id TEXT PRIMARY KEY)");

    if (request.method === "POST") {
      if (!write) return new Response("View only", { status: 403 });
      const id = await request.text();
      if (!/^[a-f0-9-]{36}$/.test(id)) {
        return new Response("Invalid arrival ID", { status: 400 });
      }
      sql.exec("INSERT OR IGNORE INTO arrivals (id) VALUES (?)", id);
    } else if (request.method !== "GET") {
      return new Response("Use GET or POST", { status: 405 });
    }

    return Response.json(sql.exec("SELECT COUNT(*) AS total FROM arrivals").one());
  }
}
```

Three things matter here.

- **The host identifies the caller.** The button can be hidden for viewers. The worker must still check each write because roles can change and other clients can call it.
- **A page may only show the file.** A card in Library, a preview or another app ([`alto.embedFile`](#/app-sdk/embed-a-page-or-file)) draws the file without the person opening it, and [`alto.onSelection`](#/app-sdk/selection-and-context) fires there. Don’t list the person as present from such a page, and don’t mark anything as read or opened. Its calls run as a viewer’s and only read: `GET` and `HEAD` to your server, to the person’s connections and to your other files.
- **Each click gets an ID.** If a response is lost, sending the same ID again leaves the total unchanged. Two doors can add different arrivals at the same time. Neither overwrites the other’s count.

For [calling methods, storing attachments or scheduling work](#/liveworker-runtime), see the LiveWorker runtime.

## Open the right file

Save `index.html` in the project root.

```html index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <title>Arrivals</title>
  </head>
  <body>
    <main>
      <h1>Guests <output>…</output></h1>
      <button id="add" hidden>Add guest</button>
      <button id="refresh" disabled>Refresh</button>
      <p role="status">Opening…</p>
    </main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

Save `main.js` beside it. Use the current file if the shell gave you one. When there’s no file, ask the person to open or make one. A device-only file has no worker yet. Don’t silently create a second file in its place.

<details class="doc-source">
<summary>Open a file and count guests · main.js</summary>

```js main.js
import { alto } from "@alto-os/sdk";

const add = document.querySelector("#add");
const refresh = document.querySelector("#refresh");
const total = document.querySelector("output");
const note = document.querySelector('[role="status"]');

async function start() {
  const file = await alto.liveFile();
  const id = file
    ? file.actor
    : (await alto.files.open({ kind: "Counter" }))?.ids[0];

  if (!id) {
    note.textContent = "Open a hosted Arrivals file to count guests.";
    return;
  }

  const worker = await alto.liveWorkers.open(id);
  const canAdd = worker.roles.some(r => r === "owner" || r === "editor");
  const key = "arrivals:pending:" + worker.id;
  let pending = canAdd ? sessionStorage.getItem(key) : null;
  add.hidden = !canAdd;

  async function sync(increment) {
    add.disabled = refresh.disabled = true;
    note.textContent = "Checking…";
    try {
      if (increment) {
        pending ??= crypto.randomUUID();
        sessionStorage.setItem(key, pending);
      }
      const options = increment ? { method: "POST", body: pending } : {};
      const response = await worker.fetch("/count", options);
      if (!response.ok) throw new Error("HTTP " + response.status);
      total.value = String((await response.json()).total);
      if (increment) {
        sessionStorage.removeItem(key);
        pending = null;
      }
      note.textContent = pending ? "An arrival is unconfirmed." :
        canAdd ? "Up to date as of this check." : "View only.";
    } catch (error) {
      note.textContent = "Could not confirm the count. " + error.message;
    } finally {
      add.textContent = pending ? "Retry last guest" : "Add guest";
      add.disabled = refresh.disabled = false;
    }
  }

  add.onclick = () => sync(true);
  refresh.onclick = () => sync(false);
  await sync(false);
}

start().catch(error => {
  note.textContent = "Could not open the file. " + error.message;
});
```

</details>

## Build and try it

```sh
npm run build
alto dev .
```

Check for `dist/app.wbn`. Open the development link on this computer. **The CLI rebuilds the app. Your file host runs the worker.** You can check the build without signing in. To use Alto cloud, sign in to Alto and return to the development link.

1. In **Open in Arrivals**, choose **New…**. Name the file *Festival* and choose **Create**. Add two guests.
2. Reload the preview and open *Festival* again. Expect **2**. Make a second file, *Practice*. Expect **0**.
3. In `public/counter.js`, change `COUNT(*) AS total` to `COUNT(*) || ' guests' AS total` and save. The CLI signs each new build with the folder’s development key and reloads the preview. Choose *Festival* again. Look for **2 guests**. Undo the change when you’re done.

Use test files. A build with a backend can be [uploaded to your host](../01-start-here/05-accounts.md#see-what-takes-up-space). You don’t need to sign and install every edit yourself.

## Try two roles

For a test from Home, stop the preview with Ctrl+C. Sign the bundle with a [new key](../06-developer-tools/03-distribute.md#choose-an-identity). Run these commands in the project folder. If you’re testing the Statewire version, use `arrivals-sync` instead of `arrivals-test` throughout.

```sh
mkdir -p "$HOME/.alto-keys"
alto keygen "$HOME/.alto-keys/arrivals-test.key"
alto sign . --key "$HOME/.alto-keys/arrivals-test.key" --build 1 --out ../arrivals-test.wbn
```

In Alto, right-click an empty part of Home and choose **App file…**. Select `arrivals-test.wbn`. This is a separate app from the development preview. Make a fresh event and add two guests. When the host needs the signed build to run the file, Alto can send it automatically. You don’t have to publish the app in Explore. To update this test app later, keep the key, skip `keygen` and [sign a higher build](../06-developer-tools/03-distribute.md#one-file-to-pass-around).

- **On your own**, open the same event in a second browser signed in to the same account. Add a guest in one, then choose **Refresh** in the other. Expect **3**. Both screens have your role.
- **With a second account**, [invite them by handle](../02-apps-and-files/03-sharing.md#invite-someone) as a **Viewer**. They choose **Accept** on Home. Alto opens the event and can fetch the signed app from Alto cloud. They don’t need your project folder or the CLI.

  Check that they see the total and **Refresh**, with no **Add guest** button. Change their role to **Editor**. Have them reopen the event so the page reads their new role. Try one addition at each door. Refresh both screens and check that the total rose by two.

## When a reply goes missing

The worker can record a guest just before your connection drops. Looking at the total won’t tell you whose arrival it counted. Another door might have added someone too.

**Retry last guest** resends the same ID. The page keeps one unconfirmed ID per file in `sessionStorage` until the worker answers. A refresh of the count leaves it there. Even after a reload in the same browser tab, the retry can finish the write without counting it twice.

The database keeps the arrivals. The tab only keeps a retry ID. If you close the tab or clear its storage, you can lose that ID. For a real event, consider how long to retain IDs and how people can check individual entries.
