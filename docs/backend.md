# appOS cloud backends (v0)

A signed app bundle can carry backend code. The appOS cloud runs it for
signed-in assistant-ui users: one instance per user, or per shared room.
Each instance is sandboxed and has its own SQLite. Anonymous and local use of
appOS stays as it is, without backends.

The code lives in `cloud/` (the worker), `packages/appos-cloud` (the SDK
apps import), `packages/appos-statewire` (the recommended sync layer) and
`examples/draw` (the demo). The Docs app's "Cloud backends" page
(`apps/docs/content/04-cloud.md`) is the short version for app authors.

## How a request flows

```
app frame (https://<label>.apps.auiusercontent.com)
  │  backend.fetch / backend.connect (appos-cloud): a MessagePort, no URL
  ▼
dashboard page (the shell) ── adds the app token and the running build
  │  fetch / SSE / WebSocket to /api/cloud/app/v1/…   (its own origin, no cookies)
  ▼
dashboard worker ──service binding──▶ appos-cloud AppEntry
                                        │ verifies the token, and that the shell's page sent it
                                        ▼
                                          AppRunner (Durable Object, one per instance)
                                            │ access, versions, quotas, logs
                                            ▼
                                          facet: the app's class (Worker Loader),
                                          its own SQLite, network per manifest

dashboard (https://appos.assistant-ui.workers.dev)
  /api/auth/*   aui-auth, origin client: "Sign in with assistant-ui"
  /api/cloud/*  ──service binding──▶ appos-cloud ShellEntry
                (app tokens, bundle upload and download, notifications)
  /api/cloud/app/*  ──service binding──▶ appos-cloud AppEntry
                (what apps send through their backend handle)
```

- **AppEntry** takes what apps send through their backend handle, relayed
  by the shell. **ShellEntry** takes the dashboard's own requests. Both are
  named entrypoints bound to the dashboard worker. The cloud worker has no
  route and no workers.dev URL, and the sandbox has no binding to it.
- **AppRunner** is the supervisor. It owns the instance's records (owner,
  members, invite key, running version, pending upgrade, schedules) in its
  own SQLite. The app's class runs as a facet (`ctx.facets.get`), with a
  database the supervisor can't read and that can't read the supervisor's.
- **AppStore** has one instance per app DID. It holds verified bundles,
  keyed by the SHA-512 of the inner `.wbn`, plus room ownership for quotas.
- **KeyStore** holds the platform key (Ed25519) that signs app tokens.
- **Inbox** has one instance per user and holds the notifications apps sent.

## Choices and why

| Choice | Why |
|---|---|
| No URL reaches a backend: apps get a handle (`backend.fetch`, `backend.connect`), a MessagePort to the shell | Private services must not share a namespace with public URLs (decision 18, Kenton's lesson from Workers). Code that fetches a URL from a link, a message or another site can't hit the app's backend, because no URL does. Until 2026-11-16 backends sat at `/__appos/cloud/*` on the app's origin; that path now answers 404 `no-fetch-path`. |
| The shell holds app tokens and sends handle requests from its own page | The frame never sees a token, so its own code can't build a backend request outside the handle either. The shell knows which frame asked (the port came from the frame it opened) and which build it runs, so the version headers are the shell's, not the frame's. |
| Separate entrypoints for handle requests and the dashboard | Handle requests can't mint tokens or upload bundles. Dashboard requests can't reach instances. |
| Bundles in Durable Object SQLite (1 MB chunks, 32 MB cap), not R2 | No extra product to enable and no wider CI token. The store is consistent per app, and the code sits next to the records that say it was verified. |
| Platform key generated inside a Durable Object | No secret to provision or rotate in CI. The key never leaves the cloud worker. |
| Backend version per instance, not per app | A newer client must not change a room other people use (see Versions). |
| Statewire over SSE (`StatewireHttp`), through the handle | Plain HTTP streams relay simply over a port (head, chunks, end, abort). WebSockets work too: the shell opens them with the token in the subprotocol and relays messages. |
| Schedules run from the supervisor's alarm | Facets can't set alarms ("Facets currently cannot set alarms", in local workerd and on Cloudflare). |

Checked on Cloudflare itself on 2026-11-16, with a throwaway worker
(`appos-cloud-spike`, since deleted): Worker Loader `get`, facets with SQLite,
RPC into facets, loopback stubs with props passed into a facet, a
`globalOutbound` gateway, `globalOutbound: null`, SSE and hibernatable
WebSockets from a facet. `wrangler dev` runs all of it locally (wrangler
4.151). `wrangler dev --remote` doesn't support SQLite Durable Objects.

## The bundle

```json
{
  "name": "Draw",
  "version": "1.0.0",
  "appos": {
    "did": "did:web:simonfarshid.com:apps:draw",
    "backend": { "main": "backend.js", "classes": ["Board"], "minClient": "1.0.0" },
    "network": "none",
    "update": "https://simonfarshid.com/apps/draw/updates.json"
  }
}
```

- `backend.main`: one bundled ES module inside the bundle, at most 4 MB. It
  may import only `cloudflare:workers` and `node:*`; bundle everything else
  in (`examples/draw/vite.config.ts` shows how).
- `backend.classes`: 1 to 16 exported classes, each a `DurableObject`. A
  class is a kind of instance (`cloud.instance("Notes")`, `cloud.room("Board", name)`).
- `backend.minClient` (optional): older clients get "Update to join".
- `network`: `"none"` (the default) or up to 32 host names. A backend
  reaches https on those hosts only.
- It is signed with the rest of the bundle, so only the publisher sets it.

## Deploying

The dashboard uploads an app's bundle the first time the app asks for its
cloud. It checks the hash first and uploads only when the bundle is unknown.
The cloud runs the sandbox's own checks (`src/lib/swbn/verify.ts`, now shared):

1. a valid integrity block, every signature valid;
2. `appos.did` equals the `webBundleId`;
3. the DID's current keys include a signer (did:web and did:plc documents
   are fetched by the cloud);
