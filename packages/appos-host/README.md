# @assistant-ui/appos-host

Embed an appOS app in your website. Your page becomes the app's shell: it
loads the app's bundle, runs it in appOS's sandbox on an origin made for your page,
answers the app's capability calls with services you provide, and sets the
default permissions. The app needs no changes. It calls `appos.LanguageModel` exactly as it does
inside appOS.

```tsx
import { aiGateway } from "@assistant-ui/appos-host";
import { AppOSApp } from "@assistant-ui/appos-host/react";

<AppOSApp
  src="/apps/article-assistant.wbn"
  services={{ ai: aiGateway({ url: "/api/ai" }) }}
  permissions={{ ai: "granted" }}
  spendLimit={5}
  style={{ height: 600 }}
/>;
```

Your backend's end of `aiGateway` (any runtime with `Request`/`Response`):

```ts
import { aiResponse, aiErrorResponse } from "@assistant-ui/appos-host/server";
import { createAnthropic } from "@ai-sdk/anthropic";

const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

export async function POST(request: Request) {
  if (overLimit(request)) return aiErrorResponse(429, "rate-limited", "Too many requests. Try again in 20 s.");
  return aiResponse(await request.json(), { model: () => anthropic("claude-haiku-5-5"), signal: request.signal });
}
```


## Host tokens (experimental)

An app can get a token of its own from the visitor's appOS host, for its own backend: `backend.token()` (DBAT,
DID-bound app tokens). The host hands it to the app through one frame of the host's on your page, the broker, so your
page never holds it. Give your page the broker and each embed its place:

```ts
import { embedApp, unstable_dbatBroker } from "@assistant-ui/appos-host";

const broker = unstable_dbatBroker({
  host: "https://appos.assistant-ui.workers.dev",
  clientId: "https://example.com/oauth-client.json", // your client metadata, on your origin
  redirectUri: "https://example.com/apps", // listed in its redirect_uris
  onSignInRequired: () => showButton(() => broker.signIn()),
});
embedApp(iframe, { src, unstable_dbat: broker });
```

The client metadata document is JSON at `clientId`: `{ "client_id": <that URL>, "client_name": "Example",
"redirect_uris": [<redirectUri>] }`. The host fetches it to know your site, and asks the visitor, on its own page, whether
your site may open their apps. The broker stays hidden until it needs a tap (Safari, or a first visit with third-party
cookies off): then it shows as a bar at the foot of the page, and the tap lands on its own button.

`host` is yours to name here only because your page opens no file: the app's own calls (`backend.fetch()`) go to
it, from your page's own copy of the app. In appOS an app takes its host from the file it runs, whose address names
it, never from the page, and refuses a page whose broker is elsewhere.

## Signed or unsigned

`src` takes either:

- **A signed bundle** (`appos sign`: a `.wbn` signed in its own sections, or a
  `.swbn` for one with a file of 4 MiB or more), from any URL or as bytes. The
  app's identity is its DID; its keys decide what runs on its origin, wherever
  the bundle is served from.
- **An unsigned `.wbn`** (`appos pack`, or `pack()` below) at a URL on your
  own site, https (or http on localhost, *.localhost or 127.0.0.1). Its identity is that URL (without
  query or fragment): the origin is `{hash of the URL}.apps.auiusercontent.com`,
  as appOS does for apps opened from a URL. Trust is your HTTPS: **whoever
  controls that URL controls the app**, and the sandbox only accepts the
  bundle from a page on the same origin. Moving the file to a new URL makes
  it a new app, with new, empty storage. Use this for a site's own examples;
  sign apps that others embed or that keep user data across moves.

### Serving a signed bundle: Range and CORS

A cold open starts one ordinary GET of the signed bundle at its HTTPS URL.
Your page reads the signatures and the signed hash of each file as the bytes arrive,
then continues on the same stream for the files that follow. Small apps
usually fit in that response. For a gap, the reader stops the stream and
uses HTTP Range to skip ahead. The sandbox checks the bytes against the
signed list and reads any missing files from the same URL as needed.

