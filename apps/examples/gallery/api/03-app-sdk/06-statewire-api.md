# Statewire adapter

`@alto-os/sdk/statewire` connects one hosted file to its pages and MCP clients. The examples use `statewire@{{versions.statewire}}` with SDK {{versions.sdk}}. [Sync a file](#/statewire) has the complete React page and worker. [Add agent tools](#/mcp) extends the same project.

## `cloudTransport`

In a page, call `cloudTransport(worker, options?)` with a `LiveWorker` from `alto.liveWorkers.open(id)`. It returns a transport for `useStatewire({ transport })`. You can pass Statewire HTTP options except `url` and `fetch`. The worker supplies the address and the caller’s access.

Create the transport once per open file. When switching files, remount the component using the worker’s ID as the key. Otherwise it’s easy to keep sending commands to the previous file.

- The transport tries a WebSocket where supported. It can use an HTTP stream and send frames by HTTP instead.
- The default `refusalGraceMs` is 15,000. A brief `403` or `410` during a reconnect can clear. For a persistent refusal the connection can stop. If Alto reports that access was revoked, stop displaying the data immediately.
- Keep controls disabled until state is available and the connection is ready. A pending command can wait for a reconnect and be resent. Closing the page can lose a change that didn’t reach the host. [Test a lost reply](#/statewire/test-a-lost-reply) before relying on retries.

## `statewireFile`

In the worker, call `statewireFile(makeHost, env, sql)`. It returns an asynchronous `Request` → `Response` handler. Create it once per instance when the first request arrives. Pass the same handler requests from `fetch` and, for MCP, `onMcp`.

| Argument | Value |
| --- | --- |
| `makeHost` | A function that returns the Statewire host resource for this file |
| `env` | The worker’s `this.env`. The platform supplies caller information here. |
| `sql` | `this.ctx.storage.sql`. The `Sql` interface uses `exec(query, ...bindings).toArray()`. |

The handler serves `/sw/ws`, `/sw/stream`, `/sw/frames` and `/mcp`. Other paths return 404. Dispatch any additional routes in your own handler first and check their permissions too.

The adapter keeps client retry information in SQLite. An idle client can be forgotten after seven days. Give consequential operations their own stable IDs and make retries safe, especially when another client can submit the same change.

## `canWrite` and `AltoClaims`

Use method syntax in a command so Statewire supplies `this.caller`. Its `auth` is the caller’s ID. Its `claims` have type `AltoClaims`, including `roles` and optional `session` and `client` metadata.

`canWrite(this)` checks for an owner or editor. `canWrite(roles)` also accepts an array of verified roles. Use roles provided by the host. A role supplied as a command argument or a client’s display name can’t authorize a write.

Expose only state that every connected reader may see. For an MCP tool that calls a command, use `commands.as(caller)` so your command runs with the same caller.

## `fileEvents`

`fileEvents(sql)` returns a `FileEvents` object. Make one per worker instance. It stores recent MCP events in the file’s database, including events raised before a page connects.

| Member | Use |
| --- | --- |
| `store` | Pass to `useMcpServer` as `eventStore`. |
| `attach(emitters)` | Connect event names to the emitters returned by `useMcpEvent`. Return the detach function from the resource’s effect. |
| `emit(name, data, by?, next?)` | Publish after a successful change. Pass the caller as `by` so the originating MCP session can skip its own event. Experimental: pass the tool that reads what changed as `next` (its type is `unstable_NextTool`), such as `{ tool: "show", args: { key: "AUI-7" } }`. |

An agent on one of a person’s hosts never gets an event’s data unasked, since anyone who can edit the file may have written it. It hears one line with the file’s name, the event’s name and an ID, together with the command for `next`. Pick a tool that only reads and has `readOnlyHint: true`. Name it with one of these words alone: `inbox`, `waiting`, `show`, `thread`, `read`, `get`, `list` or `status`. A longer name, such as `guests.list`, may get no command. Name its arguments `task`, `key`, `issue`, `thread`, `page` or `id`, and pass only numbers, UUIDs or keys such as `AUI-7`. Otherwise the agent gets the event without a command. When the name or an argument breaks these rules, `emit` warns in the log.

In an agent session, an agent hears only the events the session is subscribed to, which the agent chooses. If one of your events is what an agent opens the file for, such as a person asking it for something, give it `onOpen: true`, with `unstable_useMcpEvent` from the SDK. It is experimental and comes with SDK 0.0.20. Opening the file in a session then subscribes the session to it. Alto reads the mark at that moment only, for up to five events per file.

```js
import { unstable_useMcpEvent as useMcpEvent } from "@alto-os/sdk/statewire/mcp";

const asked = useMcpEvent({ description: "Somebody asked this agent.", onOpen: true });
```

The person and the agent can end the subscription, and a later version of your app doesn’t bring it back.

The adapter keeps up to 1,000 occurrences per event name. Use the cursor returned by `wait_for_events` to resume. If older changes have expired, fetch the current state. Keep your durable history in the application’s own data. [Test event delivery](#/mcp/let-an-agent-wait-for-a-change).
