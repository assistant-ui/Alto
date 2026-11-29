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
    "network": "none"
  }
}
```

- `main` is one bundled ES module in the bundle. It may import only `cloudflare:workers` and `node:*`.
- Each name in `actors` is a Durable Object class `main` exports.
- `network` is `"none"` (the default) or a list of hosts the LiveWorkers may reach over https.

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
- `env.appos.passport` is the same user as a Passport-style auth provider: `await env.appos.passport.validate(request)` answers `{ provider: "appos", sub, scopes, claims: { app, roles, via?, agent? } }` (`scopes` are the roles), or `null` when nobody the platform vouches for sent it. `env.appos.origins` lists the shell origins whose pages reach the LiveWorker.
- Agents reach the same LiveWorker at its file's address, `https://…/<handle>/<file>/…`. They sign in through appOS's own OAuth server, and the person allows each agent for each file. The LiveWorker then sees that person, with `caller().via` set to `"mcp"`, `"cli"` or `"git"`, and never a token.
- To make each file an MCP server, declare `"mcp": true` and write `onMcp(request)` ([LiveWorkers](08-live-workers.md#mcp)).
- A person's workspace, `https://…/<handle>/mcp`, is one MCP server for every file they attach to an agent. Its calls reach each file's `onMcp` as at the file's own address: the same person, the same role ([Your workspace](05-agents.md#your-workspace-over-mcp)).
- `env.appos.schedule(ms, data)` runs `onSchedule(data)` later. `env.appos.notify({ title })` shows a notification in the account menu.
- Methods are callable from the app. Names starting with `_`, and `fetch`, `alarm`, the `webSocket*` handlers, `onSchedule`, `onUpgrade`, `onWebhook`, `onAccess` and `onMcp`, are not.

## Use it from the app

```js
import { appos } from "appos-client";

const { id } = await appos.liveWorkers.create("Notes"); // on the default host, the cloud unless the user picked another
const notes = await appos.liveWorkers.open(id);
await notes.call("add", "milk");
const link = await appos.share(id); // others join with it
```

## The backend has no URL

`fetch()` never reaches a LiveWorker, whatever URL it gets. A link, a message or another site can't be turned into a call to your app's private backend. LiveWorkers are reached through a handle:

```js
import { backend } from "appos-client";

const res = await backend.fetch(`/actor/${id}/list`); // the class's fetch()
const ws = await backend.connect(`/actor/${id}/live`);
```

`appos.actors` and `cloudTransport()` use the handle for you.

The handle is a channel to appOS, not a network request. appOS adds the app's token and its build, and sends the request on. The app never sees the token.

LiveWorkers follow the same rule. They reach appOS through `env.appos`, never through a host name. `network` can't list appOS's own hosts.

The exception is a public URL to a file: git at its address, its webhook URL ([LiveWorkers](08-live-workers.md#webhooks)), or a URL it signs. Each works only once the file's owner opened it to the web (below).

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
- The owner sees it in App info and the Files app, and closes it there. Closing ends the webhook URL for good and every URL the file signed. `_info` (`liveWorker.info()`) answers `openWeb: { url, since }` while it is open.
- Closed, or deleted, or a build without `appos.openWeb`: the same 401 as an address that names nothing. Files on other hosts have no address and can't be opened to the web yet.

## Share

- The owner grants roles by appOS ID (in the account menu), or shares a link ([LiveWorkers](08-live-workers.md#share)).
- A share link opens the LiveWorker as a file, in a tab, for anyone: no install step. It is on Home from then on. Its invite key stays in the `#` part of the link. The app reads it from `appos.liveFile().actor` ([App files](01-app-files.md)).
- New (in an app's file list, or `appos.newLiveFile()`) makes a LiveWorker on the default host. Signed out, with no other host, it makes a file on this device.
- Only the owner deletes a LiveWorker. It goes to Trash for 30 days, off every member's list, then for good. Members remove it from their Home instead ([App files](01-app-files.md)).

## Sync with Statewire

For shared state, use Statewire through `appos-statewire`. Each file is one Statewire host: the page gets live state and typed commands, and agents get the same host's MCP server ([MCP](#mcp)). The data lives in the LiveWorker's own SQLite, and the host's state is what the page shows. The baseline app (`apps/baseline`) is built this way, and every new app starts as a copy of it (`pnpm app:new <name>`). Who may attach is already wired: the user `env.appos.passport` names, from a page on one of `env.appos.origins` or from no page at all (a CLI or an agent).

```js
// backend.js
import { fileEvents, statewireFile } from "appos-statewire/server";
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
import { cloudTransport } from "appos-statewire/client";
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