The sandbox caches verified files on the app's origin. A version check
usually reads just the first 64 KiB by Range. New bundles can mark the end
of their startup files. A lazy file needs a connection the first time the
app requests it.

A cached `did:web` or `did:plc` build can open offline for seven days
from the last successful publisher check. Both your page and the sandbox
keep that deadline. After it expires, reconnect to open the app. Each new
build needs a live publisher check. The page checks again in the background
when the record is ten minutes old and on reconnect. A confirmed key removal
stops the app and keeps its data. A `did:key` has no remote key list or expiry.

- **HTTP.** A full GET may use ordinary HTTP compression, including
  Brotli. Serve `Range: bytes=start-end` with `206 Partial Content` and
  the requested bytes of the original bundle. If your host returns the
  whole file instead, each reader may have to download the whole bundle.
- **CORS.** Allow both origins to read the file with
  `Access-Control-Allow-Origin: *`. The readers are
  your page and the app's sandbox origin
  (`{key}.apps.auiusercontent.com`), so allowing only your own site isn't
  enough. A single `Range` header with a start offset is CORS-safelisted.
  No custom headers or preflight are needed.
- **HTTPS.** The sandbox reads only from public hosts on port 443.

Four cases download the whole bundle instead: a bundle given as bytes, an
unsigned `.wbn`, a URL on `localhost` or another non-public host, and a
host whose CORS lets only your page read it. Your page downloads it and the
sandbox stores it. That is fine for small apps; browsers may refuse to
store a very big one.

A bundle signed without a file list doesn't load, by URL or as bytes:
sign it again with `appos resign`, which adds one.

### Serving an app from a URL: CORS

