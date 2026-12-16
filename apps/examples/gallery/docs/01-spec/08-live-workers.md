# LiveWorkers

```json
{
  "name": "Draw",
  "appos": {
    "actors": {
      "Board": { "main": "board.js" }
    }
  }
}
```

- The app manifest lists the app's LiveWorkers: a name and the module that implements it.
- A LiveWorker is one instance of that class with its own state, addressed by an id. To the user it is a file: the Files app lists the LiveWorkers on every host ([App files](01-app-files.md)).
- The app asks to create a LiveWorker. The shell puts it on the user's default host: the appOS cloud, or another backend they signed in to.
- The app code is the same wherever the LiveWorker runs, and only uses web standards.
- One authoritative LiveWorker per file. Clients talk to it; it orders every change.
- An app can be a viewer over several LiveWorkers at once, e.g. a private board and a team board.
- Auth lives outside the app. The platform assigns roles and claims; the app decides what each claim may do.
- Sharing is appOS's: the app calls `appos.share(id)` and appOS shows its Share sheet.

## Declare them

- The name is the class the module exports, like `Board`.
- `main` is one bundled ES module in the bundle. It may import only `cloudflare:workers` and `node:*` ([Cloud backends](04-cloud.md)).
- For now every LiveWorker names the same `main`.
- `appos.actors` is the only form. A manifest without it has no LiveWorkers.
- `appos.home: true` gives the app a home file: a LiveWorker of the first class, made by the shell on first open ([Home files](01-app-files.md#home-files)).
- An app without it has no LiveWorkers in the cloud. Another host may still serve it LiveWorkers of its own, and `list()` finds them there.

## Use them

```js
import { appos } from "@assistant-ui/appos";

const { id, url } = await appos.liveWorkers.create("Board"); // the user owns it
const board = await appos.liveWorkers.open(id);
await board.call("add", stroke);

const mine = await appos.liveWorkers.list(); // [{ id, name, role, url, home? }]
```

- `create(name)` puts the LiveWorker on the user's default host. The app has no say. The answer's `host` says where it went.
- The id names the host and the class: `cloud-Board-<key>`, `home.example.com-Board-<key>`. Store it. `open(id)` goes to that host.
- `list()` lists the user's LiveWorkers on every host the shell is signed in to. `home: true` marks the app's home file there.
- An id on a host the shell isn't signed in to fails with `no-host`.
- Only `create` makes a LiveWorker. An id that names none is `no-actor`.
- `url` opens the app on the LiveWorker, for anyone who holds a role in it.
- A connection has `call(method, ...args)`, `fetch(path)`, `oauth(client)` ([Sign in to a provider](04-cloud.md#sign-in-to-a-provider-experimental)), `profiles()` and `info()`. Live sockets go through `appos.backend.connect(path)` ([Cloud backends](04-cloud.md#the-backend-has-no-url)).
- Open several ids to view several LiveWorkers at once.

## Hosts

A host is a backend the shell is signed in to. The shell holds one account per host; Manage accounts (in the avatar's menu) lists them, adds them and signs out of them. The user picks the default one, where new LiveWorkers go.

- **cloud**: the appOS Cloud, signed in to with an assistant-ui account (Add account → appOS Cloud). Each LiveWorker is a Durable Object with its own SQLite ([Cloud backends](04-cloud.md)). The default until the user picks another.
- **Any other host**, like nomOS on a Mac at `home.example.com`. Its name in ids is its URL's host. Its LiveWorkers are the user's alone there and never touch the cloud.
- The shell can be signed in to many hosts at once, each with its own token. Each file names its host, so it opens with that host's account; an app never picks or sees an account.
- Not yet: live sockets to LiveWorkers on other hosts, sharing them.
- Later: Trash on other hosts. Their deletes are for good for now.
- No separate places per host: the Files app and `list()` span them all.
- Hosts on this device are optional, and not built yet. They'd come with a warning: no sharing, and the data goes with the device.

### Other hosts

A host other than the cloud is its own OAuth authorization server. Any shell connects to any host with no registration and no shared account: the host signs its user in however it likes and decides who may approve.

- **The shell's identity.** A shell's `client_id` is the https URL of its client metadata document, on the shell's origin (OAuth Client ID Metadata Document, as ATProto does it). appOS serves `/oauth-client.json`:

  ```json
  {
    "client_id": "https://appos.example/oauth-client.json",
    "client_name": "appOS",
    "client_uri": "https://appos.example",
    "redirect_uris": ["https://appos.example/accounts"],
    "token_endpoint_auth_method": "none",
    "dpop_bound_access_tokens": true
  }
  ```

- **Finding a host's sign-in.** Manage accounts → Add account → Custom…, with the host's address (`home.example.com`, or `you@home.example.com` like an email address: the part after the @ is the host, and the whole is sent as `login_hint`). https only (http only on `localhost` or `127.0.0.1`), no credentials in the URL. The shell reads the host's authorization server metadata (RFC 8414), with no credentials and no redirects:

  ```json
  GET https://home.example.com/.well-known/oauth-authorization-server
  {
    "issuer": "https://home.example.com",
    "authorization_endpoint": "https://home.example.com/appos-host/authorize",
    "token_endpoint": "https://home.example.com/appos-host/v1/token",
    "response_types_supported": ["code"],
    "code_challenge_methods_supported": ["S256"],
    "dpop_signing_alg_values_supported": ["ES256"],
    "authorization_response_iss_parameter_supported": true
  }
  ```

  It is an appOS host when `issuer` is its own origin, `authorization_endpoint` is on that origin, `token_endpoint` is `<origin>/appos-host/v1/token`, and it does codes, S256 and ES256. It answers with CORS for any origin. Anything else is refused before the page leaves.

  Two optional fields describe the host: `appos_always_on: true`, a server that stays up (New counts it as one), and `appos_local_network: true`, a host on the person's own network (a LAN, a tailnet) under a name that doesn't say so. Once the person connected such a host in the shell, an app opened on one of its files gets `local-network-access` delegated to its frame, so its own calls reach the host in Chrome. A host is never taken as local from its name: a link can name any host. The browser grants it to appOS's origin, so that app can reach the person's network as appOS may: no app on an appOS cloud file, or on none, gets it.
- **Adding a host.** Adding one again replaces its token. An authorization code flow with PKCE (S256, required):
  - `GET <authorization_endpoint>?response_type=code&client_id&redirect_uri&code_challenge&code_challenge_method=S256&state[&login_hint]`.
  - The host fetches the document (https, no redirects, small and quick, cached briefly). `redirect_uri` must be in `redirect_uris` and on the `client_id`'s origin.
  - The host signs its user in and asks: "appOS (appos.example) wants to run apps on this machine." It sends the browser back with a short-lived, single-use `code`, the `state` and `iss` (required when its metadata says `authorization_response_iss_parameter_supported`), or `error=access_denied`.
  - `POST <host>/appos-host/v1/token`, form `grant_type=authorization_code&code&code_verifier&client_id&redirect_uri`, with a DPoP proof. The answer is `{ access_token, token_type: "DPoP", account? }`: an opaque host token, bound to the proof's key, and who signed in, `{ name?, email?, picture? }` (an https picture), which Manage accounts shows.
- **DPoP.** The shell makes an ES256 key whose private half can't leave WebCrypto, and keeps it with the token. A token that leaks is no use without the key.
- **Home files.** `GET /actors` marks the app's home file with `home: true`. `POST /actors/<Class>?home` answers it, made the first time (201) and the same one after (200). Only the shell sends `?home`; an app's own create never does.
- **Requests.** The shell calls the host at `<host>/appos-host/v1`. Ids on this wire have no host part (`Board-<key>`); the shell adds and takes off the host's name. Each request carries `authorization: DPoP <token>`, a `dpop` proof for its method and URL (with `ath`), and `x-appos-app: <DID>`, the app the shell runs. A host accepts a proof whose `iat` is up to 5 minutes old (and up to a minute ahead, for clocks that differ), each `jti` once. The shell signs an error report's proof ahead, so the report can leave a page that is closing, and sends it at most 3 minutes old: the other 2 minutes are for a shell whose clock runs behind the host's. The shell checked the bundle's signature, so it names the app.
- **Origins.** The host answers CORS for any origin, without credentials. It serves a request only when its `Origin` is the origin of the `client_id` the token was issued to.
- **Secrets stay in the shell.** The token and key stay in the shell. App frames never see them, and an app's own headers never override them.
- **Revoking.** Sign out of the host in Manage accounts (it revokes the token: `DELETE /appos-host/v1/token`), or revoke the device on the host.
- **Claims.** The host never trusts roles or users the shell or the app sends. Its LiveWorkers' claims are `{ app, user, roles: ["owner"] }`: the DID the shell named, the host's own user.
- **Code.** The host runs only code the app's signed bundle carries. It checks the bundle like the cloud does, under the DID the shell names, and keeps each app's LiveWorkers apart.
- **Sandbox.** Each LiveWorker has its own SQLite file and runs sandboxed: no network, no files but its own.
- **Delete.** `POST /actor/<id>/_delete`, the shell's only (never an app's): the host deletes the LiveWorker and its data, or refuses (403 when the user doesn't own it). Then `GET /actors` no longer lists it, and a home file is made again on the next `?home`.
- **Not yet on other hosts:** `schedule()`, `notify()`, alarms, streaming bodies.

### App tokens

Every host, the cloud too, hands each app a short token of its own, so an app's data never passes through the shell ([Cloud backends](04-cloud.md#the-backend-has-no-url)). The shell frames one page of the host, the broker (`dbat_frame_endpoint` in the host's `/.well-known/openid-configuration`), and each app asks it window to window. A token lasts 10 minutes and names one app's DID and the origin it was handed to.

- **Two cookies, neither the sign-in.** The broker cookie, `__Host-dbat_session`, is `SameSite=None` and reaches the broker only with storage access. The refresh cookie, `__Host-dbat_refresh`, is `Partitioned`: one per shell, there without storage access. Both are `Secure; HttpOnly; Path=/`. The `__Host-` prefix requires `Path=/`, so the path can't narrow them: the host reads them on its `/dbat/` routes and nowhere else.
- **The broker cookie ends** at sign-out on the host, at a visit to the host that finds the person signed out, or 14 days after it was set. A visit after 7 days replaces it, so a sign-in in use keeps one. Its refresh cookies end with it.
- **The refresh cookie** lasts 24 hours from its last use and is replaced at every use. A replaced one used again ends its family. So when an answer is lost on the way, the browser still holds the old cookie, its next ask ends the family, and the broker starts over from the broker cookie: one more tap where the browser wants one for storage access (Safari). There is no grace period for the old cookie: that would be time in which a stolen one works.
- **Consent is per shell, not per app.** The host asks once, on its own top-level page (`dbat_signin_endpoint`), whether the shell at an origin may open the person's apps with their account; until then the broker answers `consent_required`. The host learns which shell an app runs in only from the broker, which serves apps only once that shell named itself, and a token is good only for its own app. The host's own shell needs no consent.
- **Connect.** When a host's broker answers `login_required` or `consent_required`, appOS asks to connect the host and sends the whole tab to `dbat_signin_endpoint`, then back to its `redirect_uri` and on to the page it left: never a popup or a frame. That visit is top-level, so it sets the broker cookie even though it comes from the shell's site.
- **A connected shell counts as approved** on a host where shells connect over `appos-host/v1` ([Other hosts](#other-hosts)): the person approved it there in person. Removing the shell on the host ends that.
- **The button.** Where the browser wants a tap for storage access, the broker shows "Allow" (with the host's name where there's room). appOS shows it inside its own sheet, over the whole page and never in an app's area: "Safari needs your OK for appOS to reach <host>." Reaching a host is the shell's business, not an app's. It can't name the person: before storage access it holds no cookie that says who they are.
- **A sign-in that ends, ends its cookies.** A host that keeps its sessions checks at every token that the one behind the cookie is still good. A session revoked anywhere (a lost laptop removed in the host's session list) ends its broker and refresh cookies at that browser's next ask. A check that couldn't run signs nobody out. The appOS cloud keeps no record of sessions to ask yet: there they end at sign-out, at a visit, or after 14 days.
- **The host's door for apps** is `/api/cloud/app/v1/…`: CORS only for app origins, never with cookies, and the token must be this host's, for an app, unexpired, and sent from the origin it was handed to. appOS's controls are refused there (`403 shell-only`).

## Delete

- appOS deletes files, not apps: the calls below are the shell's. An app frame that sends them gets 403.
- Only the owner deletes. Anyone else gets 403 `forbidden`.
- `POST /actor/<id>/_delete` (`{ title? }`): in the cloud, the LiveWorker goes to Trash. Nobody reaches it, no list shows it, it is no one's home file any more, and its schedules wait until it is restored.
- `GET /trash`: the owner's Trash, `[{ id, name, title?, deleted }]`. 30 days after `deleted` it goes for good.
- `POST /actor/<id>/_restore` and `POST /actor/<id>/_purge` (Delete now): the owner's, on a LiveWorker in Trash.

## Forking a file

`POST /actor/<id>/_fork` copies a file into a new one, on the same host. It is a copy, never a move: the file forked from doesn't change, and keeps working for everyone in it.

- `{}`: a duplicate, a file of the same app.
- `{ app, hash }`: a copy that belongs to another app, a [fork](02-signing.md#forks) of this one. `hash` is the build of it the copy starts on, which the host must hold already (409 `bundle-unknown` otherwise). The app's signed `appos.heritage` must name this file's app, and its backend must have the file's class (409 `not-a-fork`, `no-class`).
- The host answers 201 `{ id, name, app, role: "owner", title }` once the copy is whole. A big file takes several calls: the host answers 202 `{ fork }`, and the same call with `{ app?, fork }` goes on with it. Until it is whole the copy is no file: nothing lists or opens it, and one left unfinished for a day is deleted.
- **Only the owner, and only from the host's own page.** A file's data can hold more than its app shows an editor or a viewer, so anyone else gets 403 `forbidden`. An app frame, a CLI or an agent gets 403 `shell-only`. For a copy into another app, the host's page asks the owner first and names that app: a page that isn't the host's must not hand a file to code it picked. `appos.heritage` is anyone's to write, so it allows nothing here. The owner's yes does.
- **What is copied:** the file's database (its SQLite tables, indexes, triggers and views, and its key-value storage) and its blobs, with the room for blobs its owner gave it.
- **What is never copied:** the vault (the host's record of the file's sign-ins; what the app sealed with `env.appos.sealKey()` arrives as bytes that only the original app's key opens), who the file is shared with, its links and invites, its place on the open web, its webhook address, its schedules, its connections and the agents allowed on it. The copy has one member, its owner.
- The copy is named as the host names a second file of that name ("Plan (2)"), in the original's folder. The app's code doesn't run during the copy, and the original doesn't answer while its database is read.

## Claims

```js
import { DurableObject } from "cloudflare:workers";

export class Board extends DurableObject {
  add(stroke) {
    const { user, roles } = this.env.appos.identity;
    if (roles.includes("viewer")) throw new Error("Viewers can't draw.");
    const strokes = [...(this.ctx.storage.kv.get("strokes") ?? []), { ...stroke, by: user }];
    this.ctx.storage.kv.put("strokes", strokes);
  }
}
```

- Every call carries `{ app, user, roles }`. The platform verifies the user and assigns the role. The app never sees a token.
- Roles: `owner` (whoever created it), `editor`, `viewer`.
- The platform lets in anyone with a role. What each role may do is the app's call.
- A `fetch()` handler gets the same claims, and `x-appos-user` and `x-appos-roles` headers. `env.appos.passport.validate(request)` answers them as a Passport principal (`sub`, `scopes` = roles, `claims: { app, roles, via?, agent? }`), or `null` for a request nobody the platform vouches for sent. Statewire commands read the user's id as `this.caller.auth` and their roles as `this.caller.claims.roles`.
- Outside a request there is no caller. In `onSchedule`, and in a hibernated WebSocket's message handler, the code acts as the owner. Keep who a socket belongs to in its attachment; Statewire's `this.caller.auth` already does.

## Profiles

```js
const people = await this.env.appos.profiles(); // in the LiveWorker
const same = await board.profiles();            // in the app
// [{ id, role: "owner", name: "Ada", image: "https://…" }, { id, role: "editor" }]
```

- The owner and every member, with a display name and an avatar from their assistant-ui account.
- No email reaches a LiveWorker or an app.
- Someone who never signed in to appOS has only `id` and `role`.
- In the cloud only, for now.

## Schedules

- `env.appos.schedule(delayMs | Date, data)` runs `onSchedule(data, { id, attempt })` later.
- Delivered at least once: a handler that throws runs again (5 s, doubling up to 5 min, for about a day).
- Handlers must be idempotent. `id` is the same on every try.
- At most 100 pending. The one being delivered doesn't count, so a handler can always schedule its next run.
- `schedule(when, data, { key: "tick" })` replaces the pending schedule with that key. Use it for a timer you
  keep one of, instead of tracking ids. Without a key, nothing is replaced.

## Notifications

- `await env.appos.notify({ title, body?, user?, key? })` puts a notice in the Inbox of the file's owner (by default) or of `user`, a member. Anyone else is refused. Tapped, in the account menu or on a device, it opens the file. The app never gives a URL.
- `key` (1 to 64 printable ASCII characters): a newer notice with the same key from this file replaces the older one, in the Inbox and on the person's devices. Keys are per app and file, so an app never replaces another app's notice.
- `await env.appos.removeNotification({ key, user? })` takes that notice out of the Inbox. Each device closes it the next time appOS opens or comes back into view there; removing never sends a push.
- At most 30 notices per file per hour, pushed or not.
- Pushes: an app that lists `"notifications"` in its manifest's `appos.apis` gets its notices pushed to the person's devices, even with appOS closed. A manifest without `appos.apis` doesn't get pushes; it has to list it. appOS asks the person as the app opens, or from its newest notice in the account menu. It only asks someone signed in, and the app's page can't raise the question or read the answer. Each person allows each app once, on any device; the later decision wins. They turn notifications on for each device in Settings, Notifications.
- A push shows the app's name, as it was when the person allowed it, as its title, with the notice's title and body under it.
- Settings, Notifications also lists every device the person turned notifications on for, by its browser and system ("Chrome on Mac"; "Unknown device" for one turned on before devices were named) and the day it was added, and marks this one. Removing a device there, from any other, stops its pushes: a lost or stolen one too. Turning on an 11th device ends the oldest's.
- In the cloud only, for now.

## Webhooks

- `await env.appos.webhookUrl()` gives a public URL for this LiveWorker. A `POST` to it runs `onWebhook(request)`.
- Only once the file's owner opened it to the web: the app's page asks with `appos.requestOpenWeb()`, and its manifest declares `"openWeb": true` ([Cloud backends](04-cloud.md#open-a-file-to-the-web)). Before that, `webhookUrl()` throws `not-allowed: the file's owner hasn't allowed connections from the open web to it…`.
- Closing the file to the web, or moving it to Trash, ends the URL for good. Opened again, the file gets a new one.
- No user stands behind a delivery. The handler checks the sender itself, for example GitHub's signature.
- On a personal host, the URL is a relay in the appOS cloud that the host pulls from. A relay the host hasn't pulled for 30 days is gone, and its URL answers 404; an account has at most 100 relays at once.
- The only other public URLs to a LiveWorker are its own address and the URLs it signs, under the same grant.

## MCP

```json
{ "appos": { "actors": { "Notes": { "main": "backend.js" } }, "mcp": true } }
```

```js
import { statewireFile } from "@assistant-ui/appos/statewire";

export class Notes extends DurableObject {
  onMcp(request) {
    this.host ??= statewireFile(() => NotesHost(this), this.env, this.ctx.storage.sql); // or any MCP server library's fetch handler
    return this.host(request);
  }
}
```

- `"mcp": true` makes each of the app's files an MCP server at its address plus `/mcp`: `https://…/<handle>/<file>/mcp`. The manifest is the registration.
- Standard MCP (streamable HTTP), from any MCP server library. `statewireFile` serves a Statewire host's MCP endpoint (`statewire/mcp`), and the same host's state to the page at `/sw`.
- appOS does the rest: the agent signs in to that one file (the 401 and the metadata MCP clients read), the token is checked for that file, bodies are capped at 1 MB, and `onMcp` runs with the person in `env.appos.caller()`. The app never sees a token.
- `/mcp` reaches `onMcp`, never `fetch()`, and only with someone signed in. A build without `mcp` has no `/mcp`. The platform keeps that segment in every spelling (`/MCP`, `/mcp/x`): `fetch()` never sees it, and an agent's token for `…/mcp` reaches `/mcp` alone.
- `GET <file>/agent`, with a token for the file, answers `{ "surface": "mcp", "mcp": "<file address>/mcp" }`, without `mcp` when the file has no address.

## From a CLI

- A CLI signs its user in with the device grant on the appOS origin, trades the access token for an app token (`POST /api/cloud/cli/token`), and calls a LiveWorker at `…/api/cloud/cli/app/<DID>/actor/<id>/…`.
- It is that user: same roles. It can't create or start a LiveWorker, and a browser can't use its token ([Cloud backends](04-cloud.md)).

An app can give people its own command-line tool, with nothing to install but Node:

```js
const line = await appos.cliLine("tracelake", ["login", address]);
// mkdir -p ~/.local/bin && curl -fsSL https://…/apps/tracelake/tracelake.mjs -o ~/.local/bin/tracelake && … login '…'
```

- `appos.cliLine(command, args?)` answers the one line a person pastes into a terminal: it downloads `<command>.mjs` from beside the app's DID document (`did:web:example.com:apps:notes` → `https://example.com/apps/notes/<command>.mjs`) to `~/.local/bin/<command>`, makes it runnable, and runs it with `args`, each quoted for the shell. Running the line again updates the tool.
- The app publishes that file itself, one module that runs on Node. appOS's own apps list theirs in the manifest's `appos.cli` (`["tracelake"]`), and `pnpm app publish <app>` puts it there.
- Undefined when the app's DID isn't `did:web`, or `command` isn't a lowercase name (a letter, then letters, digits and `-`, up to 32).

## Share

```js
await appos.share(id); // appOS's Share sheet for the file
await appos.liveWorkers.revoke(id, appOSId);

const board = await appos.liveWorkers.launched(); // opened from a link: joined, with its role
const stop = appos.onAccess(({ actor, role }) => (role === null ? closeFile(actor) : setReadOnly(actor, role === "viewer")));
```

- `appos.share(id)` opens appOS's Share sheet for the file (`appos.openShare(id)` is the same call). The sheet makes the links: each gives a role, `editor` or `viewer`.
- Only the owner gives roles (in the Share sheet) and revokes them.
- Anyone else can leave a file: **Leave** in its Share sheet, after a confirm. Their role goes, and the file goes from that device's lists. They come back only as anyone else would: the owner adds them again, or they open a link.
- A share link doesn't undo the owner. Someone the owner removed can't join again by a link until the owner gives them a role again in the Share sheet. Someone the owner lowered to viewer joins again by any link as a viewer, until the owner makes them an editor.
- `appos.openShare(id)` opens appOS's Share sheet for the LiveWorker, the one Home and the Files app open: who is on it and their roles; for the owner, inviting people, changing roles and the file's links; for anyone else, Leave. It resolves once the sheet shows. Only files in the appOS cloud; any other id is CloudError `bad-request`.
- `appos.onAccess(fn)` calls `fn({ actor, role })` when the person's role in a LiveWorker changed: `owner`, `editor` or `viewer` when they were granted one or the owner changed theirs, `null` once they lost access (their role was taken away, or they left on another device). It returns the unsubscribe.
- appOS learns it from the cloud's answers to this frame's requests, each of which says the caller's role now. A role change ends the person's open streams and WebSockets to the file. A page holding an event stream (Statewire's) hears the new role when it redials. A page holding only a WebSocket, or nothing open, hears it on its next fetch or RPC call. The first role a frame sees is no change, so `fn` doesn't run for it. A personal host that doesn't say the role (`workers/dashboard/src/lib/live-workers/host-client.ts`) gives only `null`.
- No ownership transfer, no link rotation yet.

## Limits

The cloud's limits apply ([Cloud backends](04-cloud.md#limits)). 100 people hold roles in one LiveWorker.
