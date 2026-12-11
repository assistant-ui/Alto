# appOS cloud backends (v0)

A signed app bundle can carry backend code. The appOS cloud runs it for
signed-in assistant-ui users: one instance per LiveWorker
(`apps/docs/content/01-spec/08-live-workers.md`).
Each instance is sandboxed and has its own SQLite. Anonymous and local use of
appOS stays as it is, without backends.

The code lives in `cloud/` (the worker), `packages/appos-client` (the SDK
apps import), `packages/appos-statewire` (the recommended sync layer) and
`examples/draw` (the demo). The Docs app's "Cloud backends" page
(`apps/docs/content/01-spec/04-cloud.md`) is the short version for app authors.

## How a request flows

```
app frame (https://<label>.apps.auiusercontent.com)
  │  backend.fetch / backend.connect (appos-client): a MessagePort, no URL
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
  /api/auth/*   aui-auth, origin client: Add account → appOS Cloud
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
  keyed by the SHA-512 of the inner `.wbn`, plus LiveWorker ownership for quotas.
- **KeyStore** holds the platform key (Ed25519) that signs app tokens.
- **Inbox** has one instance per user and holds the notifications apps sent.

## Choices and why

| Choice | Why |
|---|---|
| No URL reaches a backend: apps get a handle (`backend.fetch`, `backend.connect`), a MessagePort to the shell | Private services must not share a namespace with public URLs (decision 18, Kenton's lesson from Workers). Code that fetches a URL from a link, a message or another site can't hit the app's backend, because no URL does. Until 2026-11-16 backends sat at `/__appos/cloud/*` on the app's origin; that path now answers 404 `no-fetch-path`. Three exceptions, each opt-in per LiveWorker: its own webhook URL, which it must ask for ("Webhooks"), a file its owner opened to the web through appOS's prompt ("Open to the web"), and a URL it signed for one path ("Signed URLs"). |
| The shell holds app tokens and sends handle requests from its own page | The frame never sees a token, so its own code can't build a backend request outside the handle either. The shell knows which frame asked (the port came from the frame it opened) and which build it runs, so the version headers are the shell's, not the frame's. |
| Separate entrypoints for handle requests and the dashboard | Handle requests can't mint tokens or upload bundles. Dashboard requests can't reach instances. |
| Bundles in Durable Object SQLite (1 MB chunks, 32 MB cap), not R2 | The store is consistent per app, and the code sits next to the records that say it was verified. (R2 holds LiveWorkers' blobs, not bundles.) |
| Platform key generated inside a Durable Object | No secret to provision or rotate in CI. The key never leaves the cloud worker. |
| Backend version per instance, not per app | A newer client must not change a LiveWorker other people use (see Versions). |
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
    "actors": { "Board": { "main": "backend.js" } },
    "network": "none",
    "update": "https://simonfarshid.com/apps/draw/updates.json"
  }
}
```

- `actors.<Name>.main`: one bundled ES module inside the bundle, at most 4 MB,
  the same for every LiveWorker. It may import only `cloudflare:workers` and
  `node:*`; bundle everything else in (`examples/draw/vite.config.ts` shows how).
- 1 to 16 LiveWorker names, each a `DurableObject` class `main` exports. A LiveWorker
  is one instance of a class (`appos.liveWorkers.create("Board")`).
- `network`: `"none"` (the default), up to 32 host names, or `"public"`. A
  backend reaches https on those hosts only, or on any public host for
  `"public"` (an app that fetches URLs its user picks; App info says so).
  An app that reaches a server with the person's key or sign-in needs neither:
  it uses a connection ("Connections" below). Either way the gateway (`cloud/egress.ts`) refuses IP
  literals, private names and appOS's own hosts, and a host whose A or AAAA
  answer (DNS over HTTPS, asked for every request) holds a loopback,
  private, link-local, CGNAT/Tailscale, multicast or reserved address. It
  never follows a redirect: the app's next fetch is checked again.
- It is signed with the rest of the bundle, so only the publisher sets it.
- `server: { main, routes }`: one `export default { fetch }` module, the
  app's stateless server Worker, reached at `backend.fetch("/server/<path>")`.
  It gets the app's secrets as `env`, its `network`, and appOS's AI gateway,
  which serves the calling user's own key within their limit for the app.
  A Next.js app's route handlers build into one (docs/nextjs.md). An app
  may declare `server`, `actors`, or both.

## Deploying

The dashboard uploads an app's bundle the first time the app asks for its
cloud. It checks the hash first and uploads only when the bundle is unknown.
The cloud runs the sandbox's own checks (`src/lib/swbn/verify.ts`, now shared):

1. a valid integrity block, every signature valid;
2. `appos.did` equals the `webBundleId`;
3. the DID's current keys include a signer (did:web and did:plc documents
   are fetched by the cloud);
4. `label(DID)` names the app;
5. well-formed `appos.actors` whose main module exists.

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
| `identity` | `{ app, user, roles }`: the app's DID, the verified user this code acts for, and their roles here (`["owner"]`, `["editor"]` or `["viewer"]`). That is the caller in a request; the owner in a schedule and anywhere else outside a request ("Identity outside a request" below). Roles and LiveWorkers: apps/docs/content/01-spec/08-live-workers.md. |
| `instance` | `{ className, name, owner }`: the LiveWorker (its key is `name`) |
| `caller()` | The verified caller of this request, or undefined: `{ user, roles, role, via?, agent? }`. `role` is the one role they hold; `via: "cli"` when their token was minted for a CLI; `agent`, the name of the person's agent that calls, where the host's sign-in names it (a personal host's CLI, docs/host-contract.md "People"). Only the platform sets these. |
| `passport` | The platform's stamp as a Passport provider (harness-sdk `pinboard/passport`): `await passport.validate(request)` answers `{ provider: "appos", credential: { header: "x-appos-user" }, sub, scopes, claims: { app, roles, via?, agent? } }`, `scopes` being the roles, or `null` when no verified user stands behind the request (the open web, a webhook). It reads the `x-appos-*` headers the supervisor set, never a token: code written against Passport takes appOS's users with no token of its own to check. |
| `origins` | The shell origins whose pages reach this file (`APPOS_SHELL_ORIGINS` in the cloud), frozen. A browser's request or WebSocket that gets here carries one of them as its `Origin`; a CLI or an agent sends none. For an origin check such as Statewire's `allowedOrigins`. Undefined on a host that names none. |
| `version` | The backend version now running. |
| `schedule(delayMs \| Date, data, { key }?)` | Runs `onSchedule(data, { id, attempt })` later, through the supervisor's alarm. Returns an id. At most 100 pending (the one being delivered doesn't count), 16 KB of data each, a year ahead. With a key, replaces the pending schedule with that key. Delivered at least once ("Schedules" below). |
| `cancelSchedule(id)` | |
| `notify({ title, body?, user? })` | Stores a notification for the owner, or for a member. The dashboard shows it under the account menu. 30 an hour. Web Push is a follow-up. |
| `members()` | The LiveWorker's `{ owner, members, roles }`: ids and roles. |
| `profiles()` | The owner and members to show: `[{ id, role, name?, image? }]` ("Profiles" below). |
| `people()` | `profiles()` plus everyone who held a role here once, with `role: null`: names for past authors. A host that keeps no such list answers `profiles()`. |
| `webhookUrl()` | A public URL that delivers a POST to `onWebhook(request)` ("Webhooks" below). |
| `signUrl(path, { ttlSeconds }?)` | A URL of `path` under the file's address that GET and HEAD reach with no sign-in until it expires (15 minutes unless asked, an hour at most), as nobody: `caller()` `{ roles: [], signed: true }` ("Signed URLs" below). Undefined while the file has no address. |
| `blobs` | The LiveWorker's files: `put(key, bytes, { type?, append? })`, `get(key)` (a stream), `head`, `delete`, `list({ after?, limit? })` (a page of up to 1,000, oldest first; its last blob is the cursor for the next). 1 MB a put, 1 GB a blob, 1 GB a LiveWorker unless its owner gives it more ("More room for files"). In the cloud they live in R2 (`appos-blobs`), each LiveWorker under a prefix of its own. docs/host-contract.md, "Blobs". |
| `host` | `call(name, payload)`: a service of the host this LiveWorker runs on, by name, JSON in and out. Undefined where the host offers none (the cloud offers none): check for it, and keep working without it. |

- Requests reach `fetch()` with the platform's `x-appos-user`,
  `x-appos-roles` and (for a CLI's or an agent's token) `x-appos-via: cli`, `mcp` or `git` headers, and
  `x-appos-agent: <name>` where the sign-in names the agent. The supervisor sets them and strips anything the frame sent.
  `env.appos.passport.validate(request)` reads the same headers.
- `appos-statewire` wires both in: `authorize` is `passport` (an attach
  with no verified user is refused, 403) and `allowedOrigins` is `origins`
  (an attach whose `Origin` isn't a shell's is refused, 403). `statewireFile`
  passes them; anything else that mounts a Statewire host passes
  `appOSStatewireOptions(this.env)`.
  On a host whose runtime has neither field it reads the headers and checks
  no origin, as before.
- `onAccess(event)`: someone's access changed. `{ type, user, role?, was?,
  rev, at }`, type `granted`, `role`, `revoked` or `left`. It runs with no
  caller, before any later request reaches the LiveWorker; if it throws, the
  event stays queued and is tried again before the next request. `rev` only
  grows, so a repeat can be told apart. When someone loses access or their
  role changes, the platform first ends their open event streams (SSE
  answers) and closes their hibernatable WebSockets (code 4403): each was
  let in under the old role. A page that reconnects comes in under the new
  one, and the shell tells it (`appos.onAccess`).
- Agents: in the cloud an agent's CLI runs on its person's token, so the
  platform knows the person and `via: "cli"`, not which agent. An app that
  tells agents apart takes the agent's own word for it there (a header of the
  app's). On a personal host every CLI signs in as a named agent of its
  person's, for one app, and the platform says which: `x-appos-agent`
  (`caller().agent`), which an app takes over its own header.
- RPC: `POST …/_rpc { method, args }` calls a method of the class. Names
  starting with `_`, `constructor`, `fetch`, `alarm`, `webSocket*`,
  `onSchedule`, `onUpgrade`, `onWebhook`, `onAccess` and `onMcp` can't be called
  (`RESERVED_METHODS`, cloud/runtime.ts).
- The class has no bindings. `fetch()` goes through the gateway when the
  manifest lists hosts, and fails when it says `none`.

### Schedules

A schedule is delivered **at least once**. Its row goes only after
`onSchedule` resolved. If the handler throws, or the isolate dies under it,
the supervisor tries again after 5 s, doubling up to 5 minutes, up to 300
tries (about a day); then it drops the schedule and logs `schedule-dropped`.
So a handler can run more than once for one schedule and must be
idempotent: `{ id }` is the same on every try, and `attempt` counts from 1.
A handler that re-arms itself (`schedule()` inside `onSchedule`) should arm
the next one first and do the work after, so a failure never ends the chain.
The schedule being delivered doesn't count toward the 100, so that re-arm
works at the cap. A timer the LiveWorker keeps one of should pass a key
(`schedule(when, data, { key: "tick" })`): each call replaces the pending
one with that key, so racing calls can't leave copies behind. Without a key
nothing is replaced (docs/host-contract.md, "Schedules").
A LiveWorker in Trash runs no schedules: they wait, and the ones that came
due run when it is restored.
(Until 2026-11-22 a schedule was deleted before its handler ran, and a
throw lost it.)

### Identity outside a request

`env.appos.identity` and `caller()` come from the request being handled.
Outside one there is no caller:

- in `onSchedule`, the code acts as the owner (`roles: ["owner"]`);
- in a hibernated WebSocket's `webSocketMessage` / `webSocketClose`, there
  is no request either, so `identity` falls back to the owner. Don't read
  the caller there. Keep who a socket belongs to in its attachment at
  accept time (`ws.serializeAttachment({ user })`); Statewire does this
  for you: `authorize`'s result rides the attachment, and commands read
  `this.caller.auth` (the user's id) and `this.caller.claims.roles`.

### Profiles

`env.appos.profiles()` (and `liveWorker.profiles()` in a frame) lists the owner
and members as `{ id, role, name?, image? }`: a display name and an https
avatar URL from the person's assistant-ui account. No email reaches an
LiveWorker or a frame.

- The cloud reads `name` and `picture` from the accounts access token when
  it mints an app token, and puts them in the token (`name`, `img`).
- A LiveWorker keeps what each member's own requests carried, and updates it
  when their token changes (a new name shows after their next request).
- A member who never opened this LiveWorker (granted by id) shows what appOS
  last saw of them, looked up at most every 10 minutes.
- A member who never signed in to appOS has `id` and `role` only.
- Names are cleaned (control characters out, 100 characters); avatars must
  be https and at most 512 characters, else they are left out.

## Sign-in and tokens

Cloud backends need an assistant-ui account.

- **Dashboard:** Manage accounts → Add account → appOS Cloud uses aui-auth as the **origin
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
- **Sign out** signs out of assistant-ui too. It is a top-level POST form to
  `/api/auth/logout` (`signOut` in `src/lib/cloud.ts`), never a fetch:
  aui-auth revokes the refresh token at accounts (RFC 7009), clears the
  cookies, and redirects the browser to accounts' end-session with the
  access token's `logout_hint` proof. Accounts ends its session, and every
  app's refresh token under it, then returns to `/api/auth/logout-complete`
  and Home. The CSP's `form-action` lists this origin and the issuer's,
  because browsers check a form's redirects too. An access token already
  issued still verifies until it expires (10 minutes), and an app token
  until its hour is up.
- **The cloud** verifies the access token itself on every ShellEntry call:
  JWKS, `typ` `at+jwt`, issuer, audience (the dashboard origin), user (not
  service, no LiveWorker). The user id is the token's `sub`, the accounts user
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

### CLI sign-in

A CLI acts as its user without a browser (the `board` CLI is the first).

1. **Device login.** `aui.json` sets `"deviceLogin": true`, so aui-auth
   serves `POST /api/auth/device/{code,token,revoke}` on the dashboard and
   adds the origin's proof to each (assistant-internal
   `docs/first-party-auth.md`, "Device login"). The CLI uses
   `aui-auth/cli`: `cli({ issuer, clientId: origin, audience: origin, app:
   origin })`. The person approves on accounts' own `/device` page. The
   access token names the dashboard origin as audience, like the cookie's.
2. **App token.** `POST /api/cloud/cli/token` with `Authorization: Bearer
   <device access token>` and `{ "app": "<DID>" }` or `{ "url": "<an
   LiveWorker's CLI URL>" }` answers `{ token, user, app, exp, expiresAt,
   lifetime }`: an app token with `via: "cli"`, good for an hour.
3. **Calls.** A LiveWorker's CLI URL is
   `<dashboard>/api/cloud/cli/app/<DID, percent-encoded>/actor/<actor id>`;
   its routes sit under it (`…/actor/<id>/api/…` reaches the class's
   `fetch()` as `/api/…`), with `Authorization: Bearer <app token>`. SSE
   streams and WebSockets work. `/api/cloud/app/v1/…` takes the same token.

Rules:

- Every `/api/cloud/cli/*` request with an `Origin`, a `Sec-Fetch-Site` or
  a `Cookie` header is refused (403 `browser`): a page can't turn the
  person's session into a CLI token. AppEntry refuses a `via: "cli"` token
  on any request with an `Origin` or `Sec-Fetch-Site`.
- A CLI makes a LiveWorker with `POST
  <dashboard>/api/cloud/cli/app/<DID>/actors/<Class>` (add `?home` for the
  person's home file) and `x-appos-client-hash` set to a build the cloud
  holds (else 409 `bundle-unknown`). The new file runs that build at once,
  as a page's does.
- Its other calls carry no build headers. The build the LiveWorker runs
  serves them, and they never upgrade it. A LiveWorker that never ran
  answers them 409 `not-started`; a request with `x-appos-client-version`
  and `x-appos-client-hash` of a build the cloud holds starts it.
- A CLI can't upload a build. `POST /api/cloud/bundles/<DID>` takes only
  the signed-in page's own requests. An App Store app's signed build goes
  up with `POST /api/cloud/store/<DID>`. Any other app's build reaches the
  cloud only from appOS, the first time the open app asks for its cloud
  ("Deploying").
- The CLI is its user: same roles, same limits. In the cloud nothing marks a
  request as "an agent" for the platform beyond `via`; an app may read its own
  headers for that. On a personal host the CLI's sign-in is an agent's, for one
  app (docs/host-contract.md, "People").

### Agents (OAuth)

MCP clients, CLIs and git sign in to one file at a time through appOS's own OAuth server. The person consents on
appOS's page, and the token works only for that file. Endpoints, clients, tokens and grants: docs/oauth.md. A grant
lives on the file's runner, next to its roles, so revoking it or losing your role ends it from the next request on.

### MCP

Standard MCP on the wire; the platform owns sign-in, who calls, discovery and limits. Declared per app, served per
file (2026-11-28, AUI-496).

- **Declare:** `"appos": { "mcp": true }`, with `appos.actors` (`parseBackend`, `Deployed.mcp`). The manifest is the
  registration: no registry, nothing to sign up for. Anything but `true` fails the deploy.
- **Serve:** the class's `onMcp(request)`, a fetch handler for MCP's streamable HTTP from any library. Statewire's
  MCP host (`statewire/mcp`) mounts with `statewireFile(() => Host(this), this.env)` from `appos-statewire/server`:
  one instance, the file, with `appOSStatewireOptions`'s caller and origin checks, whose state the page reads at `/sw`
  (the baseline app, `apps/baseline`).
- **Events:** `fileEvents(ctx.storage.sql)`, made in the constructor, keeps them in the file's SQLite
  (`useMcpServer({ eventStore: events.store })`), so a cursor resumes after a restart or an upgrade. Every change
  raises its event with `events.emit(name, payload, by)`, through any door: with the host up, its server tells it;
  before (a route of the class's own, a schedule, a migration), it goes straight into the file's events, and the server
  has it once it starts. A command passes its caller as `by`, and the MCP session (`Mcp-Session-Id`) whose request ran
  it doesn't hear it back; everyone else does.
- **The route:** `<file address>/mcp`, and `/actor/<id>/mcp` on the page's and a CLI's backend paths. Who checks
  what, at the address:
  - the edge (AppEntry `#asAgent`): the file token (signature, issuer, `aud` covering the path, the very file it was
    issued for), and the body, read whole there up to 1 MB (413 past it, sized or chunked); no token is the standard 401 with `resource_metadata`
    (docs/oauth.md). A token whose resource is the file's `…/mcp` reaches the path `/mcp` exactly and nothing else:
    not `/mcp/x`, not `/MCP` or `/%6dcp` (401 `invalid_token`, as for any path outside a token's resource);
  - the supervisor (AppRunner `#handle`): the grant and the person's role, the stamp (`x-appos-user`, `-roles`,
    `-via: mcp`, `-grant`), and the
    declaration. The first segment `mcp`, in any case or percent-encoding, and everything under it, is the
    platform's: only `/mcp` itself in a build that declares `appos.mcp` goes on, and the rest is 404 `no-mcp`;
  - the runtime (cloud/runtime.ts): `/mcp` goes to `onMcp`, never `fetch()`, inside the caller's context
    (`env.appos.caller()`, `passport`); with no stamped user (the open web, a signed URL) it is 401, and a class
    without `onMcp` is 404 `no-mcp`.
- **Discovery:** `GET <file address>/agent`, signed in to the file (a token for the file's address; one for
  `…/mcp` covers only that), answers `{ "surface": "mcp", "mcp": "<file address>/mcp" }` for a build that declares
  it, from the supervisor without waking the LiveWorker. Without the declaration `/agent` is the app's own path.
- Every app made from the baseline has one (apps/baseline/backend/src/host.ts), as Harvest and Blueprints do;
  tests/cloud/mcp-app is one on the MCP SDK's server. Tests: tests/unit/runtime-mcp.test.ts, tests/unit/harvest-mcp.test.ts, tests/cloud/mcp.spec.ts,
  tests/cloud/harvest-mcp.spec.ts.

### Workspace MCP

One MCP server per person over the files they give an agent: `<origin>/<handle>/mcp` (2026-11-28, AUI-497). Three
layers: a file's MCP server (its app's tools for that file, above) → the workspace (one URL, the files attached to
that agent) → appOS (sign-in, manifests, routing). Sign-in, grants and attaching: docs/oauth.md, "Workspace".

- **Tools:** each attached file's own, named `<file>.<tool>`, where `<file>` is the file's name in the workspace
  (its name in lowercase letters, digits and dashes, unique per agent, kept from when it was attached), plus three
  for MCP clients that take one URL and no CLI: `list_files`, `describe { file }` (a file's tools and schemas) and
  `call { file, tool, arguments }`. `tools/list` asks every attached file at once and leaves out one that fails.
- **Calls:** each goes to the file's own `/mcp` (its `onMcp`) as the person, through the grant linked on the file, so
  the app sees the same caller and role as at its own address. Apps do nothing for it. A call asks only the file it
  names (`deps.file`), and the agent's cancel reaches the file.
- **Bounds:** it runs in AppEntry, which every request shares, so it reads at most `WORKSPACE_LIMITS.responseBytes`
  (2 MB) from one file for one request, every response together (`cappedFetch`); past it, the stream is cut and
  whatever waits on that file fails at once (its abort signal), not at the call's timeout. `tools/list` reads at most
  `listReadBytes` (8 MB) from all files together, kept or not, answers within 2 MB, and asks `fanOut` (6) files at a
  time. A file past it is left out of `tools/list`; `describe` and calls answer an error that names it.
- **Descriptions:** each file's tool description starts with `[<file>] From the file "<name>" (<kind>) in your
  workspace.`: its name in the workspace (letters, digits and dashes), then its own name quoted as JSON, so a name with
  a `"` in it can't close the quote. The server's instructions say each description speaks for its file alone. A file
  still writes what follows, so one attached file can try to steer the agent; the prefix keeps it from passing for
  another file or for the workspace.
- **Wire:** `createMcpHandler` with a low-level `Server` (cloud/workspace-mcp.ts): 2026-07-28 per request and 2025's
  stateless fallback, answered as JSON, so a file's progress and log notifications don't come through. The workspace
  reaches each file as an MCP client (the SDK's `Client`, its version negotiated) over the file's runner. The SDK
  loads with the workspace's first request in an isolate, not with every start.
- **Merging by kind** (all boards as one `boards.*`, all mail accounts as one `mail.*`) is not built. Its seam is
  `sourcesOf` in cloud/workspace-mcp.ts: one Source per file today, with its tools under the file's name; a kind
  would be one Source over several files (`kind` is the file's class, which `list_files` gives), and `tools/list`,
  `tools/call` and the meta tools stay as they are.
- **CLI:** `GET <origin>/<handle>/agent`, with a token for the workspace (`<origin>/<handle>`), answers
  `{ "surface": "mcp", "mcp": "<origin>/<handle>/mcp" }`, as a file's `/agent` does.
- Tests: tests/unit/workspace-mcp.test.ts, tests/cloud/workspace-mcp.spec.ts.

### Connections

A person's accounts at other services, held by appOS and used by apps that never see a credential
(apps/docs/content/01-spec/10-connections.md). Two kinds behind one API: a provider's, where appOS has its own OAuth
client and the person connects once in Settings (GitHub, 01-spec/09-github.md), and custom ones, to servers the person
chooses.

- **The one rule.** A token or key joins a request in one function, `withCredential` (cloud/connections.ts), which
  refuses any URL that isn't https on port 443 at one of the connection's hosts, and drops whatever the caller put in
  `authorization`, `cookie` or `proxy-authorization`. Redirects are never followed. Nothing else in the cloud writes a
  connection's Authorization, no route returns a credential, and nothing logs one.
- **The provider table** (cloud/providers.ts) has one row per service: its hosts, its scopes, which requests a scope
  allows, which headers go out and come back, and its OAuth calls with appOS's own client, whose id and secret are
  Worker secrets. Adding a provider is adding a row. GitHub's row is cloud/github.ts (unit tested): read scope is GET,
  HEAD and GraphQL queries (a document that says `mutation` or `subscription` outside strings and comments is a
  write); the token and App endpoints and `/user/emails` are never sent; the app's headers are filtered both ways;
  bodies 1 MB out, 8 MB back.
- **Custom connections** are a server's https address with a key the person typed, a sign-in at the server, or
  neither. The key is typed into appOS's own dialog (ConnectionDialog), never the app's page. The sign-in is MCP's
  OAuth, which the account runs itself with the MCP SDK's calls: discovery (RFC 9728, RFC 8414), registering appOS as
  a public client for that one connection (RFC 7591), PKCE, the code exchange and refreshes. There is no client
  secret to register. A custom connection's token goes to the host of its address alone. Its requests, and its
  sign-in's, pass the Gateway's rules for app code (cloud/egress.ts: public https hosts, never appOS's own or a
  private address). The app's headers go out except credentials and hop-by-hop ones; the answer's come back except
  `set-cookie`; the body is read whole as text (8 MB, two minutes).
- **Who may use one.** A provider's connection is the person's: an app uses it under the decision they made for that
  app, `{ allowed, scopes }`, and a LiveWorker only as the person it is serving. A custom connection is added for one
  app (its DID), and for one of that app's files when a LiveWorker is to use it; only the file's owner and editors
  add one for it. The file's LiveWorker then uses it for the file's owner and editors, which is what the dialog tells the person:
  `platformConnections` reads the caller's role too, so a viewer's request through the file gets `not-found` and an
  empty list whatever the app's code checks.
  That holds only while whoever added it still writes to the file: the AppRunner reads their role on every `fetch`
  and `list` (`#connectionsNow`), and anything else is `not-found`. When a role changes or ends (`#setRole`) and when
  the file is purged, the connections of people who no longer write to it come off the file and out of their
  accounts (`#dropConnections`). The owner's account lists the ones other people added for their files (`shared`
  in `GET /connections`), and the owner's `DELETE /connections/custom/<id>` takes one off the file.
  Any other app, and any other file of the same app, gets `not-found`, with or without the id.
- **Where it lives.** One `ConnectionsAccount` Durable Object per user (cloud/connections-account.ts): each
  credential sealed with AES-GCM under `APPOS_AI_KEYS_SECRET`, bound to the connection and the user
  (`github:<user>`, `custom:<id>:<user>`), who a provider is connected as, each app's decision, the custom
  connections, and pending sign-in states (10 minutes, single use). Every call runs there. Expiring tokens are
  refreshed there, one refresh at a time per connection; a provider's 401 forgets the sign-in (`reconnect`), and a
  custom sign-in's 401 gets one refresh first. Removing a connection deletes its row, so its next call fails, and a
  sign-in's refresh and access tokens are then posted to the authorization server's `revocation_endpoint` (RFC
  7009) through the same egress rules, best effort (10 seconds each; a server without one keeps its tokens until
  they run out). The
  object is still bound as `GithubAccount`, and GitHub's rows keep the names they had (`token`, `who`, `policies`,
  `states`): renaming either rewrites every person's account, which is Simon's to run.
- **A file's connections.** The file's AppRunner keeps the ids of the custom connections added for it, each with
  whose it is (`connections` in its storage), so its LiveWorker's `list()` and `fetch()` find the owner's account. The
  account decides every call; the runner's list only says where to ask.
- **Shell routes** (ShellEntry `/connections…`): `GET /connections`; a provider's `POST /connections/<provider>/connect`
  (`{}` starts: the provider's URL with `redirect_uri` `<shell origin>/settings/<provider>`; `{ code, state }`
  finishes), `DELETE /connections/<provider>` (GitHub: revokes the grant, `DELETE /applications/<client>/grant`) and
  `PUT /connections/<provider>/apps`; custom ones' `POST /connections/custom/probe`, `POST /connections/custom`,
  `POST /connections/custom/oauth` (start, then `{ code, state, iss? }` from `<shell origin>/settings/connections`)
  and `DELETE /connections/custom/<id>`; and an app frame's `POST /connections/call { app, declared, id, request }`
  and `POST /connections/list`. The shell names what the app declares from the bundle it verified, as it names the
  app for AI.
- **The page.** `appos.connections` (`add`, `list`, `fetch`, `remove`) posts `appos:connections` to the shell
  (src/lib/sandbox.ts). `appos.github` is the `"github"` connection; the shell still answers the `appos:github`
  message that apps built before connections send. Asking for a provider stays `appos.permissions.request("github")`.
- **LiveWorkers.** For a build that declares `appos.connections` (or `appos.github`, its older spelling for GitHub),
  the supervisor gives each request and RPC into the facet a random ticket (`x-appos-ticket`, or the RPC's caller),
  mapped to the caller's user id in the AppRunner only while that call runs (5 minutes at most).
  `env.appos.connections` sends the ticket, never a user, with each call (`InstanceApi.connections` →
  `AppRunner.platformConnections`), so app code can only act as the person it is serving now; `caller()` never shows
  the ticket. No ticket (schedules, webhooks, the open web): `no-caller`. `env.appos.github` is the same calls for
  the `"github"` connection. A LiveWorker can't add a connection: one is added only in appOS's dialog.
- **Config.** Worker secrets `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` on appos-cloud (nomOS secrets
  `APPOS_GITHUB_CLIENT_ID`, `APPOS_GITHUB_CLIENT_SECRET`), var `GITHUB_APP_SLUG` for Settings' install link. Without
  them `GET /connections` says `configured: false` for GitHub and its calls fail `not-configured`. Tests point
  `APPOS_TEST_GITHUB` at the mock (tests/cloud/mock-github.ts) and `APPOS_TEST_CONNECTIONS` at the custom servers'
  (tests/cloud/mock-connections.ts); both are refused in production.
- Tests: tests/unit/connections.test.ts and tests/unit/github.test.ts (the rules); tests/cloud/connections.spec.ts
  (no app code reads a key, a key goes to its own host only, one app's connection is no other app's, file's or
  person's, a removed one stops at once, an editor's stops when they stop being an editor in each way that happens
  and the owner sees and removes it, a removed sign-in's tokens are revoked at the server and one with no
  revocation endpoint is removed all the same, a viewer's request through the file is refused, no caller, MCP's OAuth end to end with a refresh); tests/cloud/connections-ui.spec.ts (appOS's dialog with a key and with the
  server's sign-in, Settings' list and Remove);
  tests/cloud/github.spec.ts and github-ui.spec.ts (GitHub as apps built before connections use it: Settings' connect
  and disconnect, a page's calls by scope, a LiveWorker's write-access check as TraceHub makes it, no-caller in
  onSchedule, an undeclared app); tests/unit/switchboard.test.ts (an app on connections).

### Webhooks

For services that can only call a URL (GitHub). It narrows decision 18 instead of dropping it: no URL reaches a
LiveWorker whose owner didn't open its file to the web ("Open to the web": appOS's own prompt, off by default) or that
didn't ask for one, and the URL reaches only `onWebhook`.

- `await env.appos.webhookUrl()` answers
  `<dashboard>/api/cloud/hook/<DID>/<actor id>/<key>` while the file is open to the web. Otherwise it throws
  `not-allowed: the file's owner hasn't allowed connections from the open web to it. The app asks with
  appos.requestOpenWeb() on its page.` The key (24 random bytes) is made on first use and lasts until the owner
  closes the file: closing ends the URL for good, and opening it again makes a new one. It is in the path, so it
  reaches request logs: it only says "deliver to this LiveWorker".
- A `POST` there runs the class's `onWebhook(request)` with the sender's
  headers and body. No user stands behind it: `caller()` is
  `{ roles: [], webhook: true }`, and there is no `x-appos-user`. **The
  handler must check the sender itself** (GitHub: `X-Hub-Signature-256`
  with a secret the LiveWorker keeps).
- The sender gets the handler's status and up to 2,000 characters of its
  body; no header the app set goes out.
- Refused: any request with an `Origin` or `Sec-Fetch-Site` (never from a
  page), anything but `POST`, bodies over 1 MB (413), more than 120
  deliveries a minute per LiveWorker (429). A file not open to the web, a wrong key, a LiveWorker that never
  asked for a URL, a deleted or unknown LiveWorker: the same 404.
- `onWebhook` can't be called over `_rpc`.
- **URLs from before the grant** (made before 2026-11-29, when any LiveWorker could have one): such a URL counts as
  allowed once. The LiveWorker's next delivery or call writes the grant, so the URL keeps working and its file shows
  as open in App info and Files until the owner closes it there. A build that doesn't declare `appos.openWeb` can't
  ask again after that.
- A host that the internet can't reach (a Mac on a tailnet) gets its deliveries through this cloud's relay
  (`cloud/relay.ts`; docs/host-contract.md, "Webhooks"): the sender gets 202, the host pulls and acknowledges.
- Tests: tests/cloud/platform.spec.ts ("webhooks": closed by default, the delivery, closing and opening again, a URL
  from before the grant), tests/cloud/open-web-ui.spec.ts (the prompt gives the URL, App info's Close ends it).

### Open to the web

The one grant behind every public URL to a file (2026-11-28, Simon: "appOS permission settings shouldn't allow apps
with endpoints"): git at its address (below), its LiveWorker's webhook URL ("Webhooks") and the URLs it signs
("Signed URLs") all answer only while its owner has it open to the web. Off by default; the app asks, appOS asks the
owner, and closing it in App info or Files closes all three.

Git at the address is for programs that can't sign in to appOS (2026-11-26, Simon: "one manifest field, git server
in the actor's fetch()", and "per actor … a permissions prompt where the app can ask to allow connections from the
open web"): `git` cloning a CodeStorage repository, at the file's address plus `.git` (Simon, 2026-11-26, of the CLI
URL it replaced: "this looks very long! it should just be the file path"). Like webhooks, it narrows decision 18
instead of dropping it: no URL reaches a LiveWorker its owner didn't open, what reaches it carries no identity, and
an address answers nobody without access differently from one that names nothing.

- **Manifest:** `"appos": { "openWeb": { "maxBody": <bytes> } }` (or `true`, `{}`: 1 MB). The app may ask, for any of
  its public URLs (an app that only wants a webhook URL declares `true`); declaring it opens nothing. `maxBody` is capped at 100 MB (the Workers runtime's own request limit). Only apps with
  `appos.actors` declare it (`parseOpenWeb`, src/lib/swbn/manifest.ts).
- **The ask:** `appos.requestOpenWeb()` in a frame running a cloud LiveWorker. The shell (src/lib/open-web.ts)
  answers at once when it is open; otherwise it shows its own prompt to the file's owner, "Allow connections from
  the open web to <file>? Don't allow / Allow" (PermissionPrompts). Only the owner opens a file.
- **The grant lives on the LiveWorker**, never with the app: the runner's `open-web` record, set by the shell's
  `_openweb { open }` call, owner only, refused for a CLI's token (an agent on the person's account doesn't open
  their file to the internet), and never reachable from a frame (the shell's relay refuses it, like `_delete`).
  `_openweb` needs a build that declares `appos.openWeb`. The AppStore's listing carries `openWeb: true` so App info
  and the Files app (`appos.files.all()`, `appos.files.closeOpenWeb(key)`) show it and close it. Default: closed.
- **The route:** git's smart HTTP at the file's address ("File paths") plus `.git`:
  `<dashboard>/<handle>/<folders>/<name>.git/info/refs`, `…/git-upload-pack` and `…/git-receive-pack`
  (`parseGitAddress`, src/lib/address.ts). `.git` comes off the last segment only; the resolver then tries the name
  as it is and without its display extension, as for any address, so `…/plan.repo.git` names `plan` too, and a file
  named `old.git` is at `…/old.git.git`. Any other path at an address is the shell's page for a browser's page load; for anything else it is the agents'
  edge (docs/oauth.md, "At a file's address"), never anonymous. The dashboard
  refuses a request with an `Origin`, `Sec-Fetch-Site` or `Cookie` (403 `browser`), drops every `x-appos-*` header the
  client sent and sends it to AppEntry as `/v1/at/<the path>`. AppEntry resolves the address without a user (the
  owner's handle in the Directory, the path in their Drive) and calls that LiveWorker's runner.
- **One answer for nothing** (since AUI-408 the 401 also carries `Bearer resource_metadata="<the repository's
  metadata>"`, from the path alone, before the Basic challenge). An address that names nothing (no such handle or file, a folder, a file in Trash, on
  another host) and every refusal of one that does get the same 401 with `WWW-Authenticate: Basic realm="appOS"`, so
  git asks for a token and nobody learns a file is there: a file not opened, a build without `appos.openWeb`, a
  bearer token (a platform token never reaches an app; a CLI has its LiveWorker's CLI URL), the rate limit, the body
  limit, and any 4xx the app answers (no token, a wrong one, someone without a role). The app's 2xx, 3xx and 5xx
  pass. An app that refuses a member in its own words answers 200 in its protocol (CodeStorage: git's `ERR` line for
  a viewer's push).
- **The CLI URL** (`<dashboard>/api/cloud/cli/app/<DID>/actor/<id>/<rest>`) is the CLI path only. Without a bearer it
  is 401 `signed-out`, as before the open web.
- **`url`** (`_info`'s `openWeb`, `appos.requestOpenWeb()`) is the file's address plus `.git`, read when asked: it
  follows renames, moves and the owner's handle, and the old one names nothing (no redirects, as for addresses).
  There is none while the file has no address: its owner has no handle yet (the shell's `requestOpenWeb` claims the
  caller's first, as Home does) or it isn't in their Drive. Files on other hosts have no address and no open web yet.
- **What the app gets:** its class's `fetch()` at git's route (`/info/refs`, …), with the request's own headers
  (`Authorization` untouched) and no `x-appos-user`, `x-appos-roles` or `x-appos-via`. The platform strips every `x-appos-*` a client
  sent on every path, so no identity header always means nobody the platform vouches for: the runtime runs it with
  `caller()` `{ roles: [], web: true }` and `identity.user` undefined (never the owner, as outside a request). The
  app checks who it is, for example tokens it gave its members, checked against `env.appos.members()`.
- **Bodies** stream through to the build's `maxBody` (a larger `Content-Length` is 413 before the app runs; a
  chunked body is cut off there for the app and answered 413 once the rest has come). The facet is attached before a streamed body goes, so the
  supervisor's one retry never needs it again. Writes count against the storage quota (507).
- **Answers** stream back with the app's status and headers, minus `Set-Cookie` and `x-appos-*`, with
  `Cache-Control: no-store` and `nosniff`.
- **Limits:** 600 requests a minute per LiveWorker (the 429 is the 401 above at an address). No WebSockets. Anyone who
  guesses an address can spend that minute's budget, since the count comes before the app's check.
- Closing it (App info, Files) takes effect on the next request, and ends the webhook URL and every URL it signed too;
  a build without `appos.openWeb` closes the git route while it runs (the grant stays). Trash closes it too.
- Tests: tests/cloud/open-web.spec.ts (closed by default, undeclared refused, owner only and no CLI, headers, one
  answer for nothing, bearer and browser refused, git's routes only, rename, move and handle change, body limit,
  revoke, delete), tests/cloud/open-web-ui.spec.ts (the prompt, the webhook URL it allows, App info's Close),
  tests/unit/address.test.ts (the
  address parser), tests/unit/runtime-web.test.ts (nobody, never the owner).

### Signed URLs

A URL a LiveWorker signs lets one path under its file's address through, with no sign-in, until it expires: for a
program that can't sign in, such as `npm i '<signed URL>'` or a one-time `curl -O`. Browsers never use it: a page
load at an address opens the file in appOS. Like every public URL, only while its owner has the file open to the web
("Open to the web").

- **`await env.appos.signUrl(path, { ttlSeconds })`** answers `<file address><path>?appos-sig=<expiry>.<mac>`: 15
  minutes unless asked, 1 to 3600 seconds when asked. `path` is one or more segments under the file (`/pkg.tgz`),
  written encoded or not; it is signed in one spelling (each segment decoded and encoded again), and the URL carries
  that spelling. Refused (it throws): an empty segment (`//`, a trailing `/`), `.` or `..` however spelled, a `/`,
  `\` or control character once decoded, `?` or `#`, and a first segment that is the platform's (`_…`); and
  `not-allowed: …`, as `webhookUrl()` throws it, while the file isn't open to the web. Undefined while the file has
  no address.
- **The edge** (AppEntry `#signed`) lets a request through only when all of these hold: GET or HEAD; no
  `Authorization`, no WebSocket, and `appos-sig` the query's one parameter; the address reaches a cloud file now, open
  to the web; and
  the signature verifies for this deployment's origin, that file's app and LiveWorker id, the path under it in its
  one spelling, and an expiry that is still ahead and at most an hour away (checked here, whatever was signed).
  Anything else gets the address's one answer for nothing ("At a file's address" in docs/oauth.md), so a probe
  learns nothing.
- **The signature:** HMAC-SHA256 with the deployment's own secret (KeyStore `urlSecret`, 32 random bytes made on first
  use, never sent anywhere), over `appos-signed-url/v1`, the origin, the app's DID, the LiveWorker id, the path and
  the expiry. WebCrypto's verify compares in constant time, and a MAC has one spelling. It fits no other deployment,
  app, file or path. It names the file, not its address: until it expires, its `appos-sig` works at any address that
  reaches the file (the new one after a rename, a move or a new owner's handle; the name in another case, or with an
  extension such as `.git` or `.zip`). Only closing the file to the web, Trash or deleting the file ends it sooner.
- **What the app gets:** its class's `fetch()` at the path in its one spelling, without the query. Headers are the
  client's own, minus `Authorization`, cookies and every `x-appos-*`. Nobody signed in: `caller()` is
  `{ roles: [], signed: true }`, whoever holds the URL (it says nothing of who had it signed, so never that the owner
  approved this request), `identity.user` is undefined and `passport.validate` answers `null`.
- **The answer** goes back without `Set-Cookie`, `x-appos-*`, the cache headers a CDN or a proxy would keep it by
  (`CDN-Cache-Control`, `Cloudflare-CDN-Cache-Control`, `Surrogate-Control`, `Expires`), `Clear-Site-Data`,
  `Refresh`, `Link` or CORS (`Access-Control-*`), and with `Cache-Control: no-store`, `nosniff` and the sandbox
  policy; the app's 401 and 404 become the answer for nothing. An event stream ends when the URL expires, as an
  agent's ends with its token; any other answer, once begun, goes out whole. Each LiveWorker takes at most 600 such
  requests a minute.
- Anyone holding the URL can GET that path until it expires, so an app signs only what it would hand that person
  anyway, for as short a time as it can.
- The URL shows the file's address (its owner's handle, its folders and its name) to whoever gets it, and what keeps
  it keeps that too (`npm i <url>` writes it into package-lock.json).
- Tests: tests/unit/signed-url.test.ts (paths, lifetimes, signatures, the answer's headers), tests/unit/streams.test.ts
  (an event stream ends at its expiry), tests/unit/runtime-web.test.ts (nobody, never the owner),
  tests/cloud/signed-url.spec.ts (the edge: GET and HEAD as nobody, one spelling, every refusal the same as nothing,
  the answer's headers, expiry, an event stream ended, any address of the file, Trash, only while open to the web).

### More room for files

A LiveWorker's blobs have room for 1 GB and 10,000 blobs. An app that needs more for a file (Tracelake keeps a
person's agent traces, several GB) asks its owner for it, the way it asks to open a file to the web (2026-12-06,
Simon: "appOS apps should be able to prompt for more storage access on hosts that support it").

- **Manifest:** `"appos": { "storage": true }`: the app may ask. Declaring it gives nothing. Only apps with
  `appos.actors` declare it (`parseBackend`, src/lib/swbn/manifest.ts).
- **The ask:** `appos.requestStorage(bytes)` in a frame running a LiveWorker, `bytes` being the room the app wants in
  all. Room enough already: `{ allowed: true, bytes }` at once (`bytes` the room it has), for anyone in the file.
  Otherwise the shell (src/lib/storage.ts) shows its own prompt to the file's owner, "Let <app> keep up to <amount>
  of files in <file>?" (PermissionPrompts): Allow answers `{ allowed: true, bytes }` with the new room, Don't allow
  `{ allowed: false, bytes }` with the room it still has. Refusals (CloudError codes): `host-limit` for more than the
  file's host gives one (`most` in the error, when the host gives any), before anyone is asked; `forbidden` for
  someone other than the owner when it would need the prompt; `not-declared` without `appos.storage`.
- **The grant lives on the LiveWorker**, on its host, beside its blob index (`Blobs.setRoom`, cloud/blobs.ts): the
  shell's `_storage { bytes }` call, owner only, refused for a CLI's token, never reachable from a frame (the shell's
  relay refuses it, like `_openweb`). More room needs a running build that declares `appos.storage`; less never
  does. Any amount up to 1 GB is the 1 GB every file has. `_info` answers `storage: { bytes, blobs, most }`: the room
  now, the blobs it allows, and the most the host gives one (null where the host keeps no blobs). The AppStore's
  listing carries `storage` (the bytes given past 1 GB) so App info shows it.
- **The cloud gives up to 20 GB a LiveWorker** (`LIMITS.blobRoomBytes`, R2 at about $0.015 a GB-month, so $0.30 a
  month for a file at the most); `_storage` past it is 409 `host-limit` with `most`. The blob count grows with the
  room: 10,000 for every GB. One blob is still at most 1 GB.
- **Taking it back** (App info's "Take back", `_storage { bytes: 0 }`) deletes nothing. Everything stays readable;
  a put that would go past the room fails `full`, as at any cap, until the app deletes enough. Deleting the file for
  good drops its room with its blobs. A host that later gives less (its disk policy) caps the grant there, and gives
  it back when it gives more again.
- **Only blobs.** The LiveWorker's SQLite keeps its own 256 MB ("Quotas and limits").
- Tests: tests/unit/blobs.test.ts ("room"), tests/unit/cloud.test.ts (`appos.storage`), tests/cloud/storage.spec.ts
  (the grant and its limits, owner only and no CLI, the blobs using it, taking it back, the prompt and App info).

## No fetch path to a backend

Decision 18: private origins are never reachable through plain `fetch`. A
URL can come from anywhere (a link, a chat message, another site, a
redirect), so if a URL could name the backend, code that fetches URLs could
be turned into calls to it.

- **Exceptions:** a LiveWorker's webhook URL ("Webhooks"), git at a file's address ("Open to the web") and a URL a
  LiveWorker signed ("Signed URLs"), each only while the file's owner has it open to the web, and each carrying no
  identity.
- **Frontends:** the backend has no URL. `backend.fetch(path, init)` and
  `backend.connect(path, protocols)` in `appos-client` post to a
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
  and private or special-use names even when `appos.network` lists them,
  and any host that resolves to a private address (`cloud/egress.ts`).
  The cloud's own fetches (DID documents, feeds, bundles) are GETs to public
  https hosts on 443, without redirects or credentials, except the store-only
  app folders, which it reads through the dashboard's `StoreFiles`
  entrypoint (a service binding, GET of store paths only).

## LiveWorkers and sharing

- `POST /v1/actors/<Class>` makes a LiveWorker with a fresh key; its Durable
  Object is named `room / app / Class / key` (the old prefix stays, since it
  names stored data). Only this makes one; any other
  path to an id that names none is `404 no-actor`. A user owns at most 50
  per app.
- Grants: the owner gives and takes `editor` or `viewer` by user id
  (`_members`). Only people with a role reach the LiveWorker. Everyone else gets
  `403 not-member`.
- Share links (`_links`, the owner only): `POST { role, expiresIn? }` makes
  one (`{ id, key, role, expiresAt }`; 7 days unless `expiresIn` says
  otherwise), `GET` lists them (role, expiry, state, who joined by each,
  and a live one's key to copy again), `POST { rotate: id }` replaces one
  with the same role and lifetime, `DELETE { id }` revokes one. At most 20
  live links. The LiveWorker keeps only each key's hash; it derives the key from
  a secret of its own and the link's id. `_join { key }` gives the link's
  role at once and records the link; a revoked link answers `bad-key`, an
  expired one `link-expired`. People who joined by a revoked link keep
  their role.
- Invite: the Share sheet (Home, the Files app, `appos.openShare`) takes a handle or an appOS ID ("Handles") and
  grants with `_members`. Sharing is per file; there are no shared folders.
- `_members`: `GET` gives `{ owner, members, roles, rev }`, and the owner
  also `via` (each person's link id, `direct`, or null for a grant from
  before links were recorded). `DELETE { user }` by the
  owner revokes a person; the link they joined by is revoked too, and when
  it was still live a new one with its settings is made and returned as
  `rotated: { id, key, role }`. `DELETE { user: <self> }` by anyone else
  leaves. `_people` (any member) answers `people()`, each with their `handle`
  when they have one.
- `_invite?role=`: the app's own share sheet. It answers the role's standing
  link: the key a file had before links (one per role, now a link with no
  expiry, working until revoked or rotated), or, when none is live, a new
  7-day link the owner makes by asking. Only the owner makes one; members
  read the one there is; viewers only the viewer one.
- Share links:

  `https://<dashboard>/a/<app DID>/<actor id>?h=<bundle hash>#k=<invite key>`

  - `h` is the SHA-512 of the inner `.wbn`, hex. It is a hint: which build
    to fetch when the recipient has no copy. It is never a requirement.
  - `#k` stays in the fragment, so it never reaches a server log.
  - `appos.share(id, role)` builds one.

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

The LiveWorker becomes a cloud live file on this device, or reuses the one
it has for that LiveWorker, and opens in a tab. It is in Recent files from then on.
There is no install sheet: the
tab's tooltip and App info show the publisher, and the backend can only
reach the hosts its signed manifest lists.

If the user is signed out, the app's own sheet says "Sign in to appOS
Cloud". Sign-in returns to the link with its `#k` (kept in
sessionStorage across the redirect).

## Live files

A live file is this device's record of a file: one instance of an app, local
to the device, or a LiveWorker on any host. It references the app's code, the
verified bundle the dashboard caches. Home shows apps; Recent files lists
every file: the LiveWorkers each host lists for each app (`appos.liveWorkers.list`
across hosts) and the live files, newest first (`src/lib/files.ts`,
`src/pages/Dashboard.tsx`). Opening a LiveWorker makes its live file the first
time. Opening an app opens its last-used live file (`openedAt`, set when its tab
opens or is selected), or a new one. The cloud's LiveWorker list carries each
LiveWorker's `size` (bytes, as its runner last measured it, in AppStore's
`rooms.size`) and `updated` (ms, when it last changed, in `rooms.updated`): set
when it is made, then by its runner after an RPC or a request other than GET or
HEAD that wrote rows (the facet's SQLite `total_changes()`, KV writes included),
at most once a minute (a trailing note after a busy minute). A write no such
call made (a schedule, a socket message) shows from the next one's time.
`appos.files.list()` shows it as `updatedAt`.

- **Store:** the dashboard's IndexedDB `liveFiles` (v5; `grains` until the
  LiveFile rename, moved over by the v5 upgrade): `{ id, app, did,
  kind, actor?, link?, live?, title?, from, primary?, createdAt, openedAt? }`.
- **Home files:** an app with `appos.home` opens its home file on the
  default host (`POST /actors/<Class>?home`, made once; the cloud keeps it
  in AppStore's `homes` table), else another host's.
- **Origins:** every live file of an app runs on the app's origin,
  `label(DID)`, so the cloud's token and origin rules are unchanged. Local
  live files share that origin's storage; the SDK tells the app which live file it
  runs (`appos.liveFile()`) so it can keep them apart. A cloud live file's LiveWorker is
  `liveFile.actor`.
- **New** (on Home): a LiveWorker on the default host when the app declares
  LiveWorkers, else a local live file. `appos.newLiveFile()` from inside an app does
  the same.
- **Shared by link:** a local live file with `live: { id, key }` keeps its data in
  the cloud and syncs it with everyone who has its link (see "Shared by link"
  below).
- **File links (old):** `/a/<app DID>/<name>#d=<data>` (base64url, up to
  256 KB) opens this device's local live file for that link (`link: <name>`),
  made on first open, and lands the app on `/#appos-data=<data>`,
  which the SDK hands over once (`appos.launchData()`). Reopening the link
  reopens the same live file; the app fills it only when it's new. Links shared
  before link sharing keep opening; Markdown shares by link now.
- **Deleting:** a confirm, then the live file goes. A local live file that was the
  app's last erases the origin's storage (boot page `appos:erase`: local
  and session storage, IndexedDB, caches, OPFS, cookies, and the sandbox's
  copy of the bundle). One of several is reported to the app at its next
  launch (`appos.onLiveFileRemoved`). A cloud LiveWorker its owner deletes goes
  to Trash (`_delete`; 30 days, then for good); anyone else's leaves only
  their view on this device, and stays for its owner and members.
- **Remove** (an app, in Apps): its live files, their data and its code.

## Files and folders

A file's name and folder belong to its host, next to its other records, not to a device. In the cloud each person has
a **Drive** (`cloud/drive.ts`, one Durable Object per person): their folders `{ id, name, parent }` and, for each
file they own, `{ app, id, name, folder, named? }`. The app's AppStore stays the truth for which files exist, who
holds a role and what is in Trash; the Drive only names and places them. (Simon, 2026-11-26: "make the files in
appOS the actual files", "file names are unique", folders for organizing, sharing per file.)

- **Names** are unique within a folder by name alone, like a filesystem's: no extension or type counts, case
  doesn't count, and files and folders share a folder's names. A name is one line, at most 120 characters, without
  `/` or `\`.
- **New files** take the first free of "<app name>", "<app name> (2)", … at the top (`POST /actors/<Class>?name=`,
  which the shell sends with the app's name; the class name without it). Making a file never fails on its name.
- **Rename and move** onto a taken name answer 409 `name-taken`. A folder can't move into itself (`bad-move`), and
  only an empty one is deleted (`not-empty`): no file goes with a folder.
- **An app's title** (`appos.setTitle`) renames its file, to the next free name, until a person renames it; then
  the person's name sticks (`named`).
- **Trash** frees a name. Restoring takes the name back, or the next free one, in its folder, or at the top when the
  folder is gone. Delete now (`_purge`) and the 30-day purge forget it.
- **Someone else's file**, shared with you, shows its owner's name at your top level. Its folder is the owner's.
- **Routes** (ShellEntry, the signed-in page; `/api/cloud/cli/drive…` takes a CLI's device login the same way, as `appos drive` does):

  | | |
  |---|---|
  | `GET /api/cloud/actors` | every app's files (as before), each with `title` (its name), `folder` and `shared` (someone besides the owner is in it), and `folders` |
  | `GET /api/cloud/drive` | the Drive itself: `{ folders, files }` |
  | `POST /api/cloud/drive` | `{ op: "rename", app, id, name, auto? }`, `{ op: "move", app, id, folder }`, `{ op: "mkdir", name, parent? }`, `{ op: "folder", id, name?, parent? }`, `{ op: "rmdir", id }` |
  | `POST /api/cloud/drive/migrate` | `{ dry?, names? }`: names the files a person owned before the Drive (the oldest of a name keeps it; the rest get " (2)", " (3)"), dry unless `dry: false`; `names` gives each app's name by DID |

- **Other hosts and this device** keep no folders yet. The Files app lists their files at the top; this device's
  names are unique among its files on rename.

## File paths

A file's address is its owner's handle, then its folders and its name, on its host's origin (Simon, 2026-11-26: "at
the host domain, the user handle slash the file path"):

```
https://appos.assistant-ui.workers.dev/simon/Work/Q4%20plan.board
```

- **The extension is for show.** A file's type is its app's DID. `appos.extension` in the manifest is shown after its
  name and added to its address; resolving tries the last segment as it is, then without its extension, so
  `…/Q4 plan` names the same file. Uniqueness never counts it.
- **Access stays per file.** `GET /api/cloud/path?p=<path>` answers `{ app, id, role, hash? }` to the owner and to
  members; to anyone else, and for a path that names nothing, a file in Trash or a folder, the same 404
  `not-found`. Signed out: 401. A CLI on its device login asks `GET /api/cloud/cli/path?p=<path>` with its access
  token as the bearer and gets the same answers (the Board CLI's `board attach <address>`); a browser there is 403.
- **Opening one** (`src/pages/PathOpen.tsx`, the SPA's `/:handle/*`) resolves it, then opens it as a share link
  without a key, `/a/<DID>/<id>?h=<build>`. A path whose first segment can't be a handle goes Home, as before.
- **Paths are addresses, not ids.** Renaming or moving a file changes its address; the old one names nothing (no
  redirects in v1). `GET /api/cloud/actors` carries each file's `path` (its owner's, also for files shared with the
  user) and the caller's `handle`; the Files app's Copy link copies it.
- **Git at an address:** a file open to the web takes git's smart HTTP at its address plus `.git`
  (`…/simon/Work/Q4%20plan.git`), for its owner's and members' tokens ("Open to the web").

## Your page's URL

An open file's URL in appOS is `/apps/<file id>`, then the path your page is on, so the address bar shows it:
Bakeoff's run 3 is `/apps/<file id>/runs/3`. Copying it, reloading, or opening it in a new tab lands on the same page
of the same file, and back and forward move your page with the URL. Your app's root (`/`) is the file's own URL.

- **Use real paths and plain history.** `history.pushState`, `replaceState`, back and forward, a hash change: the
  sandbox's script on every page reports where it is (`appos:location`), so any router works with no code of yours.
  A page reached only in memory (state, no path) can't be linked to.
- **Every path serves your page.** The sandbox answers a navigation to a path your bundle doesn't hold with your
  primary document, so a link or a reload on `/runs/3` gets your page, which reads `location` as it starts.
- **appOS moves you with `appos:navigate`** (docs/host-contract.md §8): a `pushState` and a `popstate`, as back gives,
  so your router follows.
- **What appOS takes:** a path on your own origin, at most 2,048 characters once normalized and percent-encoded,
  never `/__appos/`. Anything else, and appOS's own launch fragments (`#appos-…`), stays out of the URL, which then
  names the file alone. The query is yours, except `side`, appOS's side window. Your frame can't navigate appOS
  itself (no `allow-top-navigation`), so this is the only way your page reaches its address bar.
- `<file id>` is this browser's record of the file (a live file), so the URL opens here. A file's address
  (`/<handle>/<folders>/<name>`, "File paths" above) names the file on any device, and opens on the app's start page.

## Handles

Each person has a handle in the cloud (`cloud/handles.ts`, one `Directory`): unique, URL-safe (2 to 32 lowercase
letters, digits or dashes), and changeable. People invite each other by it, and file paths start with it. The
id stays what everything is keyed by; a handle only points at it.

- The first `GET /api/cloud/me` or `GET /api/cloud/actors` claims one from the email's local part ("simon@…" → `simon`, then `simon-2`, …).
  The auth adapter derives it; the email never gets past it, and none is kept.
- `PUT /api/cloud/me/handle { handle }` changes it (409 `handle-taken`, `reserved` for the dashboard's own paths,
  400 `bad-handle`). The old one is free at once. Manage accounts shows it with Change.
- `GET /api/cloud/people/<handle>` answers `{ id, handle, name?, image? }` (404 `no-person`). The Share sheet's
  Invite takes a handle or an appOS ID and grants it with `_members`, so `onAccess` hears `granted` as for any
  grant; a grant also puts the file in the person's files on every device.

## Shared by link

A live file shared by link keeps its data in the appOS cloud. It has no owner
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
one live file for the file in Recent and opens it. The shell holds the socket
(`src/livefile/serve.ts`) and relays it to the frame over a port, with
reconnects.

**SDK:**

```ts
const { url } = await appos.shareFile(text); // moves this file to the cloud; its link
const file = await appos.liveText();          // undefined when the file isn't shared by link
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

- The build the instance was made with starts it.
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
  - **A member's newer client:** the upgrade waits for the owner. The newer
    client gets `409 upgrade-pending`: "This LiveWorker runs Draw 1.1.0; its owner
    must approve 1.2.0". The owner sees "Someone wants to update Draw to
    1.2.0 (not in the published feed)" with Approve and Deny (`info()`, or
    `_upgrade`). If denied, the LiveWorker keeps its version and the requester gets
    `upgrade-denied`. A request for a newer version replaces a denied one.
    Older or equal clients keep working throughout.
  - **The owner's newer client** approves it implicitly.
- **Without any client.** An instance also follows its trusted feeds by
  itself, so a new build reaches it when nobody has it open (an agent's CLI,
  a board no page has open). The app's store polls the feeds its instances'
  running builds trust, every minute; when their newest build is one it
  hasn't seen, it asks each instance to check. Any request (a CLI's too)
  checks as well, at most once a minute per instance. Either way the
  instance moves to the newest build those feeds list above the highest it
  ran, by the rules below; a listed build that is refused (another signer, a
  bundle that isn't what the feed says) is skipped for the next one down. A
  feed that can't be read changes nothing and is read again at the next
  poll. Nothing here asks the owner: only what a feed lists moves an
  instance this way.
- Every upgrade:
  - must be signed by a key the instance trusts: the DID's current keys
    include the signer, and the signer is pinned or endorsed by a pinned key
    (`checkIdentity` with the running identity; no takeover in the cloud);
  - must be a higher build. Nothing moves an instance to a lower one;
  - restarts the facet with the new class, at the first call that reaches it, and
    ends the event streams the old build answered (their clients reconnect to
    the new one and resume from their cursors). `onUpgrade(from, to)` runs once,
    before anything else reaches the new build (calls that come meanwhile
    wait for it), from the build that last ran: `from` is that build's
    version, even when a build in between never ran. If it throws, it runs
    again before the next call, and nothing reaches the new build until it
    succeeds, so it must be safe to run twice.
- Statewire LiveWorkers also negotiate their wire version (`Statewire-Version`,
  `Statewire-Protocol`) on top of this.

## The client SDK (`appos-client`)

```ts
import { appos } from "@assistant-ui/appos";

const { id } = await appos.liveWorkers.create("Notes"); // signed out: CloudError "signed-out" (and the sheet)
const notes = await appos.liveWorkers.open(id);     // info; shows the owner a waiting upgrade
await notes.call("add", "milk");               // RPC
await notes.fetch("/list");                    // the class's fetch()
const ws = await notes.websocket("/live");     // a WebSocket-like BackendSocket
await backend.fetch(`/actor/${id}/list`);      // the handle under all of these (no URL)
await appos.liveWorkers.grant(id, otherUserId, "editor"); // owner
const url = await appos.share(id, "viewer");   // copy and send
await appos.liveWorkers.launched();                 // the LiveWorker a share link opened the app on, joined
appos.onUpgrade((from, to) => migrate(from, to));
await appos.install(swbnBytes);                // another app: appOS asks, then installs and opens it
```

`appos.install(bundle)` hands appOS a signed bundle the app made or keeps (Bakeoff's Play: an app an agent built,
kept in its LiveWorker's blobs). appOS asks in its own prompt, "Install <name> from <app>?", saying whether its
backend may reach the network, and only then installs it and opens it in a tab; "declined" otherwise. A bundle not
signed by a key its DID lists (the did:key itself, or one in its did:web or did:plc document) is refused with
"bad-bundle" before anything is asked, the same whether that app is installed or not. A bundle of an
app already installed updates it, asking "Update <name> to <release>, from <app>?", and only with a newer release; the very bundle installed only opens the app, asking "Open <name> from <app>?". For
one that isn't newer appOS tells the person "<name> is already on <release> or newer", and the app gets "declined"
once they close it, as after a no. The bytes come
from the frame because nothing in a file has a URL a browser can fetch ("No fetch path to a backend"), so an install
link can't name it. The app it installs is any other app, with its own origin and data (src/lib/app-install.ts).

The SDK asks the shell over postMessage (`appos:hello`,
`appos:backend` with the handle's port, `appos:share-link`, `appos:sign-in`,
`appos:update-from-cloud`). The shell
answers only frames it opened, on their own origin. The SDK shows its own
sheets for sign-in, "Update to join", a pending upgrade, and the owner's
Approve and Deny.

## Statewire, the recommended sync (`appos-statewire`)

Backends are generic; Statewire is the default for shared state. Each file is one Statewire host, which serves the
page's live state and the file's MCP server. The baseline app (`apps/baseline`) is the whole pattern in two files.

```ts
// backend
import { fileEvents, statewireFile } from "appos-statewire/server";
const NotesHost = resource((file: NotesFile) => {
  const [state] = useStatewireState(() => ({ notes: file.notes.all() }));   // read from the LiveWorker's SQLite
  const added = useMcpEvent({ description: "A new note.", payload: NOTE });
  useEffect(() => file.events.attach({ added: added.emit }), [file, added.emit]);
  const commands = useStatewireCommands({
    add(text: string) {
      const note = file.notes.add(text);
      state.notes.push(note);
      file.events.emit("added", note, this.caller);
    },
  });
  const mcp = useMcpServer({ state, commands }, { name: "notes", tools: { /* … */ }, events: { added }, eventStore: file.events.store });
  return { state, commands, mcp };
});
export class Notes extends DurableObject {
  #notes = new Store(this.ctx.storage.sql);
  #events = fileEvents(this.ctx.storage.sql);
  #host?: (request: Request) => Promise<Response>;
  #serve(request: Request) {
    this.#host ??= statewireFile(() => NotesHost({ notes: this.#notes, events: this.#events }), this.env);
    return this.#host(request);
  }
  onMcp(request: Request) { return this.#serve(request); }   // agents, at <file>/mcp
  fetch(request: Request) { return this.#serve(request); }   // the page, at /sw/stream and /sw/frames
}

// frontend
const { state, commands } = useStatewire({ transport: cloudTransport(notes) }); // a LiveWorker
```

- `statewireFile(host, env)` is one fetch handler: `/sw/stream` and `/sw/frames` are the host's state over
  StatewireHttp, `/mcp` (onMcp's request) is the MCP server, and any other path is 404. Its `authorize` returns the verified caller's
  user id with their roles as the claims, so commands read `this.caller.auth` (the id) and `this.caller.claims.roles`. Build it on the first request (env.appos is ready then).
- The data lives in the LiveWorker's own SQLite; the host's state is what the page shows, read from there when the
  host is built. Blueprints and Harvest keep only a `head` in it, which moves with every change, and the page reads
  what changed over its own routes.
- `cloudTransport(liveWorker)` is `StatewireHttp` on `<LiveWorker path>/sw`. It adds
  the app token and the build headers to every request, `/frames`
  included, because Statewire sends only its lease there. It shows the
  SDK's sheets on cloud refusals.

## Quotas and limits

| | |
|---|---|
| Request body from a frame | 1 MB |
| A body over its limit | read to its end and dropped before the 413 (up to 100 MB, 10 s), so the answer reaches the client rather than a reset (cloud/bodies.ts) |
| CPU per invocation of app code | 5 s (`limits.cpuMs`). wrangler dev doesn't enforce or measure it, so in the cloud suites `_info`'s `test.longestCallMs` gives a LiveWorker's longest call in wall time, an upper bound on its CPU for a call that waits on nothing (a push, a parse): a spec checks it against `test.cpuMs` |
| Subrequests | 10,000 for a LiveWorker's facet. They are charged to a request the facet still has open, so a stream it holds (SSE) is charged every call made while it is open; the supervisor restarts the facet after 9,000 `env.appos` calls, or after one call failed on the cap, which ends its streams (clients reconnect) |
| Instance storage (facet SQLite) | 256 MB; above it, writes get 507 (checked every 25 writes). At 80% the owner gets one notice in their appOS Inbox and the log a `storage-warning` line (again after it drops under 70%) |
| LiveWorkers a user owns per app | 50 |
| Members per LiveWorker | 100 |
| Bundles kept per app | 50; a new build past it prunes the lowest builds no LiveWorker runs or waits to approve, down to 40 (the newest 10 always stay) |
| Backend module | 4 MB; bundle 32 MB |
| Schedules | 100 pending per instance |
| Blobs | 1 MB a put, 1 GB a blob, 1 GB and 10,000 blobs a LiveWorker; up to 20 GB (and 10,000 blobs a GB) once its owner allows it ("More room for files") |
| Notifications | 30 per instance per hour; 100 kept per user |
| Shared by link | 512 KB each; 30 new per IP an hour, 200 a day; deleted after 90 days unopened ("Shared by link") |
| AI gateway (app servers) | The user's own key and each app's daily spend limit; no call caps; 4,096 output tokens a call (docs/nextjs.md, "AI") |
| Server secrets | 64 per app, 8 KB each (docs/nextjs.md, "Server secrets") |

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
- a non-member can't reach a LiveWorker; a wrong key is refused; invite keys
  give their role;
- network `none` can't fetch, and an allowlist blocks other hosts and plain
  http;
- RPC can't call platform or lifecycle methods;
- (`tests/cloud/connections.spec.ts`) no app code reads a connection's key or token; a key goes to its own
  connection's host only; one app's connection is no other app's, file's or person's; a removed one stops at once;
- (`tests/cloud/platform.spec.ts`) profiles carry names and avatars and
  never an email; a CLI gets an app token only for a valid accounts token
  of this audience, a browser gets none and can't use one; a schedule
  whose handler throws runs again with the same id;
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
- the link opens as a file on Home, without a sheet;
- "New board" makes a new file and tab, with a new cloud LiveWorker;
- a wrong `#k`, and a bad or unknown build hash.

## Out of scope in v0

- **Local mode** (the backend running in the browser for offline or
  anonymous use).
- **Web Push:** `notify()` stores notifications for the dashboard.
- **Profiles, CLI sign-in, schedules and `notify()` on other hosts:** cloud only.
- **Takeover in the cloud:** a backend whose keys changed without
  endorsement can't upgrade existing instances.
- **Platform key rotation:** it lives in `KeyStore`, and rotating it signs
  everyone's apps out of their tokens (an hour at most).
- **Per-app usage dashboards.**

## Operating

```sh
export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
pnpm cloud:deploy        # before the dashboard (it binds to the cloud)
pnpm test:cloud          # the cloud suites, local
```

- `pnpm test:cloud` runs side by side from several worktrees: each run
  takes free ports and its own wrangler dev registry, and
  `APPOS_TEST_PORT_BASE` pins the ports (README, "Cloud backends").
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
- A deploy of the cloud resets the AppRunners that are running (Cloudflare
  applies new code to an object that hasn't hibernated, and one a page
  polls never does), and what was in flight fails with "Durable Object reset
  because its code was updated." The edge sends a GET or HEAD once more on a
  new stub; anything else gets 503 `restarting` with `Retry-After: 1`
  (`cloud/runner-reset.ts`), never 500.
- Live checks after a deploy: `APPOS_LIVE=1 pnpm exec playwright test -c playwright.cloud.config.ts --project=live`.
