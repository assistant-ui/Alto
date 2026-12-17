# Connections

A connection is a person's account at another service, held by appOS. An app sends requests through it without credentials, and appOS adds the token or key on the way out, only to that connection's own server. No app ever sees one.

There are two kinds:

- **A provider's.** The person connects once in appOS Settings: [GitHub](09-github.md), Google or their [Atmosphere account](11-atproto.md).
- **A custom one.** A server the person chooses, such as an MCP server or an API. They sign in at the server, or type a key, in appOS's own dialog.

## Google for Mail and Calendar

In Settings → Connections, select Gmail, Calendar or both and connect Google. In each app, choose **Use Google from appOS** and allow that app to read its service. Turn off either grant under App permissions. Reset lets the app ask again. Reconnecting clears both grants.

Only the signed Mail and Calendar apps can use this provider. Mail declares `"google": { "scopes": ["gmail.readonly"] }` under `appos.connections`. Calendar declares `calendar.readonly` instead. Their owner-only LiveWorkers read Gmail messages, threads and labels or events on the primary calendar. The frame cannot call Google through this connection. There is no sending, writing, Drive or relay.

File sign-ins still take precedence. Disconnecting the account leaves file sign-ins and their saved data alone. Mail's offline copies are for file sign-ins only. If managed sign-in is unavailable, Advanced shows how to register your own Google Web client.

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

- `google`: Gmail or Google Calendar read access for the corresponding built-in app only.
- `github`: the person's GitHub, with these scopes ([GitHub](09-github.md)).
- `atproto`: the person's Atmosphere account, to publish records of the collections its scopes name ([Atmosphere accounts](11-atproto.md)).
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
- Each `add` counts toward the app's limit on what it asks appOS to show (dialogs, pickers, tabs, Settings): at most 5 every 10 seconds. Past it, `add` throws `rate-limited`, and no dialog opens.
- After the person cancels an app's dialog, that app's `add` throws `rate-limited`, with no dialog, for 10 minutes. Its adds already waiting behind that dialog throw `rate-limited` too, unseen. The pause is kept on that device's open appOS only: reloading appOS ends it.
- `label` is the name it shows under in Settings; by default the server's host.
- `liveWorker`: the file whose LiveWorker is to use the connection; by default the file the page runs. The file's owner and editors then use the connection through the app, so the dialog names the file and says so. Only the file's owner and editors add one for it. Without a file, only the person's own page uses it.
- A connection for a file lasts as long as its adder's write access to that file. appOS checks on every `fetch` and `list` that whoever added it is still the file's owner or an editor. When they become a viewer, are removed or leave, the connection comes off the file and out of their account at once, and its calls fail with `not-found`. The same happens when the file is deleted for good. A file in Trash keeps its connections and uses none.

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

- `fetch(id, url, { method, headers, body })` takes a full https URL under the folder of the connection's address and answers a `Response`.
- A key or sign-in is bound to that folder: the app may call any endpoint under it, and each call carries it. A connection added as `https://api.example.com/team/mcp` reaches `https://api.example.com/team/admin`, never `https://api.example.com/other/` (`host`). A path with an encoded `.`, `/` or `\` is refused too. Connect only a server whose every endpoint there the app may use with that key.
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

- `env.appos.connections` has `list()` and `fetch(id, url, init)`, and nothing that adds a connection: one is only ever added in appOS's own dialog, by the person. A LiveWorker can't ask the person for anything: the app's page does.
- `"github"` is the GitHub of the person the current request or RPC comes from, under their decision for this app.
- A custom connection is one added for this file. appOS itself lets only the file's owner and editors use it: for any other caller (a viewer, someone who joined by a read-only link, an agent of theirs, an agent its person allowed as a viewer even after they became an editor) `fetch` fails with `not-found` and `list` leaves it out, whatever the app's own code checks.
- Only while a request or RPC runs. With no one calling (`onSchedule`, a webhook, the open web, a URL the LiveWorker signed) it fails with `no-caller`. It fails the same way in `webSocketMessage` and `webSocketClose`, even though a person opened the socket: a message isn't a request, so the page makes such a call as an RPC.
- `env.appos.connections` is undefined on a host without the service.

## Errors

Calls that appOS won't make throw with a `code`:

- `not-found`: no such connection for this app here. It was never added for it, it is another app's or another file's, or the person removed it.
- `host`: the URL isn't under the folder of the connection's address.
- `not-declared`, `no-caller`, `bad-request`, `too-large`, `unavailable`.
- `reconnect`: the server no longer accepts the sign-in. The person adds the connection again.
- A provider's own: `not-connected`, `ask`, `denied`, `scope` ([GitHub](09-github.md), [Atmosphere accounts](11-atproto.md)).

The server's own refusals (401, 403, 404) come back as its answer, not as errors.

## What the person sees and decides

- Settings → Connections lists every custom connection: its name, its server, how it signs in, and the app it is for. **Remove** forgets its key or sign-in at once: the next call through it fails with `not-found`.
- A connection added for a file also shows who has used it through that file: each member's name, how many calls they made, and the day of their last one. Only the person who added it sees this, since the key or sign-in is theirs. The app doesn't, and neither do the file's other members, its owner included. A call counts once appOS takes it for the connection's own host, whatever the server answers. A call for another host doesn't count, and neither does one through a connection that isn't there. When someone leaves the file, on their own or removed, their entry goes and their calls join one count, "former members: N calls", with nothing else about who they were. If they come back, they start from none. It names at most 100 people, and whoever called least recently drops off first. It is kept as long as the connection is, and goes when the connection comes off the file, however that happens.
- A file's owner also sees there the connections other people added for that file, without their keys, and **Remove** takes one off the file. It then leaves its adder's account too.
- Removing a sign-in also ends it at the server: appOS posts the refresh token and the access token to the server's revocation endpoint (RFC 7009), however the connection was removed. This is best effort. When the server names no revocation endpoint, doesn't answer within 10 seconds or refuses, appOS has still deleted its own copies and can never use them again, but the tokens stay valid at the server until they run out or the person ends the session there. A typed key is only deleted: appOS can't end a key, so the person revokes it at the server.
- Settings → Connections manages Google, GitHub and Atmosphere. App info and App permissions hold each app’s decision.
- A connection belongs to one app. Another app can't use it, list it or remove it, with or without its id.

## What appOS promises, and what it can't

- A token or key leaves appOS only as the `Authorization` of a request to its own connection's host, over https. No API returns one.
- A custom connection's requests follow the rules for app code's own fetches: public https hosts only, never appOS itself or a private address.
- A server that repeats a request's `Authorization` in its answer shows the app the key. appOS can't see that; the person chose the server.

## Not yet

- Providers other than GitHub and Atmosphere accounts.
- Using a connection with no one calling (a schedule, a webhook).
- Connections on hosts other than the appOS cloud, and in embeds (appos-host).
- Answers that stream, and bodies that aren't text.
