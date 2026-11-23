# The appOS host contract

What every appOS host gives an app's actor and its clients. An app is written against this page and nothing
else: it has no code for a particular host, and it behaves the same on each. A difference an app or a CLI
can see between two hosts is a bug in a host.

Two hosts exist:

| | appOS cloud | A personal host (nomOS on a Mac) |
|---|---|---|
| Actor runtime | Durable Objects (a facet per actor) | Pinboard (a pinned instance per actor, its own process) |
| Storage | the Durable Object's SQLite | Pinboard's SQLite file per instance |
| Wake primitive | the Durable Object alarm | Pinboard's `ctx.alarm` |
| Auth adapter | assistant-ui accounts (`accountsAuth`) | the host's one account (`singleUserAuth`) |
| Public origin | `appos.assistant-ui.workers.dev` | the host's own URL |

Everything below the table is the same. The shared parts are one implementation each, in this repository,
and a host other than the cloud takes them from the host kit (`pnpm host:kit`, `host/kit.ts`):

- the platform module that wraps an app's class and gives it `env.appos` (`cloud/runtime.ts`);
- bundle verification (`cloud/deploy.ts`);
- schedules (`cloud/schedules.ts`);
- the auth adapter interface and the single-account provider (`cloud/auth.ts`);
- app tokens (`cloud/token.ts`) and the request checks (`cloud/routing.ts`).

Where a runtime lacks something below, it is added to the runtime (Pinboard: harness-sdk). An app is never
changed for a host.

## 1. The actor

A class the app's signed bundle exports, one instance per actor, with:

- **Storage.** `this.ctx.storage.sql.exec(query, ...bindings)` (rows through `.toArray()`) and
  `this.ctx.storage.kv` (`get`, `put`, `delete`): real SQLite, the actor's alone. Writes made in one
  synchronous turn commit together. The host never reads it; the app never sees the host's.
