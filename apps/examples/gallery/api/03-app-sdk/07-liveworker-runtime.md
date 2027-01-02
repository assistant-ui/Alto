# LiveWorker runtime

Each hosted file runs one instance of a class from your app. The page uses [`worker.fetch` or `worker.call`](02-sdk-files.md#worker-methods). Inside the class, use **`this.ctx.storage`** for the file’s records and **`this.env.alto`** for services the host supplies.

| I need to… | Start with |
| --- | --- |
| Set up my first file | [Build a shared counter](#/live-files) |
| Check who can edit | [`caller()` and worker methods](#who-can-call-a-method) |
| Show who wrote a comment | [`people()`](#people-and-past-authors) |
| Store or count attachments | [`blobs`](#attachments) |
| Run work with the page closed | [`schedule()` and `cancelSchedule()`](#scheduled-work) |
| Handle upgrades and role changes | [Lifecycle methods](#lifecycle-methods) |
| Accept a webhook or serve a download | [Public URLs](#webhooks-and-signed-downloads) |

## Who can call a method?

Export a class that extends `DurableObject` from `cloudflare:workers`. Match its name to the key in [`alto.actors`](#/manifest/files-and-backend). In a method, `this.env.alto.caller()` tells you who made **this** call. Check it on each operation. Two requests to the same file can come from different people.

`await worker.call("setCaption", "Saturday walk")` calls the class method below. Pass JSON values and return JSON data. Use `worker.fetch(path, init)` and a `fetch(request)` handler for HTTP status codes, headers or streams.

```js
import { DurableObject } from "cloudflare:workers";

export class Album extends DurableObject {
  setCaption(value) {
    const role = this.env.alto.caller()?.role;
    if (role !== "owner" && role !== "editor") throw new Error("View only");
    const caption = this.#checkCaption(value);
    this.ctx.storage.kv.put("caption", caption);
    return { caption };
  }

  #checkCaption(value) {
    if (typeof value !== "string" || !value.trim()) throw new Error("Give the album a caption");
    return value.trim().slice(0, 100);
  }
}
```

**Use `#private` methods for internal work.** A normal method, even one inherited from a base class, can be reached through `worker.call`. TypeScript’s `private` modifier alone disappears at runtime. The host excludes names beginning with `_`, the constructor, `fetch`, `alarm`, WebSocket callbacks and the lifecycle methods below. A missing or excluded method gives `404 no-method`.

On Alto Cloud a method that throws can send its error message to the page as `400 rpc-error`. Choose messages the caller can see. Keep request bodies, including the JSON for a method call, within 1 MiB (`413 too-big`).

### Caller fields

| Source | What to expect from `caller()` |
| --- | --- |
| A member’s request or method call | `user` is their ID in this app. `role` is `"owner"`, `"editor"` or `"viewer"`. `roles` is the role list. |
| A CLI or agent | Check the member role as usual. You may see `via: "cli"`, `via: "mcp"` or, for a way in added later, `via: "other"`. A page’s call has no `via`, but no `via` alone doesn’t mean a page. A page’s caller has a `user` and a role, and no field that names another source, such as `signed`, `web`, `scheduled`, `webhook` or `serving`. A relayed agent session can have `session.id`. A client’s own display name proves nothing about the person. |
| A WebSocket message | The role of the person who opened it. Accept the socket in `fetch`. The host closes affected sockets with code `4403` on a role change or loss of access, and with `4401` once the token a socket was opened with has run out, about every 10 minutes for a page. Connect again when a socket closes. |
| A page that only shows the file (a card in Library, a preview, `alto.embedFile`) | `"viewer"`, whatever the person’s role in the file. A connection or another file can only be read from such a request (`GET`, `HEAD`): anything else is refused. Don’t list the person as present or mark anything as read or opened from it. |
| Another file | `via: "file"` and `from.file` identify the calling file. Check the role in the destination. |
| A signed URL or an anonymous Git request | `signed: true` or `web: true` with empty `roles`. No member identity. Restrict the routes you serve. |
| A scheduled job | The file owner’s role and `scheduled` with the job ID. No interactive request. |
| A webhook, access change or session callback | No member role. Check the sender of a webhook separately. |

Allow for an absent caller. Use `caller()?.role` when deciding what to permit. `this.env.alto.identity` can fall back to the file owner outside a request.

For a WebSocket origin check, `this.env.alto.origins` lists the origins the host verified for the current request. A CLI or agent may send no `Origin` header.

## People and past authors

Save the author’s `caller().user` on the record when they write it. Look up a display name at read time. IDs belong to this app. Names and pictures are optional.

| Await on `this.env.alto` | Result |
| --- | --- |
| `members()` | `{ owner, members, roles }` with the owner’s ID, the other members’ IDs and their roles by ID. |
| `profiles()` | Current owner and members as `{ id, role, name?, image? }` entries. The page can also call `worker.profiles()`. |
| `people()` | The same list plus former members with `role: null` where the host retains them. Otherwise you get just the current profiles. |

```js
const people = await this.env.alto.people();
const names = new Map(people.map(p => [p.id, p.name]));
const author = names.get(comment.authorId) ?? "Unknown author";
```

A former author can still have a name here after losing access. Use the caller’s current role for access decisions.

## Records and startup

`this.ctx.storage.sql.exec(query, ...values)` runs SQLite statements. Bind values with `?`. Read a cursor with `.one()` for exactly one row or `.toArray()` for a list. For small settings use the synchronous `this.ctx.storage.kv.get(key)`, `put(key, value)` and `delete(key)`. The host can recreate the JavaScript object between requests. Alto Cloud stops a backend that nobody uses, its `setTimeout` and `setInterval` timers with it: often at once, after about ten to twenty minutes at the latest. It can take half an hour while work given to `this.ctx.waitUntil()` isn’t done, and after `fetch` gave an answer whose `content-length` is over 1 MB, or one without that header that isn’t JSON (such as `new Response("ok")`): Alto can’t see when such an answer has been sent. A call that isn’t answered keeps the backend running for half an hour from its start, and no longer. To run something later, use [`schedule()`](#scheduled-work).

Alto Cloud allows 256 MiB for the file’s SQLite database, including key-value data. Writes that would grow it past that limit fail (`507 storage-full` if uncaught). Keep large attachments in [blob storage](#attachments).

Set up local tables in the constructor or on first use. **Wait for the first request before using host services.** A synchronous getter such as `this.env.alto.blobs` can throw in the constructor. An asynchronous call such as `schedule()` waits for the host to attach. Awaiting it inside the constructor’s `ctx.blockConcurrencyWhile` can leave both sides waiting forever.

After startup, `this.env.alto.instance` gives `{ className, name, owner }`. Here `name` is the instance key. `this.env.alto.version` identifies the running backend version, which can differ from the page’s.

## Copies and exports

In Alto cloud, only the owner can [duplicate a file or export its data](#/copies-and-trash/make-a-working-copy) in Library. Your app doesn’t have to be open.

**Duplicate** creates a new instance with its own `name`. It gets the SQLite rows, key-value entries and attachments. Only the owner has access. Members, invite links, agents, file sign-ins, connections, scheduled jobs and web access stay with the original.

For example, a copied ledger still has the weekly report’s job ID in storage, but the host has no job for that copy. Save `this.env.alto.instance.name` alongside the ID. If the name differs when you read it, show the schedule as off. Let the owner [schedule a new report](#scheduled-work) for this file.

**Export data (.zip)** includes app records even if your UI hides them. When the running build lists hosts in `alto.network`, sets it to `"public"` or declares `alto.connections`, Alto disables this export. If readers need a spreadsheet, offer a CSV download of the rows they’re allowed to see.

## Attachments

Keep the key and the reason you need it in SQLite. Use `const blobs = this.env.alto.blobs` for the bytes. Check for `undefined` on hosts without blob storage. Declare `"storage": true` inside `alto` so the page can [request more space](02-sdk-files.md#storage-and-public-access).

| Call | Result |
| --- | --- |
| `await blobs.put(key, bytes, { type })` | Creates or replaces the object and returns its metadata. Pass an `ArrayBuffer` or `Uint8Array` and an optional media type. |
| `await blobs.put(key, bytes, { append: true })` | Adds one part to an existing object. Wait for each part before sending the next. |
| `await blobs.head(key)` | `{ key, size, type, parts, at }` or `null`. Size is in bytes. `at` is the time the first part was written, in milliseconds since the Unix epoch. |
| `await blobs.get(key)` | Metadata plus `body`, a readable stream, or `null`. Reading the body can fail after the call succeeds. |
| `await blobs.list({ after, limit })` | An array of metadata in ascending order by `at`, then `key`. The default and maximum page size is 1,000. |
| `await blobs.delete(key)` | Removes an object and returns whether it existed. |

Keys are 1–128 characters. Start with an ASCII letter or digit. After that you can also use `.`, `_` and `-`. Allow up to 1 MiB per part and 1 GiB per object. A file starts with room for up to 1 GiB and 10,000 blobs. The owner’s storage limit applies too.

A write can fail with a message starting with `bad-key:`, `too-big:`, `no-blob:` (nothing to append to) or `full:`. When reading, handle errors on the stream too. An error with `code: "damaged"` means a part was missing or the size didn’t match.

### Count stored objects

Pass the last row’s **time and key** to get the next page. Several objects can have the same timestamp.

```js
async function countBlobs(blobs) {
  let after;
  let total = 0;
  const limit = 250;
  for (;;) {
    const page = await blobs.list({ after, limit });
    total += page.length;
    if (page.length < limit) return total;
    const { at, key } = page.at(-1);
    after = { at, key };
  }
}
```

This counts stored objects, including any unfinished uploads. The list can change between pages. For an exact count of attachments in the document, count the records that reference them.

For a replacement, upload to a fresh key and change the record only after the last part succeeds. An append whose reply was lost may already have succeeded. Check the stored size before retrying. Delete abandoned objects once you know they’re unused.

## Scheduled work

`await this.env.alto.schedule(when, data, { key })` asks the file’s host to call `onSchedule(data, { id, attempt })` once. It returns the schedule **ID**. A number is a delay in milliseconds. Use a `Date` for an absolute time. Omit `data` to receive `null`. This needs no entry in `alto.apis`. `ctx.storage.setAlarm()` is unavailable.

- **Replace** a pending job by scheduling with the same optional `key`. Save the **new ID** with the file’s settings. This leaves a running job alone.
- **Cancel** with `await this.env.alto.cancelSchedule(id)`. Use the ID even if you set a key. A `true` result also covers an ID that’s already gone. It won’t interrupt a running handler.
- **Repeat** by scheduling the next run from the handler.
- **Handle retries** using `id` to recognize work you already did. `attempt` starts at 1. Throwing triggers a retry with the same ID. The wait starts at five seconds and doubles up to five minutes. Alto stops after 300 attempts. While the app itself can’t start, for example because its `onUpgrade` fails, the job waits and uses none.

Allow up to 100 pending jobs per file, 366 days ahead, 16 KiB of JSON per job and keys of 1–256 characters. A job can arrive late if a host was offline or a file was in Trash.

### Count an album every night

Put [`countBlobs`](#count-stored-objects) outside the class. Add these methods inside `Album` on a host with blob storage. From the page, use `await worker.call("setNightly", true)` to start and `false` to stop.

```js
async setNightly(enabled) {
  if (this.env.alto.caller()?.role !== "owner") throw new Error("Owner only");
  if (typeof enabled !== "boolean") throw new Error("Expected true or false");
  const kv = this.ctx.storage.kv;
  const previous = kv.get("job");
  const series = enabled ? crypto.randomUUID() : null;
  kv.put("series", series);
  if (enabled) await this.#next(series);
  if (previous) await this.env.alto.cancelSchedule(previous);
}

async #next(series) {
  const kv = this.ctx.storage.kv;
  const next = new Date();
  next.setUTCHours(24, 0, 0, 0);
  const id = await this.env.alto.schedule(next, { series }, { key: series });
  if (kv.get("series") === series) kv.put("job", id);
  else await this.env.alto.cancelSchedule(id);
}

async onSchedule({ series }, { id }) {
  const kv = this.ctx.storage.kv;
  if (kv.get("series") !== series || kv.get("job") !== id) return;
  if (kv.get("result")?.id !== id) {
    const count = await countBlobs(this.env.alto.blobs);
    if (kv.get("series") !== series) return;
    kv.put("result", { id, count });
  }
  await this.#next(series);
}
```

Each start gets a fresh `series`. If the owner stops and starts again during a count, the older run discards its result. If only scheduling tomorrow failed, a retry skips the count. Save the setting in your UI only after the call succeeds. If delivery is late this counts what’s there when it runs.

## Notifications

List `"notifications"` in `alto.apis`. The owner is the default recipient. To notify a current member instead, include their app-scoped `user` ID.

```js
await this.env.alto.notify({ title: "Album ready", key: "album-ready" });
```

A new notice with the same key for that recipient and file replaces the previous one. `await this.env.alto.removeNotification({ key: "album-ready" })` clears it from the inbox. Include the same `user` if you supplied one. The person controls device delivery. Avoid private details in the title and optional `body`.

## Call another file

Declare `"file-fetch"` in `alto.apis`. Check for `this.env.alto.files` and call `await this.env.alto.files.fetch(fileId, "/summary", init)`. Use the other file’s LiveWorker ID. The host must support file calls and both files must belong to this app.

The person needs access to both files. The destination gets at most the sending role. Call while answering their request. Later WebSocket messages, webhooks and scheduled jobs lack a live request, even when `caller()` shows a role. Both file calls and service connections can throw `no-caller` in that case.

The destination sees `via: "file"` and `from.file` with the sender’s ID. The method, headers and body go in `init` as for `fetch`. Alto strips cookies and platform headers. The response body streams.

**If you got a Response**, check `response.ok`. The destination can return an application error. Alto can also return JSON with `error` and `message`.

| Status and code | What to check |
| --- | --- |
| `403 not-member` or `404 no-actor` | Does the person have access? Is this the right file in this app? |
| `403 file-fetch-only` | Only the destination’s `fetch` is available. You can’t call MCP or a platform method. |
| `409 not-started` | Open the destination in Alto first. |
| `409 file-loop` or `409 file-depth` | Keep the chain within three calls and don’t return to a file already in it. |

**If the call throws**, check the error’s `code`.

| Code | Meaning |
| --- | --- |
| `not-declared`, `no-caller`, `agent-grant` | The API is missing from the manifest, there’s no active member request, or the request is from an agent. Its grant covers one file. |
| `bad-request`, `too-big` | Check the cloud file ID, path starting with `/` and request options. Limit the body to 1 MiB. |
| `too-many` | Alto Cloud allows 64 calls per request. Six run at once. Extra calls wait for a slot. |
| `timeout`, `unserved` | No response within 30 seconds of sending, or the destination host doesn’t support the call yet. |

A timeout can follow a successful write. Send a unique operation ID and have the destination remember it. Each file has its own transaction.

## Lifecycle methods

| Hook | When it runs | If it fails on Alto Cloud |
| --- | --- | --- |
| `onUpgrade(from, to)` | Before the first call to a newer backend on an existing file. No member caller. | Blocks calls to that build until the upgrade succeeds. The next call tries again. Earlier writes can remain. |
| `onAccess({ type, user, role, was, rev, at })` | Someone gained, changed or lost access. No member caller. | Stays queued for another request. Use `rev` to recognize repeats. |
| `onSchedule(data, { id, attempt })` | A [scheduled job](#scheduled-work) runs as the owner. | Up to 300 attempts. |
| `onWebhook(request)` | An external service POSTs to the file’s [webhook](#webhooks-and-signed-downloads). No member caller. | An uncaught handler error gives the sender a 500 response. |
| `onMcp(request)` | A member’s agent calls `/mcp` when the manifest declares `alto.mcp`. Check the caller’s role. | Return an error the client can act on. [Add a tool](#/mcp). |
| `onTurnEnded({ session, turn, at, status })` | An agent finished a turn in a session this file started. No member caller. | Up to five attempts, ten seconds per attempt. |
| `onSessionEnded({ session, at })` | A session with this file open ended. No member caller. | Same as `onTurnEnded`. |

**Upgrades.** A brand-new file skips `onUpgrade`. Set up its initial tables separately. Both arguments are version strings. Distinct builds can have the same version. Keep a schema version in the file and make each step safe to repeat. The host can give you temporary space to copy tables during the upgrade.

**Access.** The event’s `type` is `"granted"`, `"role"`, `"revoked"` or `"left"`. Which of `role` and `was` you get depends on the change.

**Agent sessions.** The end of a turn doesn’t mean the task succeeded. Have the agent record its result through a tool. [Start or attach a session](04-sdk-integrations.md#agent-sessions).

## Webhooks and signed downloads

**Both require the owner to [open the file to the web](#/backends/public-requests) on Alto Cloud.** Without approval, asking for a URL can throw `not-allowed`. Closing access or moving the file to Trash invalidates both kinds of URL for good.

- `await this.env.alto.webhookUrl()` returns a URL for server-to-server POSTs. Verify the provider’s signature in `onWebhook(request)` before acting. On Alto Cloud, the handler gets the query the sender used, in `request.url`. The cloud limits the body to 1 MiB. Return a `Response`. The sender gets the status, content type and first 2,000 characters of text. Custom reply headers don’t pass through. An app update waits up to 5 seconds for deliveries under way. If a restart or an overload keeps your app from taking one, or cuts it off, the sender gets a 202 and the cloud gives you the delivery again for up to three days, with growing pauses. What your app answers itself, an error too, goes to the sender. A delivery that comes again has no sender waiting: it is done once your app answers anything but a 5xx or 429, and comes again after those, so answer a 4xx to one you never want. If the file’s owner closes it to the web, the deliveries still kept for it are dropped. Alto keeps at most 100 deliveries or 20 MiB for a file. Past that the sender gets a 503. A delivery that was cut off may run twice: both times it has the same ID in the header `x-alto-delivery`, so skip an ID you have already handled. Deliveries can also arrive out of order.
- `await this.env.alto.signUrl("/album.pdf", { ttlSeconds: 300 })` returns a URL for a program, such as curl, a package manager or another server, to GET or HEAD that path. **On Alto Cloud it doesn’t work in a browser.** Opening it shows Alto’s own page, and a page’s `fetch` is refused. Use a path without a query or fragment. The lifetime is 1–3,600 seconds, 900 by default. A file without an address or a host without support can return `undefined`.

**For a person’s download,** add a button to your app and run this on the page when they press it. This works with the file’s regular access controls, even if it’s closed to the web.

```ts
const response = await worker.fetch("/album.pdf");
if (!response.ok) throw new Error("The download failed.");
const link = document.createElement("a");
const url = URL.createObjectURL(await response.blob());
link.href = url;
link.download = "album.pdf";
link.click();
setTimeout(() => URL.revokeObjectURL(url), 60_000);
```

## Other host services

- [Service connections](#/connections/from-a-liveworker) give the file `this.env.alto.connections` and a GitHub helper on supporting hosts. A file can also use [host-managed OAuth](04-sdk-integrations.md#oauth-for-one-file) (experimental).
- `await this.env.alto.sealKey()` (experimental) returns a host-provided key for backend use or `undefined`. Keep it on the backend. Never send it to a page or include it in a bundle. If a person gives your app a secret, such as their own API key, keep it in the backend sealed with this key, never in browser storage.