4. `label(DID)` names the app;
5. a well-formed `appos.backend` whose main module exists.

Uploading only stores a bundle. It never changes what an instance runs.
Before code reaches the Worker Loader, the supervisor checks the stored
module's SHA-256 against the verified record. Loader ids are
`appos:<runtime version>:<bundle hash>`, so one isolate serves every
instance of one build.

## Writing a backend

```js
import { DurableObject } from "cloudflare:workers";

export class Notes extends DurableObject {
  async fetch(request) {
    const { user } = this.env.appos.identity;           // the verified caller
    return Response.json(this.ctx.storage.kv.get("notes") ?? []);
  }
  async add(text) {                                     // callable over RPC
    const notes = [...(this.ctx.storage.kv.get("notes") ?? []), text];
    this.ctx.storage.kv.put("notes", notes);
    return notes.length;
  }
  onSchedule(data) {}                                   // after env.appos.schedule()
  onUpgrade(from, to) {}                                // once, when a newer version takes over
}
```

`env.appos`, available from the first request on (not in the constructor):

| | |
|---|---|
| `identity` | `{ app, user }`: the app's DID and the verified user this code acts for. That is the caller in a request; the owner in a schedule. |
| `instance` | `{ kind: "user" \| "room", className, name, owner }` |
| `caller()` | The verified caller of this request, or undefined. |
| `version` | The backend version now running. |
| `schedule(delayMs \| Date, data)` | Runs `onSchedule(data)` later, through the supervisor's alarm. Returns an id. At most 100 pending, 16 KB of data each, a year ahead. |
| `cancelSchedule(id)` | |
| `notify({ title, body?, user? })` | Stores a notification for the owner, or for a member. The dashboard shows it under the account menu. 30 an hour. Web Push is a follow-up. |
| `members()` | Rooms: `{ owner, members }`. |

- Requests reach `fetch()` with the platform's `x-appos-user` header. The
  supervisor sets it and strips anything the frame sent.
- RPC: `POST …/_rpc { method, args }` calls a method of the class. Names
  starting with `_`, `constructor`, `fetch`, `alarm`, `webSocket*`,
  `onSchedule` and `onUpgrade` can't be called.
- The class has no bindings. `fetch()` goes through the gateway when the
  manifest lists hosts, and fails when it says `none`.

## Sign-in and tokens

Cloud backends need an assistant-ui account.

