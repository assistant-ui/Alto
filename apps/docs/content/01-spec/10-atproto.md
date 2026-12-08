# Atmosphere accounts

appOS gives apps the user's Atmosphere account (their AT Protocol identity and repo, on Bluesky's servers or any other PDS) as a service, the way it gives them GitHub. The user connects the account once, in appOS Settings. An app declares which collections it writes, which blob types it uploads and which services it queries, and asks the user once. appOS holds the session and makes each call for the app, so no app ever sees a token.

What an app writes to the repo is public. Anyone can read it, from any app on the network. The repo is for publishing and for working with other Atmosphere apps, never for the app's private files.

## Declare it

```json
{
  "name": "Markdown",
  "appos": {
    "did": "did:key:z6Mk…",
    "atproto": {
      "collections": ["site.standard.document"],
      "blobs": ["image/*"],
      "rpc": [{ "lxm": ["dev.knotless.getFeed"], "aud": "did:web:knotless.dev#knotless_appview" }]
    }
  }
}
```

- `collections`: the NSIDs the app may read, create, update and delete records in, in the user's own repo.
- `blobs`: the MIME types the app may upload (`"image/*"`, `"video/mp4"`, `"*/*"`).
- `rpc`: queries and procedures the app may call at another service through the user's PDS (`atproto-proxy`), by method and service. The service is a DID with its fragment.
- Each is optional. `"atproto": true` (or `{}`) declares whoami only. Entries appOS can't read are ignored.
- An app that doesn't declare `appos.atproto` gets nothing: its calls fail with `not-declared`.
- The declaration is a ceiling. appOS refuses anything outside it before the PDS sees it, and the PDS still decides each call by what the account allows.

## Permission

The first call asks: "Markdown wants to publish to your Atmosphere account. Anyone can see what it publishes." The answer is kept per app DID, in the user's appOS account, so every device and the app's LiveWorkers follow it, with the ceiling the user saw. A newer build that declares more is asked again before it can use the new part.

Once allowed, the app may write whenever it calls. Good practice is to write on an explicit action the user takes (a Publish button), and to say what will be public before they take it. appOS doesn't enforce that.

```js
await appos.permissions.request("atproto"); // "granted" | "denied"
```

## From the app's page

```js
import { appos } from "appos-client";

const me = await appos.atproto.whoami(); // { did, handle? } | null
const { uri } = await appos.atproto.createRecord({
  collection: "site.standard.document",
  record: { $type: "site.standard.document", title: "Hello", publishedAt: new Date().toISOString() },
});
const { blob } = await appos.atproto.uploadBlob(file); // a File's own type, if the manifest declares it

const off = appos.atproto.onChange(() => refresh()); // connected, disconnected, or allowed differently
```

- The same calls as a LiveWorker's (below): `whoami`, `getRecord`, `listRecords`, `createRecord`, `putRecord`, `deleteRecord`, `uploadBlob`, `fetchHandler` and `agent()`, as the person using the page.
- The first call asks the person, and offers Connect when their account isn't connected yet, or when its sign-in doesn't allow what they just allowed this app (`more-scope`).
- `onChange(fn)` runs when the connected account or this app's grant changes; it answers a function that stops it.

## From a LiveWorker

```js
export class Doc extends DurableObject {
  async publish(title, text) {
    const { did } = await this.env.appos.atproto.whoami();
    return this.env.appos.atproto.createRecord({
      collection: "site.standard.document",
      record: { $type: "site.standard.document", title, textContent: text, publishedAt: new Date().toISOString() },
    });
  }
}
```

