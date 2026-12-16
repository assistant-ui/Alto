# Cloud backends

An app can carry LiveWorkers in its signed bundle ([LiveWorkers](08-live-workers.md)). appOS runs each one in the cloud with its own SQLite, sandboxed: it reaches only the hosts the app declares, and other apps and users can't read its data. Cloud LiveWorkers need a sign-in with assistant-ui. Without one, apps run as before, on the device only.

## Declare it

```json
{
  "name": "Draw",
  "version": "0.0.1",
  "appos": {
    "did": "did:web:simonfarshid.com:apps:draw",
    "build": 5,
    "actors": { "Board": { "main": "backend.js" } },
    "network": ["api.example.com"]
  }
}
```

- `main` is one bundled ES module in the bundle. It may import only `cloudflare:workers` and `node:*`.
- Each name in `actors` is a Durable Object class `main` exports.
- `network` is a list of hosts the LiveWorkers may reach over https, or `"public"` for any public host (App info tells the person). Without it they reach no host; an older manifest's `"none"` means the same. Private networks and addresses stay out of reach either way.
- `network` covers the LiveWorkers and the app's server (`appos.server`), not its page. The page runs in the person's browser and reaches any host, as a website does: a file kept on this device is private from other apps, not from the app that opens it.

## Write it

```js
import { DurableObject } from "cloudflare:workers";

export class Notes extends DurableObject {
  async add(text) {
    const { user } = this.env.appos.identity;
    const notes = [...(this.ctx.storage.kv.get("notes") ?? []), { text, user }];
    this.ctx.storage.kv.put("notes", notes);
    return notes.length;
  }
  list() {
    return this.ctx.storage.kv.get("notes") ?? [];
  }
}
```