- **Dashboard:** "Sign in with assistant-ui" uses aui-auth as the **origin
  client** `https://appos.assistant-ui.workers.dev` (assistant-internal
  `docs/first-party-auth.md`, section 9). It needs no registered client. The
  Worker proves its origin with `AUI_ORIGIN_CLIENT_KEY`, a key the "Worker
  key" workflow (`.github/workflows/worker-key.yml`) registers with accounts
  and writes into the Worker. Accounts accepts that key only from that
  workflow, in this repository, in the `production` environment, through
  the `ORIGIN_WORKERS` rule in assistant-internal (PR
  https://github.com/assistant-ui/assistant-internal/pull/446). Until the
  key is there, the dashboard shows no sign-in and answers 503 on
  `/api/auth/*` and `/api/cloud/*` (except public bundle downloads).
- **Cookies:** the access and refresh tokens are host-only cookies
  (`__Host-aui.at`, `__Host-aui.rt`), which page scripts never see.
- **The cloud** verifies the access token itself on every ShellEntry call:
  JWKS, `typ` `at+jwt`, issuer, audience (the dashboard origin), user (not
  service, no actor). The user id is the token's `sub`, the accounts user
  id: opaque, the same on every device. That means multi-device works
  through accounts already.
- **App tokens:** the dashboard asks the cloud for one per app
  (`POST /api/cloud/token { app }`) and keeps it. It never goes to the app:
  the shell adds it to the app's handle requests itself. It is an EdDSA JWT
  signed by the platform key:

  `{ typ: "appos-app+jwt" } { iss: "appos-cloud", sub: <user id>, aud: <app DID>, lbl: <origin label>, scope: "instances", exp: +1 h }`

  Apps never see an app token, an assistant-ui token or any key.
- **The dashboard worker** sends `/api/cloud/app/*` to AppEntry only when
  `Origin` (when present) is its own origin and `Sec-Fetch-Site` (when
  present) is `same-origin`. App frames are another site, so their requests
  are refused (403 `wrong-origin`). Cookies are stripped: the app token is
  the only credential.
- **AppEntry** accepts a request only when all of these hold:
  - the signature, type, issuer and lifetime check out;
  - the token's `lbl` equals `label(aud)`;
  - `Origin` is a shell origin (`APPOS_SHELL_ORIGINS`), when present;
  - `Sec-Fetch-Site` is `same-origin`, when present.

## No fetch path to a backend

Decision 18: private origins are never reachable through plain `fetch`. A
URL can come from anywhere (a link, a chat message, another site, a
redirect), so if a URL could name the backend, code that fetches URLs could
be turned into calls to it.

- **Frontends:** the backend has no URL. `backend.fetch(path, init)` and
  `backend.connect(path, protocols)` in `appos-cloud` post to a
  MessagePort the frame hands the shell (`appos:backend`). The shell
  (`src/lib/backend.ts`) resolves the path under `/api/cloud/app/v1/`
  (dot segments and `%2e` resolved first; anything outside is refused),
  drops credential, identity, fetch-metadata and hop-by-hop headers the frame
  set, adds the token and the build it knows the frame runs, and relays
  the response as a stream (head, chunks, end; abort both ways), or a
  WebSocket as messages. Bodies are capped at 1 MB on both ends.
- **The sandbox** has no cloud binding. `/__appos/cloud/*` on any app
  origin answers 404 `{ "error": "no-fetch-path" }`.
- **Backends** reach appOS only through `env.appos` (bindings with
  props, so app code can't name another instance). The gateway refuses
  appOS's own hosts (`*.auiusercontent.com`, `*.assistant-ui.workers.dev`)
  and private or special-use names even when `appos.network` lists them.
  The cloud's own fetches (DID documents, feeds, bundles) are GETs to public
  https hosts on 443, without redirects or credentials.
- **Old SDKs** (before build 2 of Draw) asked for a token with
  `appos:cloud-token` and fetched the old path. Such a build can't use its
  cloud, and its SDK drops reply details (its "Update to join" sheet read
  "Draw undefined"), so the shell installs the newest build the cloud holds
  (`GET /api/cloud/bundles/<did>/latest`) itself, as a verified update, and
  the frame reloads with it. With no newer build it answers `unavailable`.
  Current SDKs say "needs a newer Draw" when an update-required has no
  version.

## Instances and sharing

- `cloud.instance(Class)`: the caller's own instance, named
  `user / app / Class / user id`. Nobody else reaches it.
- `cloud.room(Class, name)`: a room, named `room / app / Class / name`.
  Whoever opens it first owns it. A user owns at most 50 rooms per app.
- Members: the owner adds and removes user ids (`_members`). Only the owner
  and members reach the room. Everyone else gets `403 not-member`.
- Invite key (`_invite`): members read the room's key, and the owner rotates
  it (`POST`). Rotating it ends every older link. `_join { key }` with the
  current key makes the caller a member. The comparison is constant time.
- Share links:

  `https://<dashboard>/a/<app DID>/<room>?h=<bundle hash>#k=<room key>`

  - `h` is the SHA-512 of the inner `.wbn`, hex. It is a hint: which build
    to fetch when the recipient has no copy. It is never a requirement.
  - `#k` stays in the fragment, so it never reaches a server log.
  - `cloud.shareLink(room)` builds one.

## Opening a link

Opening a link just runs it (decision 19, "Files" below). The `/a/…` route
resolves the bundle in this order. Every bundle is fully verified
(signature, the DID's keys, label, `appos.did`) before it runs:

1. **Already on this device.** Used as is, unless the cloud holds a newer
   build (the link's `h`, or the newest it has); that build is installed as
   an update first.
2. **The appOS cloud.** Public and read-only: the newest build it holds
   (`GET /api/cloud/bundles/<did>/latest`) when it is higher than the link's
   `h`, else `h` (`GET /api/cloud/bundles/<did>/<hash>`). The dashboard
   checks the hash.
3. **The publisher's feed:** the DID document's
   `{ "type": "AppOSUpdates", "serviceEndpoint": ".../updates.json" }`
   service entry, highest version.

The room becomes a cloud grain (a file) on this device, or reuses the one
it has for that room, and opens in a tab. It lands in Recent on Home; "Add
to Home" keeps it in the app's launcher. There is no install sheet: the
tab's tooltip and App info show the publisher, and the backend can only
reach the hosts its signed manifest lists.

If the user is signed out, the app's own sheet says "Sign in with
assistant-ui to join". Sign-in returns to the link with its `#k` (kept in
sessionStorage across the redirect).

## Files (grains)

A grain is one instance of an app: local to a device, or a cloud room. It
references the app's code, the verified bundle the dashboard caches. Home
is a collection of launchers (one per app, listing its grains, with New)
and folders; grains opened from links and files sit in Recent
(`src/lib/grains.ts`, `src/pages/Dashboard.tsx`).

- **Store:** the dashboard's IndexedDB `grains` (v4): `{ id, app, did,
  kind, room?, link?, title?, from, primary?, kept, createdAt, openedAt? }`.
  Home's layout is `home-layout` in `meta`: app launchers and folders.
- **Origins:** every grain of an app runs on the app's origin,
  `label(DID)`, so the cloud's token and origin rules are unchanged. Local
  grains share that origin's storage; the SDK tells the app which grain it
  runs (`appos.grain()`) so it can keep them apart. A cloud grain's room is
  `grain.room`.
- **New:** a cloud grain (a fresh room, `g-…`) when signed in and the app
  declares a backend, else local. From inside an app: `appos.newGrain()`.
- **Live files:** a local grain with `live: { id, key }` keeps its data in
  the cloud and syncs it with everyone who has its link (see "Live files"
  below). Home shows it as Shared.
- **File links (old):** `/a/<app DID>/<name>#d=<data>` (base64url, up to
  256 KB) opens this device's local grain for that link (`link: <name>`),
  made on first open in Recent, and lands the app on `/#appos-data=<data>`,
  which the SDK hands over once (`appos.launchData()`). Reopening the link
  reopens the same grain; the app fills it only when it's new. Links shared
  before live files keep opening; Markdown makes live files now.
- **Migration** (once per device): every installed app becomes a launcher
  with one grain whose id is the app's id and which is `primary` (it owns
  the origin's data from before grains). Tabs, `/apps/<id>` links and data
  stay. Apps that were open only from a link go to Recent.
- **Deleting:** a confirm, then the grain goes. A local grain that was the
  app's last erases the origin's storage (boot page `appos:erase`: local
  and session storage, IndexedDB, caches, OPFS, cookies, and the sandbox's
  copy of the bundle). One of several is reported to the app at its next
  launch (`appos.onGrainRemoved`). A cloud grain leaves the device; the
  room and its data stay for its members (instances aren't deleted yet).
- **Garbage collection:** app code that no grain and no launcher references
  is removed from the dashboard's cache.

## Live files

A live file is a file whose data lives in the appOS cloud. It has no owner
and needs no account: the link is the capability (decision 25). Whoever has
it can open the file and edit it.

```
https://appos.assistant-ui.workers.dev/f/<id>#k=<key>
```

- **id:** 8 random bytes, base64url (11 characters). It names the file.
- **key:** 16 random bytes, base64url (22 characters, 128 bits), in the
  `#fragment`. Browsers never send the fragment, so the key never reaches
  a server log, an analytics pipeline or a `Referer`. The cloud stores only
  its SHA-256 and compares hashes in constant time. A wrong key, no key and
  an unknown id all answer the same 404.
- Why id + key, not one long random id: a long id in the path is sent with
  every request and lands in Cloudflare's request logs and in the browser's
  `Referer`. With the key in the fragment, a leaked log line or path names a
  file but can't open it. It is also the scheme canvas sharing already uses
  (`/share/<id>#k=<key>`).
- **Write access:** everyone with the link, including deleting the file.
  There is no read-only link, no owner, no ACL and nothing to revoke. To
  stop sharing, delete the file or make a new one.

**Data.** One text value in the app's own format (Markdown, JSON, …) and a
revision number, in one `LiveFile` Durable Object per file
(`cloud/livefile.ts`), next to the app's DID and the creator's build hash
(a hint for devices that don't have the app). A write replaces the text and
the last one wins; the cloud sends it to everyone else who has the file
open. No merging: two people typing in the same second overwrite each other.

**Routes** (dashboard worker → ShellEntry; no sign-in, cookies never sent):

| | |
|---|---|
| `POST /api/cloud/files` `{ app, data, hash? }` | → 201 `{ id, key }` |
| `GET /api/cloud/files/<id>` with `x-appos-file-key: <key>` | `{ app, hash, rev, data }` |
| `GET /api/cloud/files/<id>/connect` | WebSocket, key in the subprotocol `appos.file-key.<key>` |
| `PUT /api/cloud/files/<id>` `{ data, baseRev? }` with the key | `{ rev }`, sent to everyone who has it open. With `baseRev` and a newer file: 409 `{ rev, data }`. For agents (the dev relay's documents API). |
| `DELETE /api/cloud/files/<id>` with `x-appos-file-key: <key>` | 204; open sockets close with 4000. Whoever may edit may delete. |

The socket sends `welcome { rev, data, peers }` first, then `data { rev,
data }` for others' writes, `ack { rev }` for yours and `peers { peers }`.
Clients send `put { data }`. Only the dashboard's own page may create or
connect (`Origin`); other sites get 403.

**Opening** `/f/<id>#k=<key>` (`src/pages/FileOpen.tsx`): the shell reads
the file's app, gets the app like a share link does (this device's copy,
the cloud's newest build, or the publisher's feed; always verified), keeps
one grain for the file in Recent and opens it. The shell holds the socket
(`src/livefile/serve.ts`) and relays it to the frame over a port, with
reconnects.

**SDK:**

```ts
const { url } = await appos.shareFile(text); // moves this file to the cloud; its link
const file = await appos.liveFile();          // undefined when the file isn't live
const text = await file.loaded();
file.onChange((text) => show(text));          // someone else's write
file.save(text);                              // resent after a reconnect until confirmed
file.onStatus((s) => …);                      // connecting, live (peers), offline
```

**Limits** (`src/livefile/protocol.ts`):

| | |
|---|---|
| File size | 512 KB of UTF-8 text (one WebSocket message stays under 1 MB) |
| New files per client IP (IPv6: per /64) | 30 an hour, 200 a day; then 429 with `Retry-After` |
| Garbage collection | a file nobody opened (GET or connect) for 90 days is deleted by its own alarm; never while someone has it open |
| People with one file open | 50 |

## Versions

"Newer" means a higher `appos.build` everywhere below
(`src/lib/swbn/release.ts`). Apps without builds compare dot-versions, and
any build is newer than any of those. `version` is display text.

**One origin, one active version per device.** The sandbox already refuses
to run a build older than one its origin ran. The share-link path never
installs an older build over an installed one.

Frontend: `appos.version`, `appos.previousVersion` and
`appos.onUpgrade(from, to)`, which runs once on the first launch after an
update. Keep local data versioned: an IndexedDB `version` with
`onupgradeneeded`, or a schema key in localStorage that `onUpgrade` migrates.

**Backend: each instance runs one version and decides on upgrades itself.**

- The first client's build starts the instance.
- Every request carries the client's version, build and hash
  (`x-appos-client-version`, percent-encoded; `x-appos-client-build`;
  `x-appos-client-hash`). Clients of any build connect; an older or equal
  client is served by the running build.
- If a newer client connects, the host checks its trusted feeds: the
  running version's `appos.update` (the stable channel; other channels in
  `appos.channels` are not trusted for upgrades), and its DID document's
  `AppOSUpdates` service entries. The host fetches these itself and never
  reads a feed a client sends (including the newer bundle's own
  `appos.update`). If the client's build is listed, the host upgrades by
  itself. It uses the copy it
  holds when the feed entry's `hash` matches; otherwise it fetches the
  entry's `src` and verifies it. `appos publish` writes `hash` into
  `updates.json`.
- Not listed, or no feed:
  - **Rooms:** the upgrade waits for the owner. The newer client gets
    `409 upgrade-pending`: "This room runs Draw 1.1.0; the room owner must
    approve 1.2.0". The owner sees "Room wants to update Draw to 1.2.0 (not
    in the published feed)" with Approve and Deny (`room.open()`, or
    `_upgrade`). If denied, the room keeps its version and the requester gets
    `upgrade-denied`. A request for a newer version replaces a denied one.
    Older or equal clients keep working throughout.
  - **A user's own instance:** the user is the owner, so their newer client
    approves it implicitly.
- Every upgrade:
  - must be signed by a key the instance trusts: the DID's current keys
    include the signer, and the signer is pinned or endorsed by a pinned key
    (`checkIdentity` with the running identity; no takeover in the cloud);
  - must be a higher build. Nothing moves an instance to a lower one;
  - restarts the facet with the new class, then calls `onUpgrade(from, to)`.
- If the running version's `minClient` (a build number, or a dot-version
  for apps without builds) is above the client's build, the
  client gets `426 update-required` with the running hash. The SDK's "Update
  to join" sheet fetches that build from the cloud, installs it as a
  verified update, and reloads.
