# Give a file tools for agents

An agent should be able to answer “How many guests are here?” without reading the screen. Add two tools to the [live Arrivals counter](04-statewire.md) with the Model Context Protocol (MCP). An agent can then check the count or record a guest. It can also wait for the next arrival.

Alto exposes the tools of **each file** at its address plus `/mcp`. An agent connected to one event gets that event’s total. The person who connects it chooses which account to use.

## Turn on MCP

Start from a test copy of the Statewire project. The page stays the same. In `public/manifest.webmanifest`, merge this property into the existing `alto` object. Keep `actors` and the other fields.

```json
{ "mcp": true }
```

Install the server dependency.

```sh
npm install @modelcontextprotocol/server@2.6.0
```

If you downloaded the complete project, run `npm install` in the unzipped folder and [check the result](#check-the-result). It includes both files below.

## Add a read and a write

Save `tools.js` beside `counter-worker.js`. If your agent only needs to answer questions, leave out `add_guest`.

The read tool returns `state.total`. The write tool receives `id` from the agent and `caller` from the server. It runs `commands.as(caller).add(id)` so the page and the agent use the same command with their own access.

<details class="doc-source">
<summary>Define the two tools · tools.js</summary>

```js tools.js
import { useEffect } from "@assistant-ui/tap/react-shim";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";

export function useArrivalTools(state, commands, events) {
  const added = useMcpEvent({
    description: "A guest was counted. Includes the new total.",
    payload: {
      type: "object",
      properties: { total: { type: "integer" } },
      required: ["total"],
    },
  });
  const { emit } = added;
  useEffect(() => events.attach({ guest_added: emit }), [events, emit]);

  return useMcpServer({
    name: "arrivals",
    instructions: "One event. Read the count before recording an arrival.",
    events: { guest_added: added },
    eventStore: events.store,
    tools: {
      get_count: tool({
        description: "Read the number of guests recorded for this event.",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => ({ total: state.total }),
      }),
      add_guest: tool({
        description: "Record one guest. Use a fresh UUID for each arrival. Reuse it on retry.",
        parameters: {
          type: "object",
          properties: { id: { type: "string" } },
          required: ["id"],
          additionalProperties: false,
        },
        annotations: { idempotentHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).add(id),
      }),
    },
  });
}
```

</details>

A hint such as `readOnlyHint` helps a client describe a tool. The backend checks the caller’s role and validates the input for both the button and the tool.

## Connect the tools to the file

Replace `counter-worker.js`. The worker routes `onMcp` and `fetch` through one handler. Both reach the same database and shared state.

If the agent misses a reply, it can retry with the same ID. SQLite returns a row only for a new guest. Use that row to decide whether to notify other sessions.

```js
const inserted = sql.exec(
  "INSERT OR IGNORE INTO arrivals (id) VALUES (?) RETURNING id", id
).toArray();
state.total = count();
if (inserted.length) {
  events.emit("guest_added", { total: state.total }, this.caller);
}
```

<details class="doc-source">
<summary>Serve MCP and Statewire · counter-worker.js</summary>

```js counter-worker.js
import { DurableObject } from "cloudflare:workers";
import { resource } from "@assistant-ui/tap";
import { canWrite, fileEvents, statewireFile } from "@alto-os/sdk/statewire";
import {
  StatewireReject, useStatewireCommands, useStatewireState,
} from "statewire/host";
import { useArrivalTools } from "./tools.js";

const Arrivals = resource(({ sql, events }) => {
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
      const inserted = sql.exec(
        "INSERT OR IGNORE INTO arrivals (id) VALUES (?) RETURNING id", id
      ).toArray();
      state.total = count();
      if (inserted.length) {
        events.emit("guest_added", { total: state.total }, this.caller);
      }
      return { total: state.total };
    },
  });

  const mcp = useArrivalTools(state, commands, events);
  return { state, commands, mcp };
});

export class Counter extends DurableObject {
  #handle;
  #events = fileEvents(this.ctx.storage.sql);

  onMcp(request) {
    return this.fetch(request);
  }

  fetch(request) {
    if (!this.#handle) {
      const sql = this.ctx.storage.sql;
      sql.exec("CREATE TABLE IF NOT EXISTS arrivals (id TEXT PRIMARY KEY)");
      this.#handle = statewireFile(
        () => Arrivals({ sql, events: this.#events }), this.env, sql
      );
    }
    return this.#handle(request);
  }
}
```

</details>

Use method syntax for `add(id)` so you can pass `this.caller`. With an MCP session ID, the caller can skip its own notification. Another session for the same person still gets the event.

## Check the result

Run `npm run build`. [Sign and install](../06-developer-tools/03-distribute.md#one-file-to-pass-around) the test app. If you’re updating a previous test build, use the same key and a higher build number. Open or create a hosted test file and [connect an MCP client](../03-ai-and-agents/06-connect-an-agent.md) or [attach the CLI](../06-developer-tools/01-cli.md#read-a-file-from-the-terminal) to the **file**.

For the CLI, open the file’s menu in **Library** and choose **Copy file address**. Replace the example URL below. The CLI connects to the hosted file. The link printed by `alto dev` opens a preview on your computer and can’t be used as a file address. Run this with a test file you can edit.

```sh
alto attach 'https://alto-os.com/sam/Festival.arrivals' --as door
alto door --help
alto door get_count --json
alto door add_guest --id '630420b5-4d74-4cfb-b405-93a211ab8ad8' --json
alto door get_count --json
```

- The page and the last tool result should agree. The first call with that ID adds one guest. Repeating the identical call keeps the total the same.
- Try `get_count` from a viewer’s account. Check that `add_guest` fails for a **new** ID and the page stays unchanged.
- Connect to a different file. Check that it has its own total.

## Let an agent wait for a change

In a client, call `wait_for_events` with `{"names":["guest_added"]}`. It returns at once with a `cursor`: read what you need now, such as `get_count`, so nothing is missed in between. Call it again with that cursor. While it waits, use **Add guest** from another session. Look for a `guest_added` event with the new total and a cursor. This tells the agent the count changed without exposing anyone’s name.

On every later call, pass the newest `cursor`, even if `events` was empty. An event with `maybeYours: true` came from a call with the agent's own sign-in, so it may be the change the agent just made. If you get `truncated: true`, read `get_count` again to catch up. Disconnect the client when you’re done.

**Adding another event?** Use the same name in `events.emit`, `events.attach` and the `events` map in `useMcpServer`. Attach all the emitters together. Keep `eventStore: events.store` so [the file remembers recent events](#/statewire-api/fileevents) across restarts.

## Show tools before a file exists

With a file open, Alto can ask its server what it offers. To show tools in **App info** before then, include a JSON file with `tools` and `events` arrays and set `alto.mcpListing` to its bundle path, such as `"mcp.json"`.

For example, a read-only version with just one tool and no events could ship this `public/mcp.json`.

```json
{
  "tools": [{
    "name": "get_count",
    "description": "Read the number of guests recorded for this event.",
    "inputSchema": { "type": "object", "properties": {} },
    "annotations": { "readOnlyHint": true }
  }],
  "events": []
}
```

For the full counter, generate the arrays from the server’s `tools/list` and `events/list` results so they also include the write and the event. The packer checks the shape and presence of a declared listing. It can’t tell whether the server still offers those tools.
