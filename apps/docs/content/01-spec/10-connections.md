# Connections

A connection is a person's account at another service, held by appOS. An app sends requests through it without credentials, and appOS adds the token or key on the way out, only to that connection's own server. No app ever sees one.

There are two kinds:

- **A provider's.** appOS has its own OAuth client there, and the person connects once in appOS Settings. [GitHub](09-github.md) is the first.
- **A custom one.** A server the person chooses, such as an MCP server or an API. They sign in at the server, or type a key, in appOS's own dialog.

## Declare it

```json
{
  "name": "Switchboard",
  "appos": {
    "did": "did:key:z6Mk…",
    "connections": {
      "github": { "scopes": ["read"] },
      "custom": true
    }
  }
}
```

- `github`: the person's GitHub, with these scopes ([GitHub](09-github.md)). `appos.github` is an older spelling of the same thing and still works.
- `custom`: the app may ask the person to add connections to servers they choose.
- An app that declares neither gets nothing: its calls fail with `not-declared`.

## Ask for one

A provider is a permission, asked like AI or the microphone:

```js
await appos.permissions.request("github"); // "granted" | "denied"
```

A custom connection is added by the person, when the app asks:

```js
const { id } = await appos.connections.add({ url: "https://mcp.example.com/mcp", label: "CRM" });
```

- appOS shows its own dialog, "Connect Switchboard to mcp.example.com?". When the server signs people in itself (MCP's OAuth), the person signs in there in a window appOS opens. Otherwise they type a key into the dialog, or connect with none.
- The key or sign-in goes from appOS's dialog to the appOS cloud. The app's page gets the connection's `id`. If the person cancels, `add` throws `denied`.
- `label` is the name it shows under in Settings; by default the server's host.
- `liveWorker`: the file whose LiveWorker is to use the connection; by default the file the page runs. Everyone the app lets use that file then uses the connection, so the dialog names the file. Only the file's owner and editors add one for it. Without a file, only the person's own page uses it.

## Use it

```js
const list = await appos.connections.list();
// [{ id: "github", provider: "github", label: "octocat", scopes: ["read"] },
//  { id: "c_…", provider: "custom", label: "CRM", scopes: [], url: "https://mcp.example.com/mcp" }]

const res = await appos.connections.fetch(id, "https://mcp.example.com/mcp", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
});
```

- `fetch(id, url, { method, headers, body })` takes a full https URL on the connection's own host and answers a `Response`.
- appOS sets `authorization` itself: `Bearer` and the key or token. An app's own `authorization`, `cookie` and `proxy-authorization` are dropped. A custom connection added with no key goes out with none.
- The answer's headers come back, except `set-cookie`. Bodies are text, up to 8 MB out of the server and 1 MB in. An answer is read to its end before it comes back (two minutes at most), so a stream that never ends is not for `fetch`.
- Redirects come back as they are. appOS follows none, so a key never goes where a server points.
- `remove(id)` forgets a connection the person added for this app.

## From a LiveWorker

```js
export class Switchboard extends DurableObject {
  async fetch(request) {
    const res = await this.env.appos.connections.fetch(id, "https://mcp.example.com/mcp", { method: "POST", body });
    // …
  }
}
```

- `env.appos.connections` has `list()` and `fetch(id, url, init)`. A LiveWorker can't ask the person for anything: the app's page does.
- `"github"` is the GitHub of the person the current request or RPC comes from, under their decision for this app.
- A custom connection is one added for this file, whoever the file serves now.
- Only while a request runs. With no one calling (`onSchedule`, a webhook, the open web, a URL the LiveWorker signed) it fails with `no-caller`.
- `env.appos.connections` is undefined on a host without the service.
- `adopt({ url, key, label })` is for an app that kept keys in its own storage before connections: a key the file holds becomes its owner's connection for this file, and answers its `{ id }`. Only while the file's owner is the caller.

## Errors

Calls that appOS won't make throw with a `code`:

- `not-found`: no such connection for this app here. It was never added for it, it is another app's or another file's, or the person removed it.
- `host`: the URL isn't on the connection's own server.
- `not-declared`, `no-caller`, `bad-request`, `too-large`, `unavailable`.
- `reconnect`: the server no longer accepts the sign-in. The person adds the connection again.
- A provider's own: `not-connected`, `ask`, `denied`, `scope` ([GitHub](09-github.md)).

The server's own refusals (401, 403, 404) come back as its answer, not as errors.

## What the person sees and decides

- Settings → Connections lists every custom connection: its name, its server, how it signs in, and the app it is for. **Remove** forgets its key or sign-in at once: the next call through it fails with `not-found`.
- Settings → GitHub connects and disconnects GitHub; App info and Settings hold each app's decision.
- A connection belongs to one app. Another app can't use it, list it or remove it, with or without its id.

## What appOS promises, and what it can't

- A token or key leaves appOS only as the `Authorization` of a request to its own connection's host, over https. No API returns one.
- A custom connection's requests follow the rules for app code's own fetches: public https hosts only, never appOS itself or a private address.
- A server that repeats a request's `Authorization` in its answer shows the app the key. appOS can't see that; the person chose the server.

## Not yet

- Providers other than GitHub.
- Using a connection with no one calling (a schedule, a webhook).
- Connections on hosts other than the appOS cloud, and in embeds (appos-host).
- Answers that stream, and bodies that aren't text.
