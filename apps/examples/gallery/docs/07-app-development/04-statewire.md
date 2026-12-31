# Sync a file with Statewire

Give the [Arrivals counter](03-live-files.md) a live total. An editor adds a guest and a viewer sees the new number on another screen without refreshing.

Three pieces work together. SQLite holds the arrivals. The **host** in the LiveWorker keeps the current total and accepts commands. A **transport** connects each page to that host. The page receives the total, so it doesn’t have to download a row for every arrival.

If you downloaded this project, run `npm install` in the unzipped folder and [test two screens](#test-two-screens). To adapt the original counter, start below.

## Start a separate copy

Use a copy of the [Arrivals project](03-live-files.md#create-the-project) with its Vite configuration. This version replaces the `/count` endpoint with Statewire. **Use a new app identity and a test file** so you won’t break old clients.

Already shipped the first version? Keep its app identity and `Counter` class. Add to the existing database schema and support requests from older pages while they’re still open. For example, handle `/count` before sending other requests to Statewire. Make sure both paths update the same live total.

In the new project folder, install the dependencies. Use Statewire 0.38 with this version of the Alto SDK.

```sh
npm install react@19 react-dom@19 statewire@0.38.13 @assistant-ui/tap@0.9.29
```

Remove the old `main.js` and `public/counter.js` from your copy. The new worker imports packages. Point `main` in `public/manifest.webmanifest` at the source in the project root. The Alto plugin for Vite will bundle it and update the path in the built manifest. The host provides `cloudflare:workers` at runtime.

```json public/manifest.webmanifest
{
  "name": "Arrivals",
  "description": "Count guests at an event.",
  "version": "1.0.0",
  "start_url": "/",
  "alto": {
    "extension": "arrivals",
    "apis": ["files"],
    "actors": { "Counter": { "main": "counter-worker.js" } }
  }
}
```

## Keep the total in the worker

Save `counter-worker.js` beside `vite.config.mjs`. The `add` command takes one arrival ID. If two requests carry the same ID, SQLite’s `INSERT OR IGNORE` counts that guest once.

<details class="doc-source">
<summary>Count each guest once · counter-worker.js</summary>

```js counter-worker.js
import { DurableObject } from "cloudflare:workers";
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile } from "@alto-os/sdk/statewire";
import {
  StatewireReject, useStatewireCommands, useStatewireState,
} from "statewire/host";

const Arrivals = resource(({ sql }) => {
  const count = () => sql.exec("SELECT COUNT(*) AS total FROM arrivals").one().total;
  const [state] = useStatewireState(() => ({ total: count() }));

  const commands = useStatewireCommands({
    add(id) {
      if (!canWrite(this)) {
        throw new StatewireReject("View only", { code: "forbidden" });
      }
      if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) {
        throw new StatewireReject("Invalid arrival ID", { code: "invalid-id" });
      }
      sql.exec("INSERT OR IGNORE INTO arrivals (id) VALUES (?)", id);
      state.total = count();
      return { total: state.total };
    },
  });

  return { state, commands };
});

export class Counter extends DurableObject {
  #handle;

  fetch(request) {
    if (!this.#handle) {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS arrivals (id TEXT PRIMARY KEY)");
      this.#handle = statewireFile(() => Arrivals({ sql }), this.env, sql);
    }
    return this.#handle(request);
  }
}
```

</details>

- Build the handler once per LiveWorker instance. After a restart, the first request rebuilds the state from SQLite.
- Use method syntax for `add`. The authenticated caller is available as `this.caller`. An arrow function would lose that context. `canWrite(this)` checks for owner or editor.
- Write the database before changing the shared state. Statewire sends the new total to connected pages. Only put fields in the state that every connected reader may see.

## Subscribe from React

Replace `index.html`. Vite handles `.jsx` here without an extra plugin.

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
    <div id="root"></div>
    <script type="module" src="/main.jsx"></script>
  </body>
</html>
```

Save `main.jsx`. Create the transport once for the open file. Use the file ID as the React `key` so switching files gives the counter a fresh connection.

The page disables **Add guest** while it waits. It keeps the arrival ID in `sessionStorage` under a key that includes `worker.id`. If the command fails, **Retry last guest** uses the same ID.

<details class="doc-source">
<summary>Counter and retry button · main.jsx</summary>

```jsx main.jsx
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { alto } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useStatewire } from "statewire";

function Counter({ worker, storageKey, lastGuest }) {
  const [transport] = useState(() => cloudTransport(worker));
  const { state, commands, connection } = useStatewire({ transport });
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState(lastGuest);
  const [error, setError] = useState("");
  const canAdd = worker.roles.some(role => role === "owner" || role === "editor");

  async function add() {
    setSending(true);
    setError("");
    try {
      const id = pending ?? crypto.randomUUID();
      sessionStorage.setItem(storageKey, id);
      setPending(id);
      await commands.add(id);
      sessionStorage.removeItem(storageKey);
      setPending(null);
    } catch (error) {
      setError("Could not confirm this guest. " + error.message);
    } finally {
      setSending(false);
    }
  }

  if (connection.status === "stopped") {
    return <p role="alert">Connection stopped. Reopen the file to check access.</p>;
  }

  return (
    <main>
      <h1>Guests <output>{state?.total ?? "…"}</output></h1>
      {canAdd && (
        <button onClick={add} disabled={!state || sending || connection.status !== "connected"}>
          {sending ? "Adding…" : pending ? "Retry last guest" : "Add guest"}
        </button>
      )}
      <p role="status">
        {connection.status} {error || (canAdd && pending && !sending && "An arrival is unconfirmed.")}
      </p>
    </main>
  );
}

const root = createRoot(document.getElementById("root"));
async function start() {
  const file = await alto.liveFile();
  const id = file ? file.actor : (await alto.files.open({ kind: "Counter" }))?.ids[0];
  if (!id) return root.render(<p>Open a hosted Arrivals file.</p>);
  const worker = await alto.liveWorkers.open(id);
  const storageKey = "arrivals:pending:" + worker.id;
  const lastGuest = sessionStorage.getItem(storageKey);
  root.render(
    <Counter key={id} worker={worker} storageKey={storageKey} lastGuest={lastGuest} />
  );
}

start().catch(() => root.render(<p>Could not open this file. Check access.</p>));
```

</details>

## Test two screens

Run `npm run build`. The bundle at `dist/app.wbn` should contain `backend/Counter.js`. To try it by yourself, use [`alto dev .`](03-live-files.md#build-and-try-it) and open the same test file in two browser windows. For a full sharing test, [sign and install](03-live-files.md#try-two-roles) this copy with a fresh key such as `arrivals-sync.key` and invite a viewer on another account.

1. Wait for **connected** on both screens. Press **Add guest** on the first. Both screens should show **1** without refreshing. A viewer shouldn’t have the button.
2. Close the second window, press **Add guest** again, then reopen the same file. The total should be **2**.
3. Try a second file. Confirm that adding to it leaves the first total untouched.

`cloudTransport` uses a WebSocket when supported and can use HTTP streams on a host without sockets. During a reconnect the total may be stale. A command can stay pending while Statewire reconnects and resends it. Don’t count a timeout as a rejection or issue the same change with a new ID. If someone’s access changes, [listen for the new role](#/sdk-files/sharing-and-access) and update the page.

## Test a lost reply

Simulate a successful write whose reply never reaches the page.

1. Open [`main.jsx`](#subscribe-from-react). In `add()`, temporarily add `throw new Error("Lost reply");` immediately **after** `await commands.add(id);`. Save. Open a fresh test event.
2. Add a guest. The worker records **1**, but the page can’t confirm it. Reload the same browser tab and open the same file. Expect **Retry last guest**.
3. Remove the temporary line and save. Reopen the file in that tab. Choose **Retry last guest**. Expect **1**. Choose **Add guest** for the next person. Expect **2**.

The [retry ID](03-live-files.md#when-a-reply-goes-missing) lasts only while the browser keeps this tab’s session storage. The worker keeps the count even when that ID is gone.

Next, [give an agent a tool to read this same total](07-mcp.md).