- **Requests.** `fetch(request)` with the platform's headers: `x-appos-user` (the verified person's id) and
  `x-appos-roles` (`owner`, `editor` or `viewer`). The host strips anything a client sent under `x-appos-*`,
  `authorization` and `cookie`. Request bodies up to 1 MB. **Response bodies may stream** (a `ReadableStream`,
  e.g. `text/event-stream`) for as long as the client holds the request; the host passes chunks through as
  they are written and tells the actor when the client went away (`request.signal`, or the stream's cancel).
- **RPC.** `POST …/_rpc { method, args }` calls a method of the class; reserved names can't be called
  (`RESERVED_METHODS`).
- **`env.appos`**, from the first request on:

  | | |
  |---|---|
  | `identity` | `{ app, user, roles }` for the request being handled; the owner outside one |
  | `instance` | `{ className, name, owner }` |
  | `caller()` | the verified caller, or undefined |
  | `version` | the build now running |
  | `schedule(delayMs \| Date, data)` → id | runs `onSchedule(data, { id, attempt })` later, **at least once** |
  | `cancelSchedule(id)` | |
  | `notify({ title, body?, user? })` | a notice to a member (the owner by default); 30 an hour per actor |
  | `members()` | `{ owner, members, roles }` |
  | `profiles()` | `[{ id, role, name?, image? }]`: who the members are to show; never an email |
  | `webhookUrl()` | a public URL whose POSTs run `onWebhook(request)` with no caller |

- **Lifecycle methods the host calls:** `onSchedule(data, { id, attempt })`, `onUpgrade(from, to)`,
  `onWebhook(request)`.
- **Limits** (the same numbers on every host): 5 s CPU per invocation, 64 MB storage, 100 pending
  schedules of 16 KB each, 100 members, 1 MB bodies.

### Schedules

One implementation (`Schedules`). It keeps its table in the host's own SQLite for the actor and needs one
thing from the runtime: "wake me at T, at least once" (`setAlarm`), then `run(deliver)` when it fires.
A schedule's row goes only after `onSchedule` resolved; a throw is retried after 5 s, doubling up to 5 min,
300 times, then dropped. Handlers are idempotent. A runtime's wake may itself fire twice; that changes
nothing.

## 2. People

- **Auth adapter.** A host plugs in one (`AuthAdapter`): `verify(accessToken)` answers the person
  (`{ id, name?, image? }`) or null, and `handle(request)` serves the provider's routes. The contract a
  client sees is the same for every adapter:
  - `POST /api/auth/device/code`, `POST /api/auth/device/token`, `POST /api/auth/device/revoke`: the
    device grant (RFC 8628) for CLIs; the person approves the code on a page the provider names;
  - `GET /api/auth/oauth2/userinfo` with the access token;
  - access tokens are short-lived; refresh tokens rotate.
  A CLI signs in with `aui-auth/cli`, `cli({ issuer, clientId: origin, audience: origin, app: origin })`:
  against the cloud the issuer is accounts; against a personal host it is the host's own origin.
- **Roles.** `owner` (whoever made the actor), `editor`, `viewer`. The owner grants by id (`_members`);
  invite keys per role (`_invite`, `_join`); `_profiles` for a frame. A host with one account has one
  person: grants and invites exist and have nobody else to name.
- **Profiles** come from the adapter's person at the time of their requests.

## 3. Clients

- **The shell** (a signed-in appOS page) sends an app's requests with a credential the app never sees.
- **A CLI** trades its device access token for an app token and calls the actor by one URL:
  - `POST <host>/api/cloud/cli/token` with `Authorization: Bearer <device access token>` and
    `{ "app": "<DID>" }` or `{ "url": "<an actor's CLI URL>" }` → `{ token, user, app, exp, expiresAt, lifetime }`;
  - the actor's CLI URL is `<host>/api/cloud/cli/app/<DID>/actor/<actor id>`; its routes sit under it, with
    `Authorization: Bearer <app token>`;
  - never from a browser: a request with `Origin`, `Sec-Fetch-Site` or (on the token route) `Cookie` is
    refused with 403 `browser`.
  - A CLI can't make an actor or start one that never ran (409 `not-started`).
- **Errors** are `{ error, message }` with these codes on every host: `signed-out`, `bad-token`,
  `wrong-origin`, `browser`, `not-member`, `no-actor`, `not-started`, `bundle-unknown`, `storage-full`,
  `too-big`, `rate-limited`.

## 4. Webhooks

`env.appos.webhookUrl()` answers `<host>/api/cloud/hook/<DID>/<actor id>/<key>`. A POST there runs
`onWebhook(request)` with the sender's headers and body and no caller; the handler checks the sender. The
URL must be reachable by the services that call it: a personal host serves the route on its public URL, or,
if it has none, registers with the cloud host, which relays deliveries to it. Either way the URL works.

## 5. Proving it

A host passes when these run unchanged against it, given only its origin and a way to sign a test person in:

1. `tests/cloud/platform.spec.ts`: profiles, CLI sign-in, a schedule that fails and is retried, webhooks.
2. `tests/unit/host-runtime.test.ts`: the shared schedules and the single-account provider.
3. An app's own end-to-end run (the Board's `apps/board/scripts/e2e-cloud.mjs` in assistant-ui/board, and its
   CLI's `cloud-check.sh`).

## Where each host stands

The cloud implements all of it. The personal host (nomOS, `apps/web/server/appos-host` in the nomos repo)
runs actors from verified bundles with their own SQLite and the same platform module, as its one owner.
Still to do there, each against this page and none of it in an app:

- streaming response bodies (its actor process answers with a buffered body);
- `schedule()` (mount `Schedules` over Pinboard's `ctx.alarm`), `notify()`, `profiles()`, `webhookUrl()`
  and the hook route;
- the auth adapter (`singleUserAuth`, with a page that approves device codes behind the host's own sign-in)
  and the CLI token route and URL;
- `_members`, `_invite`, `_join`, `_profiles`, Trash (`_restore`, `_purge`).