`src: { remote: url }` (and appOS's Open by URL) runs whatever a server serves now, with a Web App Manifest linked
from its page. Nothing of appOS's fetches it for you: the app's sandbox origin reads each file straight from your
server in the browser, without cookies, and appOS reads its page, manifest and icon the same way. So your server must
send **`Access-Control-Allow-Origin: *`** on every file (the readers are the app's sandbox origin and the page that
opens it). Redirects must stay on your server. Without the header the app doesn't load.

Make the bundle with the app side's build tools, `@assistant-ui/appos`:
`appos()` for Vite, its Next.js adapter, or `pack()` ([its README](https://www.npmjs.com/package/@assistant-ui/appos)).

## Install

The host side of appOS, `@assistant-ui/appos-host` (until 0.0.5, part of
`@assistant-ui/appos`, which is now the app side), on npm:

```sh
pnpm add @assistant-ui/appos-host
```

It ships built: the bundle verification code it shares with appOS is bundled
into `dist/`.

## Why this name and shape

- `@assistant-ui/appos-host` sits next to `@assistant-ui/appos`: that one is
  what an app imports (its SDK and build tools), this one is what a website
  that runs apps imports.
- `<AppOSApp src>` reads like `<iframe src>` or `<video src>`: one element,
  one URL. Everything else is optional.
- `services` is keyed by capability (`ai`), the same names apps ask for
  and appOS grants. `ai` with no service is unavailable to the app.
- `permissions` takes appOS's three states. `"granted"` and `"denied"`
  answer without asking; `"prompt"` (the default) asks the visitor once per
  page load, with a small built-in dialog over the frame, or your own
  `onPermissionRequest`. `clipboard` is reading the clipboard, for an app
  that declares `clipboard-read` (`appos.permissions`): it is asked when the
  app asks for it (`appos.permissions.request("clipboard")`), never before
  it loads. The frame's `allow` is set as it loads, so the app then restarts
  (`appos.restart()`) and the frame loads again; the browser asks the
  visitor too.
- Your `permissions` win over the visitor's answers. Change one to
  `"granted"` or `"denied"` (a sign-out, a plan change) and the app's next
  ask and next call get it, whatever the visitor answered; their answer
  counts again if you go back to `"prompt"`. A call already running
  finishes, as in appOS when someone turns AI off. A frame that may read the
  clipboard loads again without it, where it was, once `clipboard` stops
  being granted.
- Asks are per capability and can overlap: an app may ask for `clipboard`
  while its `ai` question still shows. The built-in dialog shows one question
  at a time. A newer one replaces it, the replaced question is answered no,
  and Allow works after 600 ms. Your `onPermissionRequest` may be called again
  before an earlier call settles, once per capability.
- A service is a function from one call to a stream of parts, so it can be
  your backend (`aiGateway`), a model in the page, or a fake in tests.
  `aiGateway` streams NDJSON over `fetch`, because that is what every
  backend can serve.

## API

`<AppOSApp>` props (all of `EmbedOptions` except `src`, `did`, `sandbox` and
`salt` change live; those reload the app; `trustStore` and `spendStore` are read once, at the first render):

| prop | |
| --- | --- |
| `src` | a signed bundle (URL or bytes), a `.wbn` URL on this site, or `{ remote: url, start? }`: an app served from a URL |
| `did` | the signed bundle's DID, if you know it. Only a bundle signed as that DID runs (any other fails with `wrong-app`), and a cold embed starts the app's boot page while the bundle loads. |
| `salt` | a secret of this page (`keepSalt()` makes one): the app's origin then names neither the app nor this page; see [Who may embed](#who-may-embed) |
| `services` | `{ ai?: AiService }` |
| `permissions` | `{ ai?, clipboard?: "granted" \| "denied" \| "prompt" }` |
| `spendLimit` | the app's AI spend limit, US dollars per UTC day; default `5`, `null` for none, `0` for no AI spend; see [Spend limit](#spend-limit) |
| `colorScheme` | `"light" \| "dark" \| "system"` (default); see [Light and dark](#light-and-dark) |
| `trustStore` | where your page keeps what the sandbox checks its copy of a signed app against (`{ get(copy), set(copy, record) }`, may be async); default `localStorage`; see [Security model](#security-model) |
| `sandbox` | origin template with `{key}`; default `https://{key}.apps.auiusercontent.com`, or in an appOS app's own page the sandbox it runs in |
| `onPermissionRequest` | `({ capability, app }) => boolean \| Promise<boolean>`; replaces the built-in dialog |
| `onVerified`, `onLoad`, `onError`, `onLog` | progress, the app's console |
| `forwardErrors` | a URL the app's error reports go to; see [Error reports](#error-reports) |
| `className`, `style`, `title` | the wrapper and the frame |

Without React: `embedApp(iframe, options)` returns `{ update(options), destroy(), erase() }`. `erase()` erases this
page's copy of the app (its data and the sandbox's copy of its bundle); the frame goes blank, and embedding it again
starts fresh. It has no built-in dialog: pass `onPermissionRequest`, or a `"prompt"` is a no.

### Your own shell: `loadApp`

A page that answers an app's requests itself (a shell of its own, not an embed's services and permissions) imports
the loader alone, `@assistant-ui/appos-host/loader`. `embedApp` is `loadApp` plus its answers.

```ts
import { loadApp } from "@assistant-ui/appos-host/loader";

const app = loadApp(iframe, {
  bundle: { url: "https://example.com/bundles/board.swbn", did: "did:web:example.com:apps:board" },
  path: "/board",
  onMessage(type, data, event, post) {
    if (type === "appos:hello") post({ type: "appos:hello:reply", id: data.id, did: app.app?.id, version: "0" });
  },
  onPainted: () => (iframe.hidden = false),
  onError: (e) => console.error(e.code, e.message),
});
```

It does what appOS's shell does to open an app: the bundle read (by range from its URL, else whole), a direct open of
the app's page when this page saw its sandbox store that build, the boot page started beside the read when `did` is
known, the build pin, the trust record (`trustStore`, kept from an answer only as this page's own read of the DID
confirms it, and the DID read again while the app runs), and the frame shown at the page's first paint. `bundle` is
`{ url, did?, hash? }`, `{ bytes, did? }` or `{ remote, start? }`. `hash` (the build, SHA-512 of the inner
`.wbn`) is for a URL that serves one build: only it runs. A host the sandbox couldn't read (Chrome keeps a public
site's frames, the sandbox's among them, from hosts on a private address) is read whole by this page for the next week. Everything
the loader doesn't take itself (the boot, `appos:painted`, `appos:hold`, `appos:release`, `appos:location`,
`appos:restart`) goes to `onMessage`; answer what waits on an answer. Also: `onReady(app)` once the bundle checks out,
`onLocation(path)`, `onUnload()` when the frame is pointed elsewhere (end what you held for the page),
`openExternal(url)`, `allow`, `bootTimeoutMs` and `bootTries`. It returns `{ origin, app, post, navigate(path),
reboot(path?), recheckAllow(), setColorScheme, erase(), destroy() }`. Call `recheckAllow()` when `allow` takes a
permission back: the frame keeps what it loaded with until it loads again.

Also exported:

- `stageApp(src, { sandbox?, salt?, apply?, trustStore? })`: checks an update for this page's copy while the app runs, as appOS
  does: every install check, and a higher build than the copy holds. With `apply`, the copy stores it and the app runs
  it from its next open. A page with its own `trustStore` passes it here too. Resolves `{ version, build?, applied }`, or rejects with the sandbox's reason.
- `keepSalt(fresh?, { sandbox? })`: the salt the sandbox keeps for this page's origin, or `fresh` (else a new one), kept
  now. Keep your own copy too; call this when you have none, and a visitor who cleared your site's storage but not the
  sandbox's gets their apps back.

`<AppOSApp>` is its own entry, `@assistant-ui/appos-host/react`, so nothing a site
imports from `@assistant-ui/appos-host` loads React: a site without it installs
none.

`AiService = ({ options, model, signal }) => AsyncIterable<part> | ReadableStream<part>`.
`options` are AI SDK `LanguageModelV4` call options, already filtered;
`model` is the app's hint. Throw `new AiError(code, message)` to fail a call
with a code the app sees (`rate-limited`, `denied`, `unavailable`, …).

### Light and dark

Pass your site's theme, and the app follows it, live:

```tsx
const { resolvedTheme } = useTheme(); // next-themes, or your own toggle
<AppOSApp src="/app.wbn" colorScheme={resolvedTheme === "dark" ? "dark" : "light"} />;
```

`"system"` (the default) follows your page's own `prefers-color-scheme`.
Only light or dark crosses over: no colors or fonts. One channel carries
it: **CSS `color-scheme` on the iframe**, which appos-host sets to `light`
or `dark`. The browser makes it the app's own `prefers-color-scheme`
(WebKit, and Chrome from 159), from the app's first paint and live as you
change it, with no reload. An inherited `color-scheme` (from your `<html>`)
or `light dark` doesn't count; it has to be `light` or `dark` on the
element, which appos-host sets.

So an app styles with plain `@media (prefers-color-scheme: dark)` (Tailwind's
default `dark:` variant, or `@custom-variant dark (@media
(prefers-color-scheme: dark))`), `light-dark()` under `color-scheme: light
dark`, or system colors (`Canvas`, `CanvasText`), and reads it with
`matchMedia("(prefers-color-scheme: dark)")` and its `change` event. There's
no appOS API for it and nothing on `<html>`: outside a shell the same CSS
follows the system. Chromium before 159 doesn't map the iframe's
`color-scheme`, so there the app follows the system.

The appOS dashboard does the same for the apps it opens, with its own theme
(the system's).

### "Set up AI" is the host's job

Inside appOS, a call with no provider fails with `not-configured` and the
shell offers Settings. An embed has no settings: the host decides which
model serves its apps, so the service is either there or not. A host with no
AI leaves out `services.ai` (the app sees `unavailable`). `aiGateway` and
`aiResponse` never answer `not-configured`; a gateway without a key should
fail at startup, or answer `unavailable`.

### Spend limit

An embedded app gets the same daily AI spend limit as in appOS, and your
page sets it: `spendLimit` (dollars per UTC day, `5` when you leave it out,
`null` for none, `0` for no AI spend at all, whole cents up to `10000`). It
can change live. Any other value (negative, `NaN`, over `10000`) throws a
`RangeError` from `embedApp` and `update`, and so from `<AppOSApp>`; it never
falls back to `5`.

- **Metered in the page, per visitor.** Each call's token usage times the
  model's list price (appOS's price table), priced by the model your
  service's stream names in `response-metadata` (`modelId`; `aiGateway`
  passes on the AI SDK's). A stream that names none, or a model the table
  doesn't know, costs as much as the dearest one: the app's hint never
  prices a call. A call that stops before its finish part is charged for its
  prompt and what it streamed.
- **Kept in `localStorage`** on your site, per app id, so it holds across
  reloads in that browser. Where storage is blocked it lasts the page load.
  `spendStore` (`{ get(), set(value) }`, set once) keeps it elsewhere.
- **A call starts only while the app is under its limit**, counting what
  the calls still running may cost (their prompt and output limit, at the
  dearest price), so the last one can go over by what one call costs. Over it, the app gets `over-limit`:
  "This app reached its AI spend limit for today on this site ($5/day)."
- **Your service is sent that output limit** as `maxOutputTokens` (and any
  thinking budget the app names): the app's own, else 4,096 tokens as in
  appOS, cut to what the limit has left. A service that raises it writes
  past what the limit counted.
- **Why the host's limit, not the visitor's appOS account:** an embed has
  no appOS sign-in, and your backend pays for the calls, so the limit is
  yours to set.
- **It stops a runaway app, not an attacker.** Anyone can call your
  gateway without the page; rate-limit and budget it on the server too.

### Error reports

Inside appOS, the shell sends an app's errors to the host of the file it has open, or to the appOS cloud's log.
Embedded, they go to your site when you say where:

```tsx
<AppOSApp src="/app.swbn" forwardErrors="/api/app-errors" />;
```

The app sends a report for each uncaught error, rejection and resource that
failed to load (appOS's sandbox does it for every app), and for each error
it caught and showed (`appos.reportError(code, error)`). Your page sends
them on as appOS's shell does:

- **The wire:** `POST <forwardErrors>`, `content-type: application/json`,
  `{ app, reports: [{ code, message, route?, count }] }`. `app` is the app's
  id (its DID, or an unsigned bundle's URL), `message` the error's first
  line (300 characters at most), `route` the app page's path, with no query.
- **Batched:** a new report waits 5 s for others, then they go together.
  A code and message is reported once; its repeats go as a `count`, at
  most once a minute. A batch can reach your server twice: when it got the
  request but its answer was lost (a dropped connection, a response CORS
  blocked), the batch goes again. At most 20 reports and 32 KB a request: a
  bigger batch goes as several. An embed keeps 500 distinct reports at most.
- **On close:** what's still waiting goes when the page hides or closes,
  or the app is removed (`destroy()`, or `<AppOSApp>` unmounting), as
  keepalive requests, which outlive the page. The browser gives a page
  64 KiB of keepalive requests in flight, shared with your page's own
  `sendBeacon` and keepalive fetches: whichever goes first can leave the
  other none. A batch that doesn't fit, or whose keepalive request fails,
  goes as a plain request, which an open page sends and a closing page may
  lose.
- **Your end** checks the body with `readErrorReports` and logs it.
  Anyone can call the URL, so treat it as untrusted:

```ts
import { readErrorReports } from "@assistant-ui/appos-host/server";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const reports = readErrorReports(body);
  if (!reports) return new Response(null, { status: 400 });
  for (const r of reports) console.error(`app error ${body.app} ${r.code} x${r.count} ${r.route ?? ""}: ${r.message}`);
  return new Response(null, { status: 202 });
}
```

A report carries what failed, never what people wrote. Without
`forwardErrors`, nothing is sent; `onLog` still has the app's console.

## Security model

- **Origin isolation.** The app runs on an origin of its own for your page,
  `{key}.apps.auiusercontent.com`, where `key` is the hash of the app's DID and your page's origin (and your salt),
  in an iframe with `allow-scripts allow-same-origin allow-forms
  allow-popups allow-popups-to-escape-sandbox allow-downloads allow-storage-access-by-user-activation`
  (popups the app opens aren't sandboxed). The host's page and the app can't read each other's DOM,
  storage or cookies. They talk only through `postMessage`, checked by
  origin and source on both sides.
- **Signatures.** For a signed bundle, the host checks every signature before
  it boots anything, for early errors.
  The check that matters runs in the sandbox: the boot page verifies the
  signatures, that the DID's current keys signed it, that the DID hashes to
  the origin's label, and that the copy may run that build. The service worker checks again before serving a byte. A
  host can only run what the app's key or publisher signed, on that app's origin.
- **The copy keeps its builds.** Each copy's origin keeps a floor that only goes up: the highest `appos.minimumBuild`
  of the builds stored there, or their own build when they declare none, and the `minimumBuild` on the `AppOSUpdates`
  entry of the app's DID document, read from its publisher (a copy already running below it stops, and `embedApp`
  fails with code `below-floor`, until it gets a newer build). It runs no build below it, and no other
  bundle under a build number that already ran there. Your page can't move it, with or without its records. Erasing the
  copy resets it, with the copy's data.
- **Your page keeps the identity.** What the boot page checks your copy's keys against (the app's keys as its DID
  listed them, and when it last read the DID) is kept by your page, in `localStorage` or your `trustStore`, keyed by the
  copy's origin, and sent with every open and update: the app's own origin can't hold them, since the app could put off
  the next read of its DID there. No key is pinned: a key the DID lists now signs for the app, so a publisher's new key
  is accepted, with the copy's data kept. Lose them and the next open checks the app's keys as on a first install.
- **Unsigned bundles.** The sandbox takes a `.wbn` only with a URL on the
  sending page's own origin (https, or http on localhost or 127.0.0.1) and
  only on the
  origin whose label is that URL's hash. So a site can fill only the origins
  of its own URLs, never another site's or a signed app's.
- **What the host sees.** The bundle (it is public), every capability call
  the app makes (the prompt, tools, options) and the app's console output.
  It answers those calls, so it can answer anything: the app trusts its
  host's services the way it trusts appOS's. The host never sees the app's
  storage.
- **What the app sees.** Only the services the host gives it, the answers to
  its calls and `granted`/`denied`. Never a key: the host's backend holds
  it. Call options are filtered by the same rules as appOS's own shell
  (`sanitizeAiOptions`): no headers, no signals, no Anthropic `container` or
  `mcpServers`.
- **Storage.** Browsers partition a framed origin's storage by the top-level
  site, so an app embedded on your site has its own data, separate from the
  same app in appOS or on another site.
- **Your gateway is public.** Anyone can call `/api/ai`, not just the app.
  Rate-limit it, cap `maxOutputTokens` if you need to, and pick the model on
  the server.

## Who may embed

Any https page, or http on `localhost` or `127.0.0.1` (not `*.localhost`) while you build, in any browser, and any appOS app's page. There
is no list to join, and no page is trusted more than another, appOS included (the sandbox's frame policy): every page
may open, load, update (`stageApp`) and erase an app, and run one from a URL, for its own
copy only.

**Its own copy.** An app runs on an origin made for the page right around its frame:
`labelIn(id, the page's origin)`, 52 base32 characters, all of SHA-256 of `[id, origin]`. The sandbox checks it against the
origin the browser names for the page's messages (`event.origin`), never against anything the page says. So two pages
never share a copy, same-site ones included (two `localhost` ports, `a.example.com` and `b.example.com`), and a page
can't open or erase another's.

**With a salt.** `salt` (a secret of your page: 32 random bytes, `keepSalt()`) runs the app on
`labelInSalted(id, your origin, salt)` instead: still your page's alone, since the origin is checked too, but the label
no longer names the app or your page to anyone without the salt, the app included. appOS runs every app this way. Off
by default. The salt never reaches the app's origin: the boot page's fragment carries the app's key from it (HMAC-SHA-256 of
the app's id, keyed by the salt), which the app can read. The key tells the app only how to compute its own label; it
can't get the salt back, or another app's key. The label is two hashes, `chain = SHA-256(["appos:chain", your origin,
key])` and the label from `["appos:chained", chain, id]`, so the app can show `{ did, chain }` (the sandbox answers
`/__appos/proof` with them) and anyone can check it against the app's origin without learning your page: how an app
proves which app it is when it signs in to its developer's service. What still tells an
app who frames it:

- `location.ancestorOrigins`: Chromium and WebKit list every ancestor's origin, whatever the referrer policy (checked
  in Chromium 156 and WebKit 26 with a salt and `referrerpolicy="no-referrer"`, which appos-host sets on every frame).
  Firefox has no `ancestorOrigins`. Nothing a page sets hides it.
- `document.referrer` is the app's own boot page, never yours.
- Its own origin's label, without the salt, names nothing.

What appOS's sandbox server sees: the label, in the host name of every request for the sandbox's own files. The boot
page reads DID documents straight from the publisher, in the browser (so a did:web host must send
`Access-Control-Allow-Origin: *`), a bundle at a URL is read from its own host, and `stageApp` takes the bundle from
your page. With a salt, the label names neither the app nor your page; without one, anyone who knows the app and your
origin can compute it. An app from a URL takes no salt; its files are read from its server in the browser, never
through appOS (below).

**Where the boot page learns its parent.** From the parent's first message (`event.origin`) and whether it is the top
page; never from `document.referrer` or `location.ancestorOrigins`. An app's page then runs only in the frame its boot
page named with a token, or one the page its copy was opened for framed directly (a quick open; the sandbox reads
`ancestorOrigins` for that, so in Firefox it boots the long way instead). Anywhere else it stops before the app's
scripts run.

**Apps hosting apps.** An appOS app may use `<AppOSApp>` in its own page, at any depth. Nothing about it is special:
the app runs on `labelIn(id, the hosting app's origin)`, with its own storage. The page's `permissions`, `services` and
`onPermissionRequest` answer none of its asks then: its AI calls and permission asks go up as the host page's own, to
appOS (or the site on top), which asks the person and counts the spend. An app that sets its own
Content-Security-Policy must allow the sandbox origins in `frame-src`.

Why the page's identity doesn't need a list:

- **The page can't choose the code.** It only delivers bytes. The sandbox runs a signed bundle only if the DID's keys
  signed it, and an unsigned one only from a URL on the page's own origin.
- **The page reaches only its own copy.** The origin is bound to it, and browsers also partition a framed origin's
  storage by the top-level site.
- **What the page does see** is its own copy: the app's capability calls (prompts included), its console output, and
  what it renders. That is the shell's role.
- **What the app can do to its page**: post messages, which appos-host checks by origin and source and answers only for
  the services the page gave it. The frame has no `allow-top-navigation`, so it can't navigate the page. It can open
  popups (`allow-popups`), which run unsandboxed (`allow-popups-to-escape-sandbox`), and hand the person a file
  (`allow-downloads`), as in appOS.

Limits:

- Cookies an app sets with `SameSite=None` are not partitioned in Chrome while third-party cookies are on, so pages
  that share a copy share them: only pages with the same origin and salt. Apps should keep their data in storage, not
  cookies.
- Apps embedded before 0.0.14 ran on the app's own origin (`labelForId`). They start fresh on their new origin: nothing
  moves.

For appOS contributors, your own sandbox: deploy appOS's `workers/sandbox/` on a wildcard domain you control, add
it to `APP_HOST_SUFFIXES`, and pass `sandbox="https://{key}.apps.example.com"`.
`appos origin <did> --parent <your origin>` prints an app's origin for your page.
Locally, `pnpm sandbox` in a clone of appOS serves `http://{key}.localhost:10032`.

## Not supported yet

- Capabilities other than `ai` and `clipboard`: voice and the microphone, files,
  LiveWorkers, share links, cloud updates. Their calls get `unavailable` at once.
  The backend handle (`backend.fetch()`, `backend.token()`) works only with a
  broker ([Host tokens](#host-tokens-experimental)).
- Persisted permission answers: a "prompt" answer lasts for the page load.
- Unsigned bundles from another origin (sign them).
