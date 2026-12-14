# appOS Relay

The DID-Bound Code Relay (DBCR) for appOS apps: sign-in to a provider (Google first) on any host and in any shell,
with the code handed only to the app that asked. Every app has a relay of its own, named from its DID; one codebase
(`worker.ts`) serves every name. It keeps no accounts and stores no codes: a sign-in in progress lives in the person's
own first-party cookies on the relay.

```
https://<label>.relay.auiusercontent.com     label = lowercase base32(SHA-256("appos:relay\n" + DID)), all 52 characters
```

`appos.relay.url()` (`@assistant-ui/appos`, experimental) gives it; `appos relay --key <key>` prints it. Its
`/callback` is the redirect URI to register with the provider. `*.auiusercontent.com` is on the Public Suffix List,
so each name is a site of its own.

There's no shared relay: on one, any app could start a sign-in with another app's `client_id`, get the code, and
redeem it with its own PKCE secret. `/start` computes the label from the DID and refuses any other app.

## The flow

1. **Go.** On the person's tap the app (`appos.relay.start(relay, { authorize, claimState })`) asks the shell
   (`appos.signInRedirect`), which asks the person ("Go to <relay> to sign in?") and adds its own part:
   `GET /start?did&claim_state&authorize&shell&redirect_uri&state`. `authorize` is the provider's whole sign-in URL
   (client_id, scope, code_challenge…), https only (http only on a relay running on this machine); `shell` is the shell's CIMD URL (appOS: `/oauth-client.json`), whose
   `dbcr_redirect_uris` must list `redirect_uri` exactly, on the document's origin, or the relay stops (no open
   redirect). `state` is the shell's (which window to reopen), `claim_state` the app's.
2. **The relay's page.** First the relay reads the app's DID document from its publisher (as appOS's cloud does,
   kept 5 minutes): one that's missing, isn't the DID's or lists no signing key stops it, so it never vouches for a
   name nobody checked (a did:key is its own document). Then "<app> by <developer> wants to sign in with <provider's
   host>": the app is the document's name (below), else the DID's last part (`did:web:simonfarshid.com:apps:mail`:
   "mail by simonfarshid.com"), on one line with no control or bidi characters, 40 at most; the developer is the DID's
   host. Under it, "Asked from <shell's site>": the origin of the shell's CIMD, which the relay just checked. That
   site frames the app and carries what it sends its backend, so when it isn't one of appOS's own shells (`SHELLS`),
   the page says so: "This site, not appOS, will receive the sign-in." Continue is the person's one real click on the relay, so browsers don't take it for a bounce tracker (and
   it's what makes Safari offer storage access later). The page can't be framed. Cancel goes back with
   `error=access_denied`.
3. **Hold.** `POST /go` comes only from that page: `Sec-Fetch-Site: same-origin`, and the page's token in both its
   form and `__Host-dbcr-go` (SameSite=Strict), which a cross-site page or sandboxed frame neither sends nor reads,
   even in a browser that sends no `Sec-Fetch-Site` (Safari before 16.4). It keeps the flow in `__Host-dbcr-flow`
   (Secure, HttpOnly, SameSite=Lax, 10 minutes): the relay's own state bound to the DID, `claim_state`, a hash of
   `authorize`, and the shell's `redirect_uri` and `state`. The tab goes to `authorize` with its `redirect_uri` set to `<relay>/callback`
   and its `state` to the relay's. `GET /callback` takes the flow cookie away on any return, so a replayed or late
   address finds nothing ("This sign-in is over", 400). A code goes into `__Host-dbcr-result` (Secure, HttpOnly,
   SameSite=None, 5 minutes, once).
4. **Return.** The tab goes to `<redirect_uri>?dbcr=ok&state=…`, or `?error=<OAuth error>&state=…` (the provider's
   RFC 6749 error, else `invalid_request`; `expired` past 10 minutes). Never the code, `claim_state` or the DID.
   appOS's shell (`/dbcr/callback`, workers/dashboard/src/lib/dbcr.ts) reopens the window its state names, with
   `dbcr=ok` or `dbcr_error=<error>` in the app page's address (`appos.relay.returned()`).
5. **Claim.** The app frames `GET /claim` (`appos.relay.claim(relay, iframe)`; appOS's frames carry
   `allow-storage-access-by-user-activation`). The frame posts `{ type: "dbcr:ready" }`; the app answers
   `{ type: "dbcr:claim", did, chain }`, and the frame takes the app's origin from the browser (`event.origin`).
   Before anything touches storage, `POST /claim/check { origin, did, chain }` (no cookies) checks that this relay is
   `did`'s (`relayLabel(did)` is its name, or a domain's record names `did`) and that `origin` is a trusted web shim's
   (`SANDBOXES`) with `labelInChain(did, chain)` as its label, as a backend does for CORS; otherwise the frame posts
   `{ type: "dbcr:error", error: "wrong_origin" }` and its button stays off. On the person's tap it asks for storage
   access when it has none, then `POST /claim { origin, did, chain }` (its own request: `x-dbcr-claim`, same-origin),
   which makes the same checks before it reads the cookie, and hands over the result only if it is `did`'s. Then the
   cookie goes and the frame posts `{ type: "dbcr:result", did, claim_state, authorize_hash, result: { code } }` to
   that origin only. Anyone else gets `wrong_origin` and the result stays; `none` and `expired` when there's nothing.
