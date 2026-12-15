# Sign-in demo

An appOS app signs in to its developer's own service, through a dummy identity provider, with nothing trusted but the
sandbox and appOS's auth proxy. Everything runs locally.

```sh
pnpm sandbox                        # the sandbox, on :10032 (<label>.localhost:10032 per app)
node examples/sign-in/serve.mjs     # builds the pages, signs the app, serves the other origins
```

Then open http://localhost:4100. The same app signs in from appOS itself too: run the dashboard
(`vite -c workers/dashboard/vite.config.ts`, on :10031) and open
http://localhost:10031/?install=http://localhost:4100/demo.swbn.

| Origin | What it is |
| --- | --- |
| http://localhost:4100 | A host: any page that runs appOS apps (`src/host.ts`, with `@assistant-ui/appos-host`) |
| http://&lt;label&gt;.localhost:10032 | The app (`app/`), on its salted origin |
| http://localhost:4101 | appOS's auth proxy (`workers/sandbox/src/auth-proxy.ts`, as the sandbox serves it at `https://appos-auth.apps.auiusercontent.com/__appos/auth.html`) |
| http://127.0.0.1:4200 | The developer's site (`src/developer.ts`, `serve.mjs`) |
| http://127.0.0.1:4300 | The dummy identity provider: `/authorize`, `/token`, `/userinfo`, PKCE (S256) and state |
| http://localhost:4666 | A page acting as a malicious host (`src/evil.ts`) |

The developer's site is on 127.0.0.1, another site than localhost, so its cookie is a third-party cookie inside the
app, as it would be on the web.

## The origin proof

The host brings a salt, as appOS does. The app's origin's label is

```
chain = chainOf(host origin, copyKey(salt, did))     base64url SHA-256 of ["appos:chain", parent, key]
label = labelInChain(did, chain)                     base32 SHA-256 of ["appos:chained", chain, did], all 52 characters
```

(`workers/dashboard/src/lib/swbn/identity.ts`). The sandbox's boot page checks that label before it stores the app,
and serves only code signed by `did` there. The app reads `{ did, chain }` from `/__appos/proof`, which the sandbox
answers on a salted origin only. Anyone can hash the two and compare the result with the app's origin as the browser
reports it (`provesOrigin`). The chain names neither the host nor how deep the app is nested.

What it proves: the code on that origin is `did`'s. What it doesn't say: which page runs it.

## Sign in with a popup (the main path)

1. The app frames the proxy and sends `{ did, chain, provider }` over a MessageChannel.
   *Proves:* the proxy checks `event.origin` against the proof, so it speaks only for the app that origin belongs to.
2. The proxy shows "Sign in with 127.0.0.1:4200". A click opens the developer's page as a popup, with nothing awaited
   between the click and `window.open`. The sandbox's frames carry `allow-popups-to-escape-sandbox`, so the popup runs
   as the developer's site does anywhere.
3. The popup says it's ready to its opener, and the proxy answers "verified app `did` asks", to the popup's origin only.
   *Proves:* the popup takes that only from the proxy's origin, and its opener. A host can't say it.
4. The popup shows its own consent, naming the app by its DID (and the name the developer knows it by). Reject goes
   back as a no.
5. Approve runs the code flow with PKCE and state against the IdP: sign in as Alice or Bob there, then
   `/callback` checks state, redeems the code with the verifier, reads `/userinfo`.
6. The popup posts the result to its opener, to the proxy's origin only, and the proxy hands it to the app's port.
   *Proves:* the result never goes through a URL or a page the host can read. The developer's pages send no
   `Cross-Origin-Opener-Policy: same-origin`, so the popup keeps its opener.

## Sign in without a popup (the fallback)

1. "Sign in by redirect": on the person's tap, the app keeps a PKCE secret and asks the host to take the tab to the
   developer's `/start` with the challenge. The host adds where to come back to. The demo enables this button once the
   app has its proof. appOS itself no longer offers a host redirect to apps: they sign in with `liveWorker.oauth` (below).
2. `/start` is a page on the developer's site, top-level, naming the app: "Continue to Dummy IdP" is the person's one
   real click there, so browsers don't take the site for a bounce tracker.
3. The IdP signs the person in and sends the code to the developer's `/back`, which keeps it in its own cookie
   (`SameSite=None; Secure; HttpOnly`) with the app's DID and challenge, and redirects to the host. The host reopens
   the app.
4. The app frames the developer's `/claim`. The frame checks the app's proof against `event.origin`, then, on the
   person's click, calls `requestStorageAccess` (the sandbox's frames carry
   `allow-storage-access-by-user-activation`) and posts to its server with the app's PKCE secret.
5. The server takes the request only from its own frame (`Origin`, `Sec-Fetch-Site`), checks the proof again, checks
   that the DID is the one the sign-in started for and that the secret matches the challenge, redeems the code,
   deletes the cookie, and the frame hands the result to the app's origin only.
   *Proves:* the code is handed over only to the app that holds the secret, so it doesn't matter who started the flow.

## The malicious host

http://localhost:4666 knows the app's DID and tries each way in:

1. It frames the proxy with a forged proof. The proxy refuses: its origin isn't the app's.
2. It opens the developer's popup itself and says "verified app asks" as the proxy. The popup ignores it: the message
   isn't from the proxy's origin.
3. It starts the redirect sign-in itself, with its own PKCE secret, and the person goes through the IdP. The code
   stays in the developer's cookie and never reaches the host's URL. Then it asks the claim frame (refused: its
   origin proves nothing) and the developer's server directly with the person's cookie (refused: not from the
   developer's own frame; the browser shows the host no answer either). No token is issued.

A host can still run the real app in its own copy, but that copy holds its own secret, not the host's, and gets only
what the app's code asks for. A host can refuse or break sign-in. It can't act as the app.

## Production notes

- The proxy is one fixed appOS origin, `https://appos-auth.apps.auiusercontent.com/__appos/auth.html` (a hyphen, so
  it's never an app's origin; `http://appos-auth.localhost:10032/__appos/auth.html` on the local sandbox). Here it's
  localhost:4101. It takes `label` beside the proof (the button's words, "Connect Google"), and names the provider's
  host under it.
- To sign in to a provider like Google without a developer site of its own, an app uses its file's host:
  `liveWorker.oauth(client)` (host-owned sign-in, workers/cloud/oauth-signin.ts). The provider sends the code to
  `https://<host>/dbcr/<app DID>/callback`, first-party, and the host hands it to the file's backend, which redeems it:
  no claim frame and no third-party cookie. apps/mail and apps/calendar do.
- `SANDBOXES` in `src/config.ts` lists the sandbox origins a verifier accepts as apps': the hosted one and the local
  one. A developer's server checks the proof with `provesOrigin`, or the same two hashes in any language.
- The developer's site and its provider are on their own https domains, with their own OAuth client.
