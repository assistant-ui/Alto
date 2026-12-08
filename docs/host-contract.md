# The appOS host contract

What every appOS host gives an app's LiveWorker and its clients. An app is written against this page and nothing
else: it has no code for a particular host, and it behaves the same on each. A difference an app or a CLI
can see between two hosts is a bug in a host.

Two hosts exist:

| | appOS cloud | A personal host (nomOS on a Mac) |
|---|---|---|
| LiveWorker runtime | Durable Objects (a facet per LiveWorker) | Pinboard (a pinned instance per LiveWorker, its own process) |
| Storage | the Durable Object's SQLite | Pinboard's SQLite file per instance |
| Wake primitive | the Durable Object alarm | Pinboard's `ctx.alarm` |
| Blob objects | an R2 bucket, a prefix per LiveWorker | plain files, a folder per LiveWorker |
| Auth adapter | assistant-ui accounts (`accountsAuth`) | the host's one account (`singleUserAuth`) |
| Public origin | `appos.assistant-ui.workers.dev` | the host's own URL |

Everything below the table is the same. The shared parts are one implementation each, in this repository,
and a host other than the cloud takes them from the host kit (`pnpm host:kit`, `host/kit.ts`):

- the platform module that wraps an app's class and gives it `env.appos` (`cloud/runtime.ts`);
- bundle verification (`cloud/deploy.ts`), whose record carries what a host reads of the manifest (`appos.mcp`,
  `appos.embeddable`, `appos.network`). The kit's `verifyDeploy` refuses an app whose `appos.network` is `"public"`
  (`DeployError` `network-public`): only the cloud runs one, behind its Gateway (`cloud/egress.ts`), since a host
  beside a LAN can't keep it off private addresses. A host enforces a listed `appos.network` itself;
- schedules (`cloud/schedules.ts`);
- blob storage (`cloud/blobs.ts`; `fileBlobObjects` for a host that keeps files on its own disk);
- a person's Atmosphere account for `env.appos.atproto` (`AtprotoAccountCore`, cloud/atproto-client.ts);
- the auth adapter interface and the single-account provider (`cloud/auth.ts`);
- app tokens (`cloud/token.ts`) and the request checks (`cloud/routing.ts`).

A shell other than appOS's that shows one app's page inside another's (`appos:embed`) takes the embed host for the
browser from the same command (`pnpm host:kit --web-out`, `src/lib/embeds.ts`), passing in how it finds an app, starts
a page's frame and reports a page that didn't show.

Where a runtime lacks something below, it is added to the runtime (Pinboard: harness-sdk). An app is never
changed for a host.

## 1. The LiveWorker

A class the app's signed bundle exports, one instance per LiveWorker, with:

- **Storage.** `this.ctx.storage.sql.exec(query, ...bindings)` (rows through `.toArray()`) and
  `this.ctx.storage.kv` (`get`, `put`, `delete`): real SQLite, the LiveWorker's alone. Writes made in one
  synchronous turn commit together. The host never reads it; the app never sees the host's.