- Statewire rooms also negotiate their wire version (`Statewire-Version`,
  `Statewire-Protocol`) on top of this.

## The client SDK (`appos-cloud`)

```ts
import { appos } from "appos-cloud";

const cloud = await appos.cloud();            // throws CloudError "signed-out" (and shows the sheet)
cloud.user;                                    // the user's id
const mine = cloud.instance("Notes");
await mine.call("add", "milk");                // RPC
await mine.fetch("/list");                     // the class's fetch()
const ws = await mine.websocket("/live");       // a WebSocket-like BackendSocket
await backend.fetch("/instance/Notes/list");   // the handle under all of these (no URL)
const room = cloud.room("Board", "kitchen");
await room.open();                             // info; shows the owner a waiting upgrade
await room.join(key);
await cloud.share(room, otherUserId);          // owner: add a member
const url = await cloud.shareLink(room);       // copy and send
await room.rotateInvite();                     // old links stop working
appos.launchRoom();                            // { room, key } when a share link opened the app
appos.onUpgrade((from, to) => migrate(from, to));
```

The SDK asks the shell over postMessage (`appos:hello`, `appos:cloud`,
`appos:backend` with the handle's port, `appos:share-link`, `appos:sign-in`,
`appos:update-from-cloud`). The shell
answers only frames it opened, on their own origin. The SDK shows its own
sheets for sign-in, "Update to join", a pending upgrade, and the owner's
Approve and Deny.

