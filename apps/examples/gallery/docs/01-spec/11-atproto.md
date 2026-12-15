# Atmosphere accounts

An app can publish to a person's Atmosphere account: their AT Protocol account, the one Bluesky and other apps use. The person connects it once, in appOS Settings. An app declares which kinds of records it publishes and asks once. appOS holds the sign-in and makes each call for the app, so no app ever sees it.

It is the `"atproto"` provider of [Connections](10-connections.md).

## What an app can do, and nothing more

- Add, change and delete records in the person's own repo, in the collections it declares: `com.atproto.repo.createRecord`, `putRecord` and `deleteRecord`.
- Nothing else on the person's server. No reads, no DMs, no feeds, no calls passed on to other services, no blobs, no account or identity changes. Those calls fail with `scope`.

The sign-in itself asks the person's server for no more than writing records, so appOS holds nothing that could read a DM either.

Records in a repo are public. Anyone can see what an app publishes.

## Declare it

```json
{
  "name": "Notes",
  "appos": {
    "did": "did:key:z6Mk…",
    "connections": { "atproto": { "scopes": ["repo:com.example.note"] } }
  }
}
```

- `scopes`: `repo:<collection>` for each collection the app publishes, in atproto's own spelling. A collection is named in full; a wildcard or any other kind of scope is ignored.
- An app that doesn't declare it gets nothing: its calls fail with `not-declared`, and its permission request answers `denied`.

## Permission

```js
await appos.permissions.request("atproto"); // "granted" | "denied"
```

The prompt says "Notes wants to publish to your Atmosphere account", names each collection, and says that anyone can see what it publishes and that it can't read anything in the account. The answer is kept per app DID, in the person's appOS account, with the collections they saw. When a newer build declares another collection, appOS asks again on the next call from the app's page, naming them all. A LiveWorker's calls keep to what the person last allowed.

## Publish

```js
const [account] = (await appos.connections.list()).filter((c) => c.id === "atproto");
// { id: "atproto", provider: "atproto", label: "alice.bsky.social", scopes: ["repo:com.example.note"], url: "https://pds.example.com" }

const res = await appos.connections.fetch("atproto", `${account.url}/xrpc/com.atproto.repo.createRecord`, {
  method: "POST",
  body: { collection: "com.example.note", record: { $type: "com.example.note", text: "Hello", createdAt: new Date().toISOString() } },
});
const { uri } = await res.json();
```

- `url` is the server the person's account is on (their PDS). Calls go there and nowhere else (`host`).
- Leave `repo` out: appOS sets it to the person's own.
- `label` is the person's handle, or their DID when the handle doesn't check out.
- The server's own refusals (400, 403) come back as its answer. Bodies are JSON, up to 1 MB.

From a LiveWorker it is the same call, `this.env.appos.connections.fetch("atproto", url, init)`, as the person the current request comes from, under their decision for this app ([Connections](10-connections.md#from-a-liveworker)).

## Errors

As for every provider ([Connections](10-connections.md#errors)): `not-connected` (appOS itself offers to connect the account), `ask`, `denied`, `scope` (a call or a collection outside what the app declares and the person allowed), `host`, `reconnect`, `not-declared`, `no-caller`, `bad-request`.

## Connecting

Settings → Connections → Atmosphere:

- The person types their handle. appOS finds their server from it and sends them there to sign in; the server sends them back to Settings. Their password never passes through appOS.
- It shows who it is connected as. **Disconnect** ends the sign-in at the server and forgets it.
- The server ends the sign-in after two weeks, and the person connects again. appOS signs in without a key of its own, and servers keep such sign-ins short.

## Not yet

- Reading, blobs, and private data (atproto spaces).
- Sign-ins longer than two weeks.
- Hosts other than the appOS cloud, as for all connections.