- `env.appos.identity` is `{ app, user, roles }`: the app's DID, the user the cloud verified, and their roles in this LiveWorker (`owner`, `editor` or `viewer`). Apps never handle keys or sign-in tokens.
- `env.appos.passport` is the same user as a Passport-style auth provider: `await env.appos.passport.validate(request)` answers `{ provider: "appos", sub, scopes, claims: { app, roles, via?, agent? } }` (`scopes` are the roles), or `null` when nobody the platform vouches for sent it. `env.appos.origins` lists the origins whose pages reach the LiveWorker: the shell's, and, while the app's own call from its page is handled, that page's origin, which the platform checked against the app's token.
- Agents reach the same LiveWorker at its file's address, `https://…/<handle>/<file>/…`. They sign in through appOS's own OAuth server, and the person allows each agent for each file. The LiveWorker then sees that person, with `caller().via` set to `"mcp"`, `"cli"` or `"git"`, and never a token.
- An app's server (`appos.server`: a Next.js app's route handlers, or a Vite app's `server.main`) runs in the cloud, one stateless Worker per build. Inside appOS it runs only there: signed out, its routes answer 401 `{ "error": "sign-in-required" }` and appOS shows "Sign in to use this app"; with the cloud unreachable, 503 `{ "error": "cloud-unavailable" }`. Only with no appOS shell (the page in a tab of its own, or embedded in a site with appos-host) does the page run `/_appos/server.js` itself.
- To make each file an MCP server, declare `"mcp": true` and write `onMcp(request)` ([LiveWorkers](08-live-workers.md#mcp)).
- A person's workspace, `https://…/<handle>/mcp`, is one MCP server for every file they attach to an agent. Its calls reach each file's `onMcp` as at the file's own address: the same person, the same role ([Your workspace](05-agents.md#your-workspace-over-mcp)).
- `env.appos.schedule(ms, data)` runs `onSchedule(data)` later. `env.appos.notify({ title })` shows a notification in the account menu, and pushes it to the person's devices once they allow the app ([Notifications](08-live-workers.md#notifications)).
- `await env.appos.sealKey()` (experimental) is the app's own sealing key on this host: 32 bytes, base64url, for sealing what the LiveWorker keeps that must not be readable at rest, like a person's own OAuth client secret (bring your own client). Every host gives one, derived from its own master secret and the app's DID (in the cloud, the file's owner too): the same on every start, never another app's, never in the bundle. An app may still use a key of its publisher's from its server secrets (`appos secrets`) instead; a value opens only with the key that sealed it, so an app that has both tries each. `undefined` on a host that gives none.
- Methods are callable from the app. Names starting with `_`, and `fetch`, `alarm`, the `webSocket*` handlers, `onSchedule`, `onUpgrade`, `onWebhook`, `onAccess` and `onMcp`, are not.

## Use it from the app

```js
import { appos } from "@assistant-ui/appos";

const { id } = await appos.liveWorkers.create("Notes"); // on the default host, the cloud unless the user picked another
const notes = await appos.liveWorkers.open(id);
await notes.call("add", "milk");
await appos.share(id); // appOS's Share sheet: invite people, make and copy links
```

- When a call needs the person to do something, the SDK shows its own sheet in the app's frame: sign in to the appOS cloud, "Update to join" a LiveWorker that runs a newer build, or a newer build waiting for the owner's Approve or Deny. When the host refuses the owner's decision, a sheet says why in the host's words, with Try again when the app's identity couldn't be checked just then. The sheets name the app as appOS does: its manifest's `short_name` or `name`, else its page's `<title>`, or "this app". (`appos.setName(name)` is deprecated.)

## The backend has no URL

`fetch()` never reaches a LiveWorker, whatever URL it gets. A link, a message or another site can't be turned into a call to your app's private backend. LiveWorkers are reached through a handle:

```js
import { backend } from "@assistant-ui/appos";

const res = await backend.fetch(`/actor/${id}/list`); // the class's fetch()
const ws = await backend.connect(`/actor/${id}/live`);
```

- `backend` is also `appos.backend`. `appos.liveWorkers` and `cloudTransport()` use it for you.
- `backend.fetch(path, init?)` takes a path, or a `Request` made from one on the page's own origin, and answers the backend's `Response` as it streams. Another site's URL throws a `TypeError`. `/actors` lists the person's LiveWorkers (`POST /actors/<Class>` makes one), and `/actor/<id>/<path>` reaches one. Request bodies are 1 MB at most (CloudError `too-big`). `init.signal` cancels it.
- `backend.connect(path, protocols?)` answers a `WebSocket` to the backend. Binary messages arrive as `ArrayBuffer`s, and `protocol` is the one your backend chose, or `""`. Live connections reach files in the appOS cloud; another host answers whether it takes them.
- `backend.token()` answers `{ token, expires_in }`: the app's own token from its file's host, for a backend outside appOS that checks it (DBAT).

Your app's data goes straight from its page to the host of what the call reaches, never through appOS's shell: a file's routes to the host that file is on, the app's server to the appOS cloud. The host comes from the file's own id, never from what the page around the app says, and a token goes only to the host that made it (CloudError `wrong-host` otherwise). The page asks the host's broker (a frame appOS shows beside the app) for a short token of the app's own, bound to its DID and its origin, and sends it with each call. The host checks it. The shell only makes sure the host has the build the page runs.

appOS's controls go through the shell, which answers or refuses them itself: `/actors` and `/trash`, and a file's `_info`, `_members`, `_profiles`, `_upgrade`, `_invite` and `_join`. So do the calls only appOS makes, like deleting, sharing and room. With nobody signed in, or a host that hands out no tokens, `backend.fetch` rejects with CloudError `no-broker`, and appOS shows its Sign in. It never falls back to the shell. A host that wants the person first (`login_required`, `consent_required`) gets appOS's "Connect <host>" sheet, and the call goes again after it.

LiveWorkers follow the same rule. They reach appOS through `env.appos`, never through a host name. `network` can't list appOS's own hosts.

The exception is a public URL to a file: git at its address, its webhook URL ([LiveWorkers](08-live-workers.md#webhooks)), or a URL it signs. Each works only once the file's owner opened it to the web (below).

## Sign in to a provider (experimental)

A file signs its owner in to an OAuth provider (Google, GitHub) through the host it is on. The app describes the provider once, and the page and the backend pass the same object:

```js
export const google = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  clientId: "GOOGLE_CLIENT_ID", // the name of a config value ending in _CLIENT_ID, never the id
  clientSecret: "GOOGLE_CLIENT_SECRET", // one ending in _CLIENT_SECRET
};

const state = await liveWorker.oauth(google); // the page
const token = await this.env.appos.oauth(google).token(); // the backend; undefined when signed out
```

- `liveWorker.oauth(client)` answers where the sign-in stands, with only what can be done next: `needs-client` (`redirectUri`, `setClient({ id, secret? })`), `signed-out` (`signIn()` from a tap, `error?`, `forgetClient?()`) or `signed-in` (`signOut()`).
- **Host-only.** Every host implements `/dbcr/<app DID>/start` and `/dbcr/<app DID>/callback` itself; no third-party relay takes part. The shell enforces it where the app can't get around it: it takes the tab only to `/dbcr/<the app's DID>/start` on the origin of the host the open file is on (the shell's own for a cloud file, one on this device, or none), so the provider's code comes back to that host's `/dbcr/<DID>/callback`. It refuses any other address, a relay's included.
- **OAuth bindings are per external service and appOS host.** Each host has its own OAuth client per provider, and an app's sign-in binds to the pair of provider and host, never shared across hosts: the same app's file on another host signs in again, with that host's client.
- **The provider sends its code to the host**, at `https://<host>/dbcr/<app DID>/callback`. Registering that URL on an OAuth client allows exactly that app on that host: the provider's redirect list is the trust list, and the host keeps none of its own.
- **The host only routes the code.** The file's runtime makes the PKCE verifier, redeems the code at the token URL, and keeps the tokens sealed in the file ([`sealKey`](#write-it)). It refreshes them, and revokes them on sign-out when the client names `revoke`. The page and the shell never see a code, a verifier or a token; the backend asks `token()` for an access token.
- **The client's id and secret** are the publisher's secrets under the names the object gives (`appos secrets`), else a client the file's owner gives this host (`setClient`, bring your own client). No client id is in an app's code.
- **A client the owner gives is bound** to the token URL and the authorize origin it was given for. A definition with another of either gets `needs-client`, never that secret. The token and revoke URLs must be https on a host in the build's `appos.network`.
- **Only the file's owner signs it in**, in the app: not an editor, a CLI or an agent. Anyone who may call the file reads the state. The calls go from the app's own origin with its own token, never through the shell (`direct-only`).
- **A sign-in is one flow**: 10 minutes, used once, finished in the browser that started it by the person who started it. The shell takes the tab to the host's `/dbcr/<DID>/start`, which goes on to the provider, so the shell never sees the provider's page address.
- **Sign-ins kept another way end.** Mail and Calendar kept Google sign-ins themselves before this (through a DBCR relay, now removed). On first use after the move each file revokes that refresh token at Google, then deletes it with the client kept beside it. A revoke Google can't take now is tried again next time; the token is deleted only once it is revoked or Google says it is already gone.

## Open a file to the web

Some apps serve programs that can't sign in to appOS, such as `git`, or services that call a URL, such as GitHub's webhooks. Such an app asks for one of its files to be open to the web. Until its owner says yes, the file has no public URL at all: no git at its address, no webhook URL, no signed URL.

```json
{ "appos": { "actors": { "Repo": { "main": "backend.js" } }, "openWeb": { "maxBody": 12582912 } } }
```

```js
const { open, url } = await appos.requestOpenWeb(); // for the file this frame runs
```

- `appos.openWeb` says the app may ask. Declaring it opens nothing. `maxBody` is the largest request body at the address, in bytes: 1 MB unless set, 100 MB at most. An app that only needs a webhook URL declares `"openWeb": true`.
- `appos.requestOpenWeb()` makes appOS ask the file's owner: "Allow connections from the open web to <file>?" The app never sets it. Only the owner opens a file, one file at a time. Already open, it answers at once.
- Open, `url` is the file's address plus `.git` (`https://appos.assistant-ui.workers.dev/simon/new-repository.git`). Git's smart HTTP there (`<url>/info/refs`, `<url>/git-upload-pack`, `<url>/git-receive-pack`) reaches the LiveWorker's `fetch()` at that route, without an appOS sign-in. Rename or move the file and `url` changes with its address.
- **Nothing to see for anyone else.** An address that names nothing and every refusal at one that does get the same 401 with a Basic challenge: a file not opened, no token, a wrong one, any 4xx your `fetch()` answers. Refuse a member in your protocol's own words with a 200 (git's `ERR` line) so they see why.
- **No one the platform vouches for.** `env.appos.caller()` is `{ roles: [], web: true }` and `identity.user` is undefined. `Authorization` arrives untouched. The app decides who gets in, for example with access tokens it gives its members and checks against `env.appos.members()`.
- Never from a page: a request with an `Origin`, fetch metadata or a cookie is refused, and so is an appOS token (a CLI calls its file's CLI URL instead). Only git's three routes are on the open web. At most 600 requests a minute per file.
- The owner sees it in App info and the Files app, and closes it there. The Files app closes it even when the file's app isn't on this device. Closing ends the webhook URL and every URL the file signed for good, and any event stream open at one of them: opened again, the file gets a new webhook URL, and URLs signed before stay dead. Trash closes it too, so a restored file stays closed until its owner opens it again. `_info` (`liveWorker.info()`) answers `openWeb: { url, since }` while it is open.
- Closed, or deleted, or a build without `appos.openWeb`: the same 401 as an address that names nothing. Files on other hosts have no address and can't be opened to the web yet.

## More room for files

A file's LiveWorker keeps up to 1 GB of blobs (`env.appos.blobs`), and 10,000 of them. An app that needs more for a file asks its owner, as it asks to open a file to the web.

```json
{ "appos": { "actors": { "Lake": { "main": "backend.js" } }, "storage": true } }
```

```js
const { allowed, bytes } = await appos.requestStorage(8 * 1024 ** 3); // room for 8 GB in all, for the file this frame runs
```

- `appos.storage` says the app may ask. Declaring it gives nothing.
- `appos.requestStorage(bytes)` asks for room for `bytes` in all. With that much already, it answers `{ allowed: true, bytes }` at once, the room the file has. Otherwise appOS asks the file's owner: "Let <app> keep up to 8 GB of files in <file>?" Allow answers the new room; Don't allow answers `{ allowed: false, bytes }` with the room it still has. Ask for what the file will need for a while, not one put at a time.
- Each host gives up to its own most: the appOS cloud 20 GB, a personal host what its disk allows (nomOS 100 GB). More than that, or any more on a host that gives none, is refused with CloudError `host-limit` before anyone is asked; its `details.most` says the host's most when it gives any. Someone other than the owner gets `forbidden` when it would need the prompt.
- The blob count grows with the room: 10,000 a GB. One blob is still at most 1 GB, and the LiveWorker's SQLite keeps its own limit.
- A connection's `info()` has the room now as `storage`: `{ bytes, blobs, most }` (the bytes, how many blobs, and the host's most), or null on a host that keeps no blobs. Read it again after a grant rather than working it out.
- The owner sees it in App info and takes it back there. Nothing is deleted: everything stays readable, and `blobs.put` fails with `full` until the app deletes enough. A put past the room always fails that way, so handle `full` by asking for more or telling the person.

## Share

- The owner grants roles by appOS ID (in the account menu), or shares a link ([LiveWorkers](08-live-workers.md#share)).
- A share link opens the LiveWorker as a file, in a tab, for anyone: no install step. It is in the Files app from then on. Its invite key stays in the `#` part of the link. The app reads it from `appos.liveFile().actor` ([App files](01-app-files.md)).
- New (in an app's file list, or `appos.newLiveFile()`) makes a LiveWorker on the default host. Signed out, with no other host, it makes a file on this device.
- Only the owner deletes a LiveWorker. It goes to Trash for 30 days, off every member's list, then for good. Members remove it from their Files instead ([App files](01-app-files.md)).

## Sync with Statewire

For shared state, use Statewire through `@assistant-ui/appos/statewire` (install `statewire` beside it). Each file is one Statewire host: the page gets live state and typed commands, and agents get the same host's MCP server ([MCP](08-live-workers.md#mcp)). The data lives in the LiveWorker's own SQLite, and the host's state is what the page shows. The baseline app (`apps/baseline`) is built this way, and every new app starts as a copy of it (`pnpm app:new <name>`). Who may attach is already wired: the user `env.appos.passport` names, from a page on one of `env.appos.origins` or from no page at all (a CLI or an agent).

```js
// backend.js
import { fileEvents, statewireFile } from "@assistant-ui/appos/statewire";
const NotesHost = resource((file) => {
  const [state] = useStatewireState(() => ({ notes: file.notes.all() }));
  const added = useMcpEvent({ description: "A new note.", payload: NOTE });
  useEffect(() => file.events.attach({ added: added.emit }), [file, added.emit]);
  const commands = useStatewireCommands({
    add(text) {
      const note = file.notes.add(text);
      state.notes.push(note);
      file.events.emit("added", note, this.caller); // kept for agents, even before the host is built
    },
  });
  const mcp = useMcpServer({ state, commands }, { name: "notes", tools: { /* … */ }, events: { added }, eventStore: file.events.store });
  return { state, commands, mcp };
});
export class Notes extends DurableObject {
  #file = { notes: new Store(this.ctx.storage.sql), events: fileEvents(this.ctx.storage.sql) };
  #serve(request) { return (this.host ??= statewireFile(() => NotesHost(this.#file), this.env))(request); }
  onMcp(request) { return this.#serve(request); }   // agents: <file>/mcp
  fetch(request) { return this.#serve(request); }   // the page: /sw (any other path is 404)
}

// the app
import { cloudTransport } from "@assistant-ui/appos/statewire";
const { state, commands } = useStatewire({ transport: cloudTransport(notes) });
```

## Versions

- Each LiveWorker runs one build. The build that creates it starts it. Older or equal builds of the app connect to it as they are.
- When a newer build connects, the LiveWorker upgrades by itself if the publisher's stable feed lists that build ([Updates](03-updates.md), or an `AppOSUpdates` service in the DID document), or if it is the owner's. Otherwise the owner approves it.
- With no client connected, the LiveWorker still follows its feeds: a new build they list reaches it within about a minute.
- An upgrade must be signed by a key the LiveWorker already trusts, and must be a higher build. Then `onUpgrade(from, to)` runs once.
- In the app, `appos.onUpgrade(from, to)` runs once on the first launch after an update. Use it to migrate local data (versioned IndexedDB, or a schema key in localStorage).

## Limits

1 MB requests, 5 s of CPU per call, 256 MB per LiveWorker, 50 LiveWorkers per user per app, 100 people per LiveWorker. Not yet: Web Push for notifications.