## Statewire, the recommended sync (`appos-statewire`)

Backends are generic; Statewire is the default for shared state.

```ts
// backend
import { StatewireRoom, durable } from "appos-statewire/server";
const BoardHost = resource((restored) => {
  const [state] = useStatewireState(() => restored ?? { strokes: [] });
  const commands = useStatewireCommands({ add(stroke) { state.strokes.push(stroke); } });
  return durable(state, commands);
});
export class Board extends StatewireRoom((restored) => BoardHost(restored)) {}

// frontend
const { state, commands } = useStatewire({ transport: cloudTransport(room) });
```

- `StatewireRoom` is `@statewire/cloudflare`'s `StatewireDurableObject`.
  Its `authorize` returns `{ user }` from the verified caller, so commands
  read `this.caller.auth.user`. The snapshot persists in the instance's
  SQLite (1 s debounce).
- `cloudTransport(instance)` is `StatewireHttp` on `<instance>/sw`. It adds
  the app token and the build headers to every request, `/frames`
  included, because Statewire sends only its lease there. It shows the
  SDK's sheets on cloud refusals.
- No API gaps needed an adapter beyond that: facets have the DO
  storage and WebSocket APIs `@statewire/cloudflare` uses.

## Quotas and limits

| | |
|---|---|
| Request body from a frame | 1 MB |
| CPU per invocation of app code | 5 s (`limits.cpuMs`) |
| Subrequests per invocation | 50 |
| Instance storage (facet SQLite) | 64 MB; above it, writes get 507 (checked every 25 writes) |
| Rooms a user owns per app | 50 |
| Members per room | 100 |
| Bundles kept per app | 50 |
| Backend module | 4 MB; bundle 32 MB |
| Schedules | 100 pending per instance |
| Notifications | 30 per instance per hour; 100 kept per user |
| Live files | 512 KB each; 30 new per IP an hour, 200 a day; deleted after 90 days unopened ("Live files") |