6. **The exchange.** The app checks `claim_state` and `authorize_hash` (base64url SHA-256 of the `authorize` URL as
   `/start` took it, before the relay set its `redirect_uri` and `state`) against the URL it made, and its backend
   redeems the code with its verifier and client secret, with `redirect_uri=<relay>/callback`.

A shell can start a sign-in for an app itself: the code still goes only to the app's origin, and it's worth nothing
without the app's verifier. A shell can refuse or break sign-in; it can't sign in as the app. Nor can it swap the
app's `authorize` for its own server, or a real provider with another client, that sends a code for someone else's
account to `/callback` with the relay's state (a login CSRF): `authorize_hash` wouldn't be the app's, and Mail's
backend refuses it.

## The app's DID document

An app may list the providers it signs in with in a service entry of its DID document:

```json
{ "id": "<did>#sign-in", "type": "AppOSSignIn", "serviceEndpoint": ["https://accounts.google.com"] }
```

`serviceEndpoint` lists the providers' origins (https): with it, `/start` refuses an `authorize` anywhere else, and
appOS's shell names the provider when the tab leaves for the relay. Without the entry (or with a misnamed one), it takes none. The page
names the app from its DID alone ("mail by example.com"), never from words in a document or a request.

The spec keeps the cookies in the relay's own script so the relay could be a static page. This relay is a Worker and
keeps them HttpOnly instead: it fetches the shell's CIMD server side (shells don't need CORS on it), checks the
claim's origin server side, and no script on the relay can read a code. The flow is the same.

## A developer's own domain, and Google verification

A developer can serve their app's relay from a domain of their own (`signin.example.com`, the DID's host or a name
under it, routed to this Worker), so the storage prompt names something friendlier than a hash. They sign a record
that ties the domain to the app, with the app's key, as `appos secrets` does:

```sh
appos relay signin.example.com --key <app key> [--google <token>]   # a domain of their own
appos relay --key <app key> --google <token>                         # Google verification of the app's relay name
appos relay --key <app key>                                          # prints the app's relay and redirect URI
```

`POST https://<name>/_relay/name` `{ payload, sig }` (base64url):

```
payload: JSON { type: "appos-relay-name", name: <host>, did, iat (ms), google?: <token> }
sig:     Ed25519 over the payload bytes, by a key the DID's document lists now
```

On the app's relay name only that DID may sign. On a domain, the first signed record claims it and later ones must be
the same DID's, newer each time. `google` is Search Console's HTML file name (`google0123456789abcdef.html`, served at
that path) or its meta tag's content (served on `/`). `GET /_relay/name` shows the record.

## Logs

A `/callback`'s address holds the provider's code, and `/claim`'s cookie the result. The Worker keeps no invocation
logs (they keep each request's URL and headers) and Cloudflare redacts query strings from what it does log
(`wrangler.jsonc`: `observability.logs.invocation_logs: false`, `redact_query_string: true`). The relay logs each
request itself as `{ route, method, status }`: never a query, cookie, body or DID.

## Deploying

`scripts/deploy.mjs` deploys it with appOS (`wrangler.jsonc`: the routes, `SANDBOXES`, `RELAY_SUFFIX`, the
`Names` Durable Object). Apps' names need the proxied `*.relay.auiusercontent.com` DNS record and an edge certificate
for `*.relay.auiusercontent.com`.

Locally: `wrangler dev` with a config of its own, `--local-protocol https`, `RELAY_SUFFIX=relay.localhost` (an app's
relay is `https://<label>.relay.localhost:<port>`) and `SANDBOXES=http://{key}.localhost:10032` for the local sandbox.
The dev dashboard serves its CIMD at `/oauth-client.json`. A test against a fake Google sets Mail's
`GOOGLE_AUTHORIZE_URL`; a relay on `relay.localhost` (or 127.0.0.1) takes an http `authorize` on this machine.