- **Requests.** `fetch(request)` with the platform's headers: `x-appos-user` (the verified person's id),
  `x-appos-roles` (`owner`, `editor` or `viewer`), and for an agent's or a CLI's token `x-appos-via` (`cli`, `mcp`
  or `git`) and `x-appos-grant` (the agent's grant, which tags its WebSockets so revoking it closes them; docs/oauth.md), and
  `x-appos-agent` (the agent's name, `nom`) where the sign-in names one: a personal host's CLI is always an agent's ("People" below), and the cloud
  sets none. The host strips anything a client sent under `x-appos-*`,
  `authorization` and `cookie`. Request bodies up to 1 MB. **Response bodies may stream** (a `ReadableStream`,
  e.g. `text/event-stream`) for as long as the client holds the request; the host passes chunks through as
  they are written and tells the LiveWorker when the client went away (`request.signal`, or the stream's cancel).
  The cloud's answer to a person's request also says their role now, `x-appos-role` (none when they hold
  none), in place of any the app set; the shell tells the app's page when it changed (`appos.onAccess`). A host
  may send it too; one that does replaces any value the app set. Without it, the page hears only a lost role (a 403
  `not-member`).
- **RPC.** `POST …/_rpc { method, args }` calls a method of the class; reserved names can't be called
  (`RESERVED_METHODS`).
- **`env.appos`**, from the first request on:

  | | |
  |---|---|
  | `identity` | `{ app, user, roles }` for the request being handled; the owner outside one |
  | `instance` | `{ className, name, owner }` |
  | `caller()` | the verified caller, or undefined: `{ user, roles, role, via?, agent? }` |
  | `passport` | `validate(request)` → `{ provider: "appos", credential, sub, scopes, claims: { app, roles, via?, agent? } }` or `null`: the platform's stamp on a request as a Passport principal, read from the `x-appos-*` headers the host set |
  | `origins` | the shell origins whose pages reach this LiveWorker, or undefined: a host passes them as `info.origins` when it attaches the LiveWorker (`__apposAttach`), and the cloud passes `APPOS_SHELL_ORIGINS` |
  | `version` | the build now running |
  | `schedule(delayMs \| Date, data, { key }?)` → id | runs `onSchedule(data, { id, attempt })` later, **at least once**; with a key, replaces the LiveWorker's pending schedule with that key ("Schedules" below) |
  | `cancelSchedule(id)` | |
  | `notify({ title, body?, user? })` | a notice to a member (the owner by default); 30 an hour per LiveWorker |
  | `members()` | `{ owner, members, roles }` |
  | `profiles()` | `[{ id, role, name?, image? }]`: who the members are to show; never an email |
  | `webhookUrl()` | a public URL whose POSTs run `onWebhook(request)` with no caller, only while the file's owner has it open to the web (docs/backend.md, "Open to the web"); otherwise it throws `not-allowed: …` |
  | `signUrl(path, { ttlSeconds }?)` | a URL of `path` under the file's address that GET and HEAD reach with no sign-in until it expires (docs/backend.md, "Signed URLs"), only while the file is open to the web (else it throws `not-allowed: …`); undefined where the file has no address |
  | `blobs` | the LiveWorker's files: `put`, `get`, `head`, `delete`, `list` ("Blobs" below); undefined on a host whose platform has no blob calls, so an app checks for it |
  | `atproto` | the calling person's Atmosphere account, for a build that declares `appos.atproto`: `whoami`, `getRecord`, `listRecords`, `createRecord`, `putRecord`, `deleteRecord`, `uploadBlob`, `fetchHandler`, `agent` ("Atmosphere accounts" below); undefined on a host whose platform has no `atproto` call |
| `host` | `call(name, payload)` → the host's JSON answer: the host's own services for this app, by name. Undefined where the host offers none (the cloud offers none), so an app checks for it. A host that offers calls attaches the LiveWorker with `info.hostCalls: true` and answers `platform.hostCall(name, payload)`; names and payloads are between that host and the app, JSON only. For a name it does not offer, a host answers `{ refused: "unknown_call", message: "This host has no <name>." }` and never throws, so an app can tell a missing service from a failed one (the Board app answers its own caller `capability_off`) |

- **Lifecycle methods the host calls:** `onSchedule(data, { id, attempt })`, `onUpgrade(from, to)`,
  `onWebhook(request)`, and `onMcp(request)` for every request at `/mcp`: the platform module hands it there (never
  to `fetch()`), with the caller, and only with a verified one. A host answers `/mcp` with 404 `no-mcp` for a build
  that doesn't declare `appos.mcp`, and `GET /agent` for one that does (docs/backend.md, "MCP"). Kit version 11. Kit version 12: `x-appos-agent` (`caller().agent`) and agent logins ("People"). `onUpgrade` runs once per move to a higher build, before anything else reaches that build,
  whichever request comes first; `from` is the build that last ran. A host keeps that build in its own durable state
  (not with the request that moved it) and runs the hook again before the next call when it throws. A LiveWorker's
  first build runs none.
- **`title()`**, optional: the file's name, a string. The shell's Open sheet calls it through `_rpc` as the
  person picking, and shows it; nothing stores it.
- **Limits** (the same numbers on every host): 5 s of CPU per invocation, 256 MB storage, 100 pending
  schedules of 16 KB each, 100 members, 1 MB bodies. CPU is the one limit an app plans for. A host may also
  stop a call by the clock, never sooner than 30 s (a streamed response is not one call: it lasts as long as
  its client holds it).

### Blobs

For what doesn't belong in SQLite: files people attach. One implementation of the rules (`Blobs`); a host gives
it its own SQLite for the LiveWorker (the index) and an object store for the bytes (`BlobObjects`: `put`, `get`,
`delete` of named objects). An app never learns which store it is.

| | |
|---|---|
| `blobs.put(key, bytes, { type?, append? })` → `{ key, size, type, parts, at }` | Writes a blob's first part; with `append: true`, its next. Without `append` a blob of that key is replaced. |
| `blobs.get(key)` → `{ key, size, type, parts, at, body }` or null | `body` is a `ReadableStream` of the whole blob. |
| `blobs.head(key)` → the same without `body`, or null | |
| `blobs.delete(key)` → boolean | |
| `blobs.list({ after?, limit? })` → infos, oldest first | One page: at most `limit`, 1,000 unless asked and at most. The cursor is the last blob of a page: pass it as `after` for the next (its `at` and `key` are read, so it works after that blob is gone). A shorter page is the last. Called with nothing, the first page. |

- **Keys** are the LiveWorker's own names: 1 to 128 of letters, digits, `.`, `_`, `-`, a letter or digit first. A
  blob belongs to one LiveWorker; no other LiveWorker, of this app or another, can name it.
- **Sizes.** A put is at most 1 MB, the size of a request body an app can receive, so a larger file arrives
  in parts and the app appends them in order. A blob is at most 1 GB; a LiveWorker's blobs at most 1 GB and 10,000
  until its owner gives it more room (below). Over a cap the put throws with a message that starts with its code
  (`too-big`, `full`, `bad-key`, `no-blob`).
- **Room.** Each host says how much room it can give one LiveWorker's blobs when its owner allows it: `most`, passed
  to `Blobs` (`new Blobs({ exec, objects, most })`, kit version 16). The cloud gives up to 20 GB (R2). A host that keeps
  plain files gives what its disk policy allows (nomOS: 100 GB), and may pass a smaller `most` later as its disk fills: a grant past
  it counts as `most` until it gives more again. A host that passes none gives nothing past 1 GB. Every host:
  - answers `_info` with `storage: { bytes, blobs, most }` (`Blobs.room()`): the room now, the blobs it allows (10,000
    a GB) and its most; `null` where it keeps no blobs. A shell finds no `storage` on an older host and treats it as
    one that gives nothing;
  - takes the shell's `POST _storage { bytes }` (`Blobs.setRoom`), its owner's answer to appOS's prompt or App info's
    "Take back": owner only (403 `forbidden`), never from a CLI's or an agent's token (403 `forbidden`), never from an
    app's frame (the shell's relay refuses it). More room only for a build that declares `appos.storage` (409
    `not-declared`); past `most`, 409 `host-limit` with `most`; up to 1 GB is the 1 GB every LiveWorker has. It
    answers `{ storage }`;
  - keeps the grant where the index is (`Blobs` keeps it in the same SQLite), and drops it with the blobs when the
    LiveWorker is deleted for good (`clear()`).
  A put checks the room against running totals of the index (`blob_totals`, written in the same synchronous turn as
  the row), never a sum over every blob; `Blobs` counts them once from the index where they are missing.
  Lowering it never deletes anything: blobs over the room stay readable, and a put past it fails `full` until the app
  deletes enough. An app asks with `appos.requestStorage(bytes)` on its page (docs/backend.md, "More room for
  files"), and the same request on a host that gives nothing, or not that much, is refused `host-limit` before anyone
  is asked.
- **Types.** `type` is what the app says it is (a media type); anything else is kept as
  `application/octet-stream`. The host does not sniff or serve blobs itself.
- **Reading** goes through the LiveWorker: it answers a request with `body` as a streamed response, after deciding
  who may read. There are no URLs to a blob: none is signed, none is public.
- **Lifetime.** Blobs go when the LiveWorker is deleted for good. Nothing else removes them: the app deletes what it
  no longer references.

### Schedules

One implementation (`Schedules`). It keeps its table in the host's own SQLite for the LiveWorker and needs one
thing from the runtime: "wake me at T, at least once" (`setAlarm`), then `run(deliver)` when it fires.
A schedule's row goes only after `onSchedule` resolved; a throw is retried after 5 s, doubling up to 5 min,
300 times, then dropped. Handlers are idempotent. A runtime's wake may itself fire twice; that changes
nothing.

- **Pending.** The cap (100) counts the LiveWorker's pending schedules. The one whose handler is running is not
  pending: it doesn't count, so a handler that re-arms itself always can, even at the cap. Its row still goes
  only once the handler resolved, and a throw makes it pending again for its retry.
- **Keys.** `schedule(when, data, { key })` replaces every pending schedule of the LiveWorker with the same key, in
  the same write: the new one keeps its own time and data, gets a new id, and the replaced ones never run. A
  replace that frees a place goes in at the cap. A key is a string of 1 to 256 characters; it never replaces the
  schedule being delivered. A LiveWorker that keeps one timer (a heartbeat, a next wake) passes one key and never
  tracks ids.
- **No key** replaces nothing: two schedules with the same data are two schedules, each delivered and each
  counted. A host never merges them.
- A host's platform passes the third argument through to `Schedules.schedule(at, data, options)`. Kit
  version 9 adds it.

### Atmosphere accounts

`env.appos.atproto` (apps/docs/content/01-spec/10-atproto.md) is the platform module's (cloud/runtime.ts) on every
host; the host answers its one platform call, `platform.atproto(ticket, request)`, and the kit gives it the rest:

- **Who is calling.** For a build that declares `appos.atproto` (or `appos.github`), the host gives each request into
  the LiveWorker a random caller ticket, `x-appos-ticket`, or `ticket` on an RPC's caller, and maps it to the person
  only while that call runs. `platform.atproto` takes the ticket, never a person: an unknown or expired one answers
  `{ refused: "no-caller" }`, as from `onSchedule`, a webhook or the open web.
- **The account.** One `AtprotoAccountCore` per person (host kit), over the host's own storage for that person
  (`AtprotoStore`: synchronous `get`, `put`, `delete`) and its own sealing (`seal`, `open`: AES-GCM with a secret only
  the host holds, bound to the person). `platform.atproto` answers `core.call({ app, declared }, request)`, `declared`
  being the build's `atproto` from its deploy record. The session never leaves the core.
- **The client.** A host the internet reaches over https is a confidential client, as the cloud is: its own ES256 key
  (`AtprotoClientConfig` `confidential`), and its client metadata served without sign-in at
  `<origin>/atproto-client/<scope>.json` (`scopeOfClientPath` reads the scope from the path, `atprotoClientMetadata`
  makes the document). Any other host is a loopback client (`loopback`, a `redirectUri` on `http://127.0.0.1:<port>`):
  nothing to serve, but only a browser on the same machine can finish the sign-in, and the PDS keeps its sessions two
  weeks at most.
- **Connecting.** The host's own Settings starts and finishes the sign-in (`startConnect`, `finishConnect` with the
  query the PDS sends back to the redirect), disconnects, and keeps each app's decision (`setPolicies`). A host whose
  sign-in names a linked Atmosphere account passes it to `link`; a personal host has none, and whoami answers only once
  the person connects.
- **The shell.** A shell that frames the app answers `appos:atproto` and sends `appos:atproto-changed` (section 8).

## 2. People

- **Auth adapter.** A host plugs in one (`AuthAdapter`): `verify(accessToken)` answers the person
  (`{ id, name?, image? }`) or null, and `handle(request)` serves the provider's routes. The contract a
  client sees is the same for every adapter:
  - `POST /api/auth/device/code`, `POST /api/auth/device/token`, `POST /api/auth/device/revoke`: the
    device grant (RFC 8628) for CLIs; the person approves the code on a page the provider names;
  - `GET /api/auth/oauth2/userinfo` with the access token;
  - access tokens are short-lived; refresh tokens rotate.
  A CLI signs in with `aui-auth/cli`, `cli({ issuer, clientId: origin, audience: origin, app: origin })`:
  against the cloud the issuer is accounts; against a personal host it is the host's own origin, and the audience is
  the DID of the app the CLI signs in for (it goes as the grant's `resource`), since a login there is for one app. A
  CLI keeps one sign-in per host in the cloud and one per app on a personal host. A CLI given
  only a URL on a host finds the issuer there: `GET <origin>/.well-known/oauth-protected-resource` (RFC 9728)
  lists it in `authorization_servers`; a host that serves no such document is its own issuer.
- **A personal host's CLI is an agent** (`singleUserAuth`, AUI-522). Every device login there is one of the person's
  agents, never the person: on the approve page the person names the agent (`AGENT_NAME`: lowercase letters, digits
  and dashes, `nom`) and approves it for the one app the CLI asked for (`pending(code)` gives its `app`; for an older
  CLI, which names none, the person picks the app): `approve(code, { agent, app })`. Kit version 15. The login
  (`Login`: its id, agent, app, the device the CLI named, when it was approved and last renewed) keeps its id, agent
  and app through every refresh; its access tokens name it (`sid`) and are good only while it lives. The host lists
  them (`logins()`) and ends one (`revoke(id)`) on the person's own page; ending one ends its access and app tokens at
  once. A LiveWorker
  sees such a CLI as its person with `x-appos-via: cli` and `x-appos-agent: <name>` (`caller().agent`): an app
  that tells the person from their agents reads it, and nothing the agent sends passes for the person in person. Its
  role is the person's, as an agent's is in the cloud: an app that ignores `via` gives it what it gives them.
- **Host logins** (kit version 17). A CLI may ask for host actions instead of an app: `scope` at `/device/code` names
  them (`AGENT_SCOPES`, `agentScopes`; the OpenID ones, which have no colon, are not actions). Such a login is the
  agent's for exactly those actions and no app: `pending(code)` gives its `scopes`, the approve page shows each with
  its description, and the person approves them as asked (`approve(code, { agent, scopes })`; never more, never
  fewer, never as an app login). An action the host doesn't know, or actions and an app at once, gets 400
  `invalid_scope` and no code. Its `Login` has `scopes` and no `app`, so the token trade refuses it for every app
  (`wrong-app`). The actions are in "Host actions" (section 3); a new one is a line in `AGENT_SCOPES` and its route.
- **Ids.** The id a LiveWorker sees for a person (`x-appos-user`, `identity.user`, `instance.owner`, `members()`,
  `profiles()`) is the adapter's `Person.id`, the same string on every request and in every LiveWorker of that
  host. How a host keys its own records is its business. A host that used a fixed name for its one person
  (nomOS: "simon") keeps its records and maps at the LiveWorker boundary: what goes into a LiveWorker is the adapter's
  id, and an id coming back from a LiveWorker (a grant, a notice's `user`) is mapped the other way. Re-keying its
  records is optional and can come later; no LiveWorker notices either way. The id must never change for data an
  LiveWorker already holds, so the mapping goes in before the first LiveWorker stores a member id.
- **Roles.** `owner` (whoever made the LiveWorker), `editor`, `viewer`. The owner grants by id (`_members`);
  invite keys per role (`_invite`, `_join`); `_profiles` for a frame. A host with one account has one
  person: grants and invites exist and have nobody else to name.
- **Profiles** come from the adapter's person at the time of their requests.

## 3. Clients

- **The shell** (a signed-in appOS page) sends an app's requests with a credential the app never sees. It finds a
  personal host's sign-in from its address: `GET <origin>/.well-known/oauth-authorization-server` (RFC 8414, CORS
  for any origin) names the host's own origin as `issuer`, its `authorization_endpoint` on that origin, the
  `token_endpoint` `<origin>/appos-host/v1/token`, and `code`, `S256` and `ES256` among what it supports. A host
  that stays up (a home server, a VPS, not a computer that sleeps) adds `appos_always_on: true`: the New dialog
  counts it as a server for an app that asks for one (`appos.placement: "server"`), whatever its name, and any other
  host as a device. The shell reads the document again each time it starts. The token answer may say who signed in
  (`account: { name?, email?, picture? }`) for the shell's account list. Kit version 15 (`discoverHost`,
  `parseHostInput`, `hostAccount`). Details: the Docs app's "LiveWorkers" page, "Other hosts".
- **A CLI** trades its device access token for an app token and calls the LiveWorker by one URL:
  - `POST <host>/api/cloud/cli/token` with `Authorization: Bearer <device access token>` and
    `{ "app": "<DID>" }` or `{ "url": "<an actor's CLI URL>" }` → `{ token, user, app, exp, expiresAt, lifetime }`;
    on a personal host only for the app its login was approved for (403 `wrong-app` for another), and the app
    token names that login (`sid`), so it ends when the login does;
  - the LiveWorker's CLI URL is `<host>/api/cloud/cli/app/<DID>/actor/<actor id>`; its routes sit under it, with
    `Authorization: Bearer <app token>`;
  - never from a browser: a request with `Origin`, `Sec-Fetch-Site` or (on the token route) `Cookie` is
    refused with 403 `browser`.
  - A CLI makes a LiveWorker with `x-appos-client-hash` of a build the host holds (else 409 `bundle-unknown`).
    It runs that build from the start, so the CLI can call it at once.
- **Host actions**, for a host login (section 2), at `<host>/api/cloud/cli/host/…` with
  `Authorization: Bearer <device access token>`, never from a browser (403 `browser`, as above). An app login, or a
  host login without the action's scope, gets 403 `scope`. The host records each action it takes (when, the login,
  its agent, the action, the app and the file) and shows the record with the login ("The person's sign-ins" below).
  - `GET …/host/apps` (`apps:list`) → `{ apps: [{ did, version?, build?, classes, home? }] }`: the apps this host keeps
    a build of, at their newest build.
  - `POST …/host/bundles` (`files:create`) with the signed bundle (.swbn) as the body: a build a new file can start on,
    checked exactly as the shell's upload is (`verifyDeploy`: signatures, the DID's keys, no downgrade; the app is the
    DID the bundle is signed for) → `{ did, hash, version, build? }`, `hash` its inner bundle's SHA-512. This is how a
    file is made of an app the host has never run: the CLI sends the app's published build.
  - `POST …/host/files` (`files:create`) `{ app, className?, hash? }` → 201 `{ id, app, name, home? }`: a new, empty
    file of `app` (its first class unless named) on the build `hash` (else the newest build kept), the person's as if
    they had made it with New, and New's rule for a home app: a file of its home class on a host where the app has no
    home file yet is its home file (`home: true`, from the build's `appos.home`). `id` is the shell's, with the host's
    name (`<host>-<Class>-<key>`), so `<appOS>/apps/<id>` opens it. 409 `bundle-unknown` `{ hash }` when the host has
    no such build: send it first.
  Nothing else: no file's content, no delete, no share link, no app token.
- **The person's sign-ins**, for the shell (its host token, `GET <host>/appos-host/v1/logins`, no `x-appos-app`) →
  `{ logins: [{ id, agent, app?, scopes?, device?, at, used?, actions: [{ at, action, app?, file? }] }] }`, the newest
  actions first (at most 20 each); `DELETE <host>/appos-host/v1/logins/<id>` ends one at once, as the host's own
  page does (204; 404 for none). appOS lists them under the host in Settings, Accounts, with Sign out.
- **Error reports**, for the shell (its host token and `x-appos-app: <DID>`, as for the app's other requests):
  `POST <host>/appos-host/v1/error-reports` with errors in the app's pages while a file of it on this host was open
  → 202 `{ kept }`, how many it took. The body is `{ "reports": [{ "code", "message", "route"?, "count" }] }`, at most
  20 reports and 32 KB: `code` 1–60 characters of `[a-z0-9/_-]` (`uncaught`, `rejection`, `resource`, or the app's own), `message` at
  most 300 characters (the error's first line, `Name: message`; for `resource` the element and its URL without a
  query), `route` the page's path with no query or fragment, at most 200, and `count` how many times since the last
  report of the same app, code and message (a whole number ≥ 1). Nothing people wrote, no file data, no tokens. The
  shell sends a report's first occurrence within about 5 s and its repeats at most once a minute, and drops a batch
  the host refuses (a host without the path answers 404). When its page hides or closes it sends everything it still
  holds at once, as keepalive requests while the page's keepalive bodies in flight stay within the browser's 64 KiB,
  and the rest as plain requests, which a closing page may lose (`src/lib/keepalive.ts`). A host keeps or drops a
  report as it likes. The appOS cloud takes the same body with
  `"app"` in it at `POST /api/cloud/error-reports` (the signed-in shell's, for apps with a file there or none, and
  the shell's own errors as app `appos-shell`) and writes each as a `client-error` line in its log. An app is named by
  its DID, also one its host serves; an app from a URL, which has none, as `<origin>#<label>`: its URL's origin and
  its origin label, the hash of its whole URL (it has no host files, so its reports go to the cloud).
  `src/lib/error-reports.ts` has the wire.
- **Bundles by hash**: a host serves each build it keeps at a public, content-addressed URL (the cloud's is
  `GET /api/cloud/bundles/<did>/<hash>`, a personal host's `GET <host>/appos-host/v1/bundles/<did>/<hash>`, `hash` the inner bundle's SHA-512), with no sign-in. It answers a single
  `Range: bytes=…` with 206 and `Content-Range` (416 past the end; the whole bundle for no or another kind of Range),
  and sends `Accept-Ranges: bytes`, `Access-Control-Allow-Origin: *` and
  `Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges`. So the shell opens an app by range
  reads from its host (`src/lib/swbn/range.ts`) without downloading it, and trusts the bundle's signature, never the
  host. Such a Range is CORS-safelisted: the reads need no preflight. The dashboard's public App Store files
  (`/apps/**/*.swbn`) answer the same way. The store-only apps' folders stay members-only (`dashboard/store.ts`), but
  their builds are public by hash all the same: the dashboard answers `/api/cloud/bundles/<did>/<hash>` for every build
  committed to the store, and their feeds list them there. Seeing the app (the catalog, its feed) and any sign-in it
  needs as it runs stay members-only; the bytes are for whoever has the hash.
- **Errors** are `{ error, message }` with these codes on every host: `signed-out`, `bad-token`,
  `wrong-origin`, `browser`, `not-member`, `no-actor`, `not-started`, `bundle-unknown`, `storage-full`,
  `too-big`, `rate-limited`, `no-mcp`, `host-limit` (more room than the host gives, "Blobs"); and on a personal host
  `wrong-app` and `scope`.

## 4. Webhooks

`env.appos.webhookUrl()` answers a URL while the file's owner has it open to the web (docs/backend.md, "Open to the
web": appOS's own prompt, off by default; on a host without that grant yet, it throws `not-allowed: …`). A POST there
runs `onWebhook(request)` with the sender's headers and body and no caller; the handler checks the sender. Closing the
file ends the URL for good. The URL must be reachable by the services that call it (GitHub's servers), which decides
its shape per host:

- A host on the public internet (the cloud) serves it itself: `<host>/api/cloud/hook/<DID>/<actor id>/<key>`.
- A host only its owner's devices reach (nomOS is on a tailnet: the shell reaches it from the owner's
  browser, GitHub cannot) answers a **relay** URL on the cloud host (`cloud/relay.ts`; the host's end is
  `relayClient` in the host kit):
  - the personal host, signed in to the cloud as its owner (a device login, like a CLI), asks once per LiveWorker:
    `POST <cloud>/api/cloud/cli/relay` → `{ id, url, pull }`. `url` is public
    (`<cloud>/api/cloud/hook/relay/<id>/<key>`) and is what `webhookUrl()` answers;
  - the cloud keeps each delivery (the sender's headers and body, up to 1 MB, 100 waiting, 3 days) and
    answers the sender 202;
  - the personal host holds a request open to `pull` (`GET …/pull?wait=25`), gets what is waiting, hands
    each delivery to the LiveWorker's `onWebhook`, and acknowledges (`POST …/ack { upTo }`); one it did not
    acknowledge comes again (at least once, like schedules).
  An app sees no difference: a URL from `webhookUrl()`, deliveries to `onWebhook`. The one thing a sender can
  tell apart is the status: 202 from a relay, the handler's own from a host that takes the POST itself.

## 5. Notices

`env.appos.notify({ title, body?, user? })` stores a notice for a member and shows it where that host shows a
person what needs them. The cloud lists it under the account menu. A personal host puts it in its own
notification surface for its person (nomOS: its stream and its app's notifications, by its own rule for what
may interrupt). The API, the limit (30 an hour per LiveWorker) and "best effort, never an error the app must
handle" are the same. A host with no surface yet still accepts and keeps them.

## 6. A LiveWorker the host provides itself

A host may answer for a LiveWorker id with code of its own instead of a bundle's (nomOS's `Board-main`, its own
board, is one). That is outside this contract: such an entry need not offer any of it, and the app treats it
as what it is, a file on that host. Moving one into a real LiveWorker of the app is a data move the app defines,
not a host feature. For the Board app: read the old board out as an export in the board protocol, make an
LiveWorker of the app on the host, play the export into it (`POST /api/board/import`), then let the host mark the
new LiveWorker as the app's home file and stop answering for the old id. Until that is done the host-provided
entry stays as it is.

## 7. Proving it

A host passes when these run unchanged against it, given only its origin and a way to sign a test person in:

1. `tests/cloud/platform.spec.ts`: profiles, CLI sign-in, a schedule that fails and is retried, webhooks.
2. `tests/unit/host-runtime.test.ts`: the shared schedules and the single-account provider.
3. An app's own end-to-end run (the Board's `apps/board/scripts/e2e-cloud.mjs` in assistant-ui/board, and its
   CLI's `cloud-check.sh`).

## 8. The shell and an app's page

The page that frames an app is its shell: appOS, a site with `appos-host`, or a host's own page that plays the
shell. The two talk over `postMessage`, each checking the other's origin and source. The boot protocol is in
`sandbox/src/boot.ts` (`appos:open { hash, path? }` lands the app on `path`), the sandbox's script at the top of
every app page in `sandbox/src/inject.ts` (`appos:location`, `appos:color-scheme`), and the app's side in
`appos-client`, whose requests (`appos:hello`, `appos:set-title`, `appos:open-external`, …) get a
`<type>:reply` with the same `id`.

These are optional on both sides. An app that never uses them, and a shell that never sends or handles them,
behave as before.

| | Direction | Shape | Meaning |
|---|---|---|---|
| `appos:navigate` | shell → app page | `{ type: "appos:navigate", path }` | Go to `path` after boot. The sandbox's script does it for every app: `history.pushState(null, "", path)`, then a `popstate` event, so the app's router follows as it does for back and forward. The page reports its location once (`appos:location`, from the `popstate`). `path` is a path on the app's origin as `sandbox/src/app-path.ts` checks it, the one check the boot page, this script and appOS's URL share: it starts with `/`, parses to no other origin (not `//host` or `/\host`), is not under `/__appos/`, and is at most 2,048 characters once normalized. Anything else is ignored without an answer. When the page is already there (same path and query, and the same hash or none given) nothing happens, so an app that handles the message itself with the same meaning moves once. No reply. |
| `appos:badge` | app page → shell | `{ type: "appos:badge", count }`, `count` a whole number ≥ 0 | A count for the shell to show on the app's tile or tab (unread items); `0` clears it. The SDK sends it with `appos.setBadge(count)` (a `RangeError` for anything but a whole number ≥ 0). No reply. A shell may show it or ignore it; appOS takes it and shows nothing yet. |
| `appos:error-report` | app page → shell | `{ type: "appos:error-report", report }`, `report` a plain object with a string `code` | An error the app's page reports so its shell can file it: the Board page sends one for each error the person was shown and each uncaught error, rejection and render error, deduplicated in the page (board-ui `page-errors.ts` has the report's fields; it carries codes, never what people typed). No reply. The shell decides where it goes: nomOS files it into its error list; appOS files it with the host of the file the app has open, or with appOS cloud's log for a file in the cloud or none (section 3, "Error reports"); a site that embeds the app with appos-host POSTs it to its `forwardErrors` URL, batched the same way (packages/appos-host/GUIDE.md, "Error reports"). The sandbox's script sends one for every app: `code` `uncaught`, `rejection` or `resource` (a resource that failed to load), `message` and `route` as there, once per code and message per page, and at most 20 a page. An app sends its own, for an error it caught and showed, with appos-client's `appos.reportError(code, error)`. |
| `appos:key` | app page → shell | `{ type: "appos:key", key, code, meta, ctrl, alt, shift }`: `key` and `code` as the `KeyboardEvent` has them, the rest booleans | A key with ⌘ or Ctrl held that the app didn't take, so the shell can act on its own shortcuts (back, forward, its menus) while focus is in the app. The sandbox's script sends it for every app: a trusted `keydown` with `metaKey` or `ctrlKey`, still not `defaultPrevented` once the app's own handlers ran (it looks a task later). Never plain typing: not for a key without ⌘ or Ctrl (⌥ alone types characters on a Mac), AltGr, a modifier on its own, a key repeat, or a key during composition. An app that handles a shortcut calls `preventDefault()` and the shell hears nothing. No reply. A shell may act on it or ignore it; appOS ignores it. |
| `appos:keep` | app page → shell | `{ type: "appos:keep", key, value }`: `key` 1–256 characters without control characters; `value` a string, a `Blob`, or `null` | Keep `value` under `key` for this app, on this device, or drop it (`null`). An app runs on its own origin, another site than its shell, and WebKit (Safari, every iOS web view) keeps a cross-site frame's `localStorage` and IndexedDB in memory only: a reload finds them, a restart of Safari or of the app doesn't. The shell's page is first-party, so what it keeps lasts. The app tells it what must survive (the Board: its replies on their way, the files they wait to upload, its draft, its view's choices). The shell keeps it per app and sends it nowhere. A string up to 1M characters, a `Blob` up to 10 MB (50 MB of them per app), up to 500 keys: past a limit nothing is kept, and the value kept before under that key is dropped, so an older copy never comes back in its place. Messages are handled in the order they came. No reply. appOS keeps it in its own IndexedDB (`src/lib/kept.ts`) and forgets it with the app's data; nomOS's dashboard keeps it with its other device copies, which signing out clears. |
| `appos:keep-ask` | app page → shell | `{ type: "appos:keep-ask", id, keys? }` | What the shell kept for this app: `{ values }`, every string (no `keys`), or the values of up to 50 `keys`, `Blob`s too. Answered after every `appos:keep` sent before it. A shell that can't keep anything on this device answers an error; one that doesn't know the message never answers, and the app keeps nothing with it. The app asks as it starts, sends nothing before the answer, and takes a value back only where its own storage had none. |
| `appos:keep-key` | app page → shell | `{ type: "appos:keep-key", key: { privateKey, publicKey } }`: a WebCrypto `CryptoKeyPair`, ECDSA P-256, `privateKey` not extractable and for signing | The app's device key (the Board's: the key that signs its owner's words, so their agent can tell they came from a paired device), kept as the `CryptoKey` objects themselves. Structured clone carries a `CryptoKey` with its `extractable` flag, so the private key stays unreadable on the way and in the shell's IndexedDB: nothing, the shell included, can export it or turn it into a string. For the same reason as `appos:keep`: in WebKit the app's own IndexedDB lasts only while Safari or the app runs, so the key would be new, and unpaired, after every restart. The shell keeps one per app and per signed-in person, in place of the one before, and takes nothing else (an extractable key, another algorithm). It never signs with it, exports it or sends it anywhere, and gives it back only to that app's frame. Signing out forgets it. No reply. The app sends it only after `appos:keep-key-ask` was answered: the pair it signs with, when the shell had none. appOS keeps it in `src/lib/kept.ts` (by its person's id; with no one signed in, under none) and forgets it with the app's data and on sign-out; nomOS's dashboard keeps it by the frame's origin with its other device copies, which signing out clears. A shell that later holds a device key of its own for every app (docs/appos-cli.md §8) takes this one as it: the same key, so the device needs no new pairing. |
| `appos:keep-key-ask` | app page → shell | `{ type: "appos:keep-key-ask", id }` | The key the shell kept for this app: `{ key }`, the pair or `null`. Asked as the app first needs its key. A shell that can't keep one now (its storage, or appOS reading who is signed in) answers an error; one that doesn't know the message never answers. The app signs with the shell's key whenever it has one, gives the shell its own when it had none, and tells a shell that refused or never answered nothing, so a late answer can never put another key in place of the one paired. While it runs, the shell's page could sign with the key it holds, never read it out: the trade docs/appos-cli.md §8 accepts for whoever serves the code the browser runs. |
| `appos:embed` | app page → shell | `{ type: "appos:embed", id, app, path, rect: { x, y, width, height } }` | Show the page at `path` of the app with DID `app` over `rect` (CSS px of the frame's viewport), or move it there; another `app` or `path` for the same `id` starts again. appos-client's `appos.embed(slot, app, path)` sends it, and again as the slot's box changes. The shell runs that page as a frame of its own app, booted and answered as any of its frames (its own storage, files and grants; the person's last-opened file of it on this device, never a new one), laid over the showing frame and clipped to it, so the showing page never holds it. Only a path that app lists in its manifest's `appos.embeddable`; one level (a shown page's own `appos:embed` is ignored); at most 4 per frame; they go with the showing frame's document. No reply: a refusal goes to the showing app's log. A shell that shows no other app's pages ignores it. appOS: `src/lib/embeds.ts`. |
| `appos:embed-end` | app page → shell | `{ type: "appos:embed-end", id }` | Takes that page away. |
| `appos:embed-size` | shown page → shell → app page | page: `{ type: "appos:embed-size", height }`; to the app: `{ type: "appos:embed-size", id, height }` | The shown page's height in CSS px (its body's bottom edge), which appos-client sends as it changes, passed on to the app that shows it, whose slot takes it. |
| `appos:selection` | app page → shell → shown page | app: `{ type: "appos:selection", selection }`, `selection` `{ address, lines?: [first, last], text }` or `null`; to a shown page: the same with `app: { did, name }` in it | What is selected in the showing app (`appos.setSelection`), for the pages it shows (`appos.onSelection`): the words (at most 20,000 characters), the address of what they are in (the file's address, or the app's own link to the document in it), and their first and last line there, counting from 1. The shell checks it, adds the app it came from, and sends it only to the pages that app shows. No reply. |
| `embedded`, `selection` | shell → shown page, in the `appos:hello` reply | `embedded: { app: { did, name } }`, `selection` as above or `null` | This frame is a page another app shows, and what is selected there now. Absent in every other frame. |
| `appos:atproto` | app page → shell | `{ type: "appos:atproto", id, request }`, `request` `{ whoami: true }` or `{ method, path, headers, body }` (an XRPC request; `body` a string, or an `ArrayBuffer` for a blob, transferred) | One call on the person's Atmosphere account, for an app that declares `appos.atproto` (apps/docs/content/01-spec/10-atproto.md): the reply is `{ answer: { status, headers, body } }` (the PDS's answer), `{ whoami: { did, handle? } \| null }`, or `{ error, message }` with a refusal code. The shell asks the person on the first call. appos-client's `appos.atproto` sends it. A shell without the service answers `not-configured`. appOS: `src/lib/sandbox.ts`. |
| `appos:atproto-changed` | shell → app page | `{ type: "appos:atproto-changed" }` | The person's connected Atmosphere account, or their decision for this app, changed: `appos.atproto.onChange` runs, and whoami asks again. No reply. |
| `markSpace` | shell → app, in the `appos:hello` reply | `markSpace?: number`, CSS px ≥ 0 | How much of the start of the app's header the shell's own chrome covers (a host page's mark over the frame), so the app pads its header by it. Absent means 0. The SDK reads it with `appos.markSpace()` (0 when absent, not a finite number ≥ 0, or outside a shell). A shell with no such chrome leaves it out; appOS does. |

## Where each host stands

The cloud implements all of it. The personal host (nomOS, `apps/web/server/appos-host` in the nomos repo)
runs LiveWorkers from verified bundles with their own SQLite and the same platform module, as its one owner.
Still to do there, each against this page and none of it in an app:

- the kit: it vendors version 3; version 4 only adds exports (`Schedules`, the auth adapters, app tokens,
  the request checks) and changes no wire, so taking it changes nothing until they are mounted (version 5 adds `relayClient`, version 6 `Blobs` and `fileBlobObjects`);
- ids: LiveWorkers there get the fixed user `simon`; map to the configured member id at the LiveWorker boundary
  ("Ids" above) before any LiveWorker stores one;
- streaming response bodies: its LiveWorker process (the runtime's LiveWorker loader) answers over IPC with a buffered
  body. The runtime has to pass chunks through as they are written and tell the LiveWorker when the client went
  away. This is the runtime's change (nomOS's loader, or Pinboard if the process boundary moves there), and
  the events lane and the live stream of any app wait on it;
- the wall-clock stop is 30 s per call there and CPU is not measured; that fits "Limits" as written, and a
  streamed response must not be cut by it;
- blobs: mount `Blobs` over the LiveWorker's index and `fileBlobObjects(<the host's data dir>/blobs/<actor>)`,
  pass parts over the process boundary as bytes (a part is at most 1 MB, so no stream is needed), delete the
  folder with the LiveWorker, and add it to the host's backup;
- webhooks: mount `relayClient` (register per LiveWorker, keep `{ id, url, pull }`, run the pull loop, hand
  deliveries to `onWebhook`) and answer `webhookUrl()` with the relay's `url`, only for a file its owner opened to the
  web (the open web's grant and prompt come first);
- `schedule()` (mount `Schedules` over Pinboard's `ctx.alarm`), `notify()`, `profiles()`, `webhookUrl()`
  and the hook route;
- the auth adapter (`singleUserAuth`, with a page that approves device codes behind the host's own sign-in)
  and the CLI token route and URL;
- `_members`, `_invite`, `_join`, `_profiles`, Trash (`_restore`, `_purge`).
- MCP: kit version 11's platform module already hands `/mcp` to `onMcp`; the host's part is the `appos.mcp` check
  (404 `no-mcp`) and `GET /agent`.
- Atmosphere accounts (kit 19): answer `platform.atproto` with an `AtprotoAccountCore` per member over Pinboard's SQLite
  and the host's secret, as a loopback client unless the host's own URL is public https, with the caller ticket on
  each request, and a Settings row to connect and disconnect;
- names and folders (docs/backend.md, "Files and folders"): `title` and `folder` on `GET /files`, the host's folders, and
  rename, move and folder changes with the same rules; until then the Files app lists its files at the top.