## Logs

- The supervisor logs one JSON line per request: app, kind, class, call,
  status and ms. It also logs upgrades, refusals and joins.
- App `console.*` output and exceptions reach Workers Logs through a tail
  (`Tail`).

## Security tests

These run in CI under `wrangler dev`, against a mock accounts issuer.
`tests/cloud/api.spec.ts` and `tests/unit/cloud.test.ts` cover:

- no path on an app's origin reaches a backend, even with a valid token
  (404 `no-fetch-path`);
- handle requests from an app frame's origin, another app's or another
  site's, or cross-site, get 403; the person's cookies alone get 401;
- the shell's path mapping never leaves `/api/cloud/app/v1/` (dot
  segments, `%2e`, `//host`, backslashes, control characters);
- the gateway refuses appOS's own hosts;
- forged, edited or garbage tokens get 401;
- unsigned bundles, tampered bundles, and bundles whose manifest names
  another DID are refused; an unknown hash never runs;
- lower versions: deploy verification refuses a rollback, and an instance
  never moves down;
- a non-member can't reach a room, and a wrong key or a rotated key is
  refused;
- network `none` can't fetch, and an allowlist blocks other hosts and plain
  http;
- RPC can't call platform or lifecycle methods;
- upgrades: an unlisted member upgrade is held for the owner; deny keeps the
  old version; approve upgrades; a listed version upgrades itself; a feed
  the client brings is ignored; a new key the instance doesn't trust is
  refused.