- `whoami()` is `{ did, handle? }`, or `null` when the user has no Atmosphere account in appOS. Before they connect one in Settings, it answers from the account their assistant-ui account links, if any.
- `getRecord({ collection, rkey })`, `listRecords({ collection, limit?, cursor?, reverse? })`, `createRecord({ collection, record, rkey?, validate? })`, `putRecord({ collection, rkey, record, swapRecord? })` and `deleteRecord({ collection, rkey })` work on the user's own repo and answer the PDS's JSON. The PDS's errors throw with its error name as `code` (`RecordNotFound`) and `status`.
- `uploadBlob(bytes, mimeType)` answers `{ blob }`, the ref a record points to. Up to 5 MB.
- `fetchHandler(path, init)` sends any XRPC request the ceiling allows and answers the PDS's `Response` as it is. `agent()` is `{ did, fetchHandler }`, for an atproto client library: `new Client(await env.appos.atproto.agent(), { service: "did:web:knotless.dev#knotless_appview" })`.
- All of it acts as the person the current request or RPC comes from ([Claims](08-live-workers.md#claims)), with their session and their decision for this app, and only while that request runs. With no one calling (`onSchedule`, a webhook, the open web, a URL the LiveWorker signed) it fails with `no-caller`: a LiveWorker never writes to anyone's repo on its own.
- `env.appos.atproto` is undefined on a host without the service.

## Errors

Calls that appOS won't make throw with a `code`:

- `not-connected`: the user hasn't connected an Atmosphere account, or isn't signed in to appOS.
- `ask`: the user hasn't answered for this app yet, or the app now declares more than they allowed.
- `denied`: the user turned the Atmosphere account off for this app.
- `scope`: a collection, blob type or service the manifest doesn't declare.
- `more-scope`: the user allowed it, but their account's sign-in doesn't cover it yet. They connect again in Settings, which asks the PDS for more.
- `reconnect`: the PDS no longer accepts appOS's session (it expired, or the user revoked appOS there).
- `not-declared`, `no-caller`, `bad-request`, `unavailable`.

## What never goes through

- Other repos: reads and writes are on the user's own repo only. Public data in other repos is the open network's, for an app to fetch with `appos.network`.
- The PDS's account, identity and server methods: no handle changes, no email, no app passwords, no account deletion. appOS never asks the PDS for `identity:*` or `account:*`.
- Request bodies over 1 MB (blobs over 5 MB), answers over 8 MB.

## Connecting

Settings → Atmosphere:

- **Connect** signs in at the user's PDS with atproto OAuth. appOS starts from the account their assistant-ui account links, so they don't type a handle again; anyone else enters theirs. The PDS sends them back to Settings.
- Each sign-in asks for exactly what the apps the user allowed need: `repo` permissions for their collections, `blob` for their types and `rpc` for their services. Allowing an app that needs more asks the PDS again, and the sign-in before is revoked.
- Settings shows the connected account. **Disconnect** revokes appOS's session at the PDS and forgets it.
- appOS is a confidential client: its sessions last as long as the PDS allows (up to 180 days on Bluesky's) and renew as apps use them.

## Spaces (pilot)

An atproto space keeps records that only its members can read. It is access-controlled, not end-to-end encrypted: every member's PDS operator can read what is written there. Spaces are in public beta, and their spec isn't published yet ([the beta](https://atproto.com/blog/the-spaces-public-beta-is-now-live), [the proposal](https://github.com/bluesky-social/proposals/tree/main/0016-permissioned-data)).

```json
"atproto": { "spaces": [{ "type": "com.assistant-ui.appos.baseline.notes", "collections": ["com.assistant-ui.appos.baseline.note"] }] }
```

- A space type the app declares, with the collections it writes in spaces of it. Only apps the host puts in its pilot get them (the cloud's `APPOS_ATPROTO_SPACES`); for any other app, the spaces it declares are left out of the ceiling and of the sign-in.
- Through `fetchHandler`: `com.atproto.space.createSpace` (a memberspace of a declared type, in the person's repo), `createRecord`, `putRecord` and `deleteRecord` in the person's own repo in any space of a declared type, `getRecord` and `listRecords` of their own records there, and `com.atproto.memberspace.putMembers`, `removeMembers` and `listMembers` in a space the person holds.
- The sign-in asks for `space:<type>?authority=*&collection=…&action=read_self&action=create&action=update&action=delete`, and `space:<type>?action=read_self&manage=create&manage=update` for the person's own spaces.
- Not yet: reading other members' records, which takes a space credential (`authorizeSpaceSync`) that appOS doesn't get.
- Baseline is the pilot (apps/baseline/backend/src/space.ts): its owner turns a file's space on, each note goes into its author's own repo in it, and the file's people become its members on the owner's next call.

## Not yet

- Atmosphere accounts in embeds (appos-host). Personal hosts have what they need in the host kit (docs/host-contract.md, "Atmosphere accounts"); nomOS doesn't offer it yet.
- Writes narrower than a whole collection (create-only, say), reading other members' records in a space, and several Atmosphere accounts per user.
