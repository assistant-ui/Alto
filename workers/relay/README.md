# appOS Relay

OAuth sign-in for appOS apps, on any host. A small, neutral site between the app and the provider (Google first). It
belongs to no app and no host, keeps no accounts, and stores no codes: a sign-in in progress lives in the person's own
first-party cookie on the relay. `worker.ts` is all of it.

- Shared: `https://appos-relay.apps.auiusercontent.com` (any app; Google needs no domain check for a client in testing).
- A developer's own: `https://<dev>.relay.auiusercontent.com`, the same relay, only for that developer's apps, which
  they can verify with Google (below).

Each name is its own site: `*.auiusercontent.com` is on the Public Suffix List, so `apps.auiusercontent.com` and
`relay.auiusercontent.com` are public suffixes and every name under them is a registrable domain of its own.

## The flow

1. **The app keeps its secrets.** The app makes the PKCE verifier and keeps it (Mail: in its LiveWorker). Its OAuth
   client is its own: its publisher's secrets, or the person's.
2. **The tab goes to the relay.** On the person's tap, `appos.relay.start(relay, params)` (`@assistant-ui/appos`,
   experimental) reads the app's origin proof (`/__appos/proof`: its DID and chain) and calls `appos.signInRedirect`,
   which asks the person ("Go to appos-relay.apps.auiusercontent.com to sign in?") and adds `return`:
   `GET /start?provider=google&did&chain&state&return&client_id&scope&code_challenge&code_challenge_method=S256&…`
3. **The relay's page.** It computes the app's origin from the proof (`labelInChain(did, chain)` on the sandbox,
   `https://<label>.apps.auiusercontent.com`) and says "<app> by <developer> wants to sign in with Google": the app is
   the DID's last path segment and the developer its host (`did:web:simonfarshid.com:apps:mail`: "mail by
   simonfarshid.com"), never words the app sends. Continue is the person's one real click on the relay, so browsers
   don't take it for a bounce tracker (and it's what makes Safari offer storage access later). The page can't be framed.
4. **To Google.** `POST /go` (from the page itself: `Sec-Fetch-Site: same-origin`) makes a `state`, binds it to the
   app's exact origin, its DID, the app's own state and `return` in `__Host-relay-flow` (Secure, HttpOnly,
   SameSite=Lax, 10 minutes), and redirects to Google with `redirect_uri=<relay>/callback`. Only the parameters a
   provider lists pass (Google: client_id, scope, code_challenge(_method), access_type, prompt, login_hint,
   include_granted_scopes, hd); PKCE S256 is required.
5. **The callback.** `GET /callback` takes the flow cookie away on any return, so a replayed or late address finds
   nothing ("This sign-in is over", 400). A match keeps the code in `__Host-relay-code` (SameSite=None, 5 minutes,
   once) and sends the tab to `return` with `signin=ok` (or `signin=failed`): the host learns how it went, never the
   code. appOS opens the same file again.
6. **The claim.** The app frames `GET /claim` (`appos.relay.claim(relay, iframe)`), which says `relay:ready`; the app
   answers `relay:claim`, so the frame knows its parent's origin from the browser. "Complete sign-in" (the person's
   tap) asks for storage access when the frame has no cookie access, then `POST /claim { origin }` (its own request:
   `x-relay-claim`, same-origin). The code comes back only when `origin` is exactly the bound one, and the cookie goes;
   the frame posts `{ code, state }` to that origin only. Anyone else gets `origin` (403) and the code stays.
7. **The exchange.** The app's backend redeems the code at Google with its verifier and client secret, with
   `redirect_uri=<relay>/callback`.

A host can start a sign-in for an app itself (it knows the app's proof): the code still goes only to the app's origin,
and it's worth nothing without the app's verifier. A host can refuse or break sign-in; it can't sign in as the app.

## A developer's own name

On the shared relay any app's code can come back for any client that registered the shared callback, so it's for
confidential clients (a client secret the app's backend holds) and trying things out. A developer's own name serves
only their apps, and they can verify it in Google Search Console, so Google treats it as their domain:

```sh
appos relay <dev> --key <app key> [--app <DID>]… [--google <token>]
```

signs `POST https://<dev>.relay.auiusercontent.com/_relay/name` `{ payload, sig }` (base64url) with the app's key, as
`appos secrets` does:

```
payload: JSON { type: "appos-relay-name", name: <dev>, did, iat (ms), apps?: [DID…], google?: <token> }
sig:     Ed25519 over the payload bytes, by a key the DID's document lists now
```

The first signed request claims the name for its DID; later ones must be signed for the same DID, newer each time.
`apps` are the other DIDs that may sign in through it (the owner always may). `google` is Search Console's HTML file
name (`google0123456789abcdef.html`, served at that path with its `google-site-verification:` line) or its meta tag's
content (served on `/`). `GET /_relay/name` shows the record. The client then registers
`https://<dev>.relay.auiusercontent.com/callback`, and the app's sign-in goes to that relay.

## Deploying

`scripts/deploy.mjs` deploys it with appOS (`wrangler.jsonc`: the routes, `SANDBOXES`, `DEV_SUFFIX`, the `Names`
Durable Object). The shared name needs nothing new: `*.apps.auiusercontent.com`'s DNS record and certificate serve it,
and its route is more specific than the sandbox's. Developers' names need a proxied `*.relay.auiusercontent.com` DNS
record and an edge certificate that covers `*.relay.auiusercontent.com`.

Locally: `wrangler dev` with a config of its own (routes rewrite the request's host), `--local-protocol https`, and
`SANDBOXES=http://{key}.localhost:10032` for the local sandbox; `GOOGLE_AUTHORIZE` points at a fake Google.