`tests/cloud/draw.spec.ts` (browser, three contexts):

- sign-in;
- Draw installed and drawn on, through the backend handle;
- inside Draw's frame, a plain `fetch` of `/__appos/cloud/…` gets 404 and
  one to the shell's `/api/cloud/app/…` is blocked;
- a second tab in sync;
- a share link opened signed out and without installing, then sign-in,
  join and live strokes both ways;
- the link opens as a grain in Recent, without a sheet; Add to Home;
- "New board" makes a new cloud grain, its own room and tab;
- a wrong `#k`, a rotated key, and a bad or unknown build hash.

## Out of scope in v0

- **Local mode** (the backend running in the browser for offline or
  anonymous use).
- **Web Push:** `notify()` stores notifications for the dashboard.
- **Takeover in the cloud:** a backend whose keys changed without
  endorsement can't upgrade existing instances.
- **Platform key rotation:** it lives in `KeyStore`, and rotating it signs
  everyone's apps out of their tokens (an hour at most).
- **Deleting instances and rooms,** and per-app usage dashboards.

## Operating

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm cloud:deploy        # before the sandbox and the dashboard (they bind to it)
pnpm test:cloud          # the cloud suites, local
```

- CI deploys the cloud, then the sandbox, then the dashboard. The smoke
  check includes `https://appos.assistant-ui.workers.dev/api/cloud/app/v1/health`.
- The CI token (Workers Scripts Edit, Workers Routes Edit) covers the cloud
  worker, its Durable Objects, the Worker Loader binding and secrets. No new
  scopes are needed.
- Production sign-in: the `ORIGIN_WORKERS` rule (assistant-internal#446)
  is live, and the "Worker key" workflow registered the first key on
  2026-11-16. It rotates monthly (the 1st, 04:41 UTC); run it by hand for a
  leaked key. Without `AUI_ORIGIN_CLIENT_KEY`, the dashboard falls back to
  no sign-in.
- Live checks after a deploy: `APPOS_LIVE=1 pnpm exec playwright test -c playwright.cloud.config.ts --project live`.
