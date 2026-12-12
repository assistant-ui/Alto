# @assistant-ui/appos-host (packages/appos-host)

Embed an appOS app in your website. Your page becomes the app's shell: it
loads the app's bundle, runs it in appOS's sandbox on the app's own origin,
answers the app's capability calls with services you provide, and sets the
default permissions. The app needs no changes. It calls `appos.LanguageModel` (or
`apposModel()` from `@assistant-ui/appos/ai-sdk`) exactly as it does inside appOS.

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

## Signed or unsigned

`src` takes either:

- **A signed `.swbn`** (`appos sign`), from any URL or as bytes. The app's
  identity is its DID; its keys decide what runs on its origin, wherever the
  bundle is served from.
- **An unsigned `.wbn`** (`appos pack`, or `pack()` below) at a URL on your
  own site, https (or http on localhost, *.localhost or 127.0.0.1). Its identity is that URL (without
  query or fragment): the origin is `{hash of the URL}.apps.auiusercontent.com`,
  as appOS does for apps opened from a URL. Trust is your HTTPS: **whoever
  controls that URL controls the app**, and the sandbox only accepts the
  bundle from a page on the same origin. Moving the file to a new URL makes
  it a new app, with new, empty storage. Use this for a site's own examples;
  sign apps that others embed or that keep user data across moves.

Make the bundle with the app side's build tools, `@assistant-ui/appos`:
`appos()` for Vite, its Next.js adapter, or `pack()` (packages/appos-client/GUIDE.md).

## Install

The host side of appOS, `@assistant-ui/appos-host` (until 0.0.5, part of
`@assistant-ui/appos`, which is now the app side). Not on npm yet under this
name:

```sh
pnpm add @assistant-ui/appos-host
```

It ships built: the bundle verification code it shares with appOS
(`src/lib`) is bundled into `dist/`. `pnpm host:build` writes it, and nothing
in git holds it.

## Why this name and shape

- `@assistant-ui/appos-host` sits next to `@assistant-ui/appos`: that one is
  what an app imports (its SDK and build tools), this one is what a website
  that runs apps imports.
- `<AppOSApp src>` reads like `<iframe src>` or `<video src>`: one element,
  one URL. Everything else is optional.
- `services` is keyed by capability (`ai`), the same names apps ask for
  and appOS grants. A capability with no service is unavailable to the app.
- `permissions` takes appOS's three states. `"granted"` and `"denied"`
  answer without asking; `"prompt"` (the default) asks the visitor once per
  page load, with a small built-in dialog over the frame, or your own
  `onPermissionRequest`.
- A service is a function from one call to a stream of parts, so it can be
  your backend (`aiGateway`), a model in the page, or a fake in tests.
  `aiGateway` streams NDJSON over `fetch`, because that is what every
  backend can serve.

## API

`<AppOSApp>` props (all of `EmbedOptions` except `src` changes live; `src`
or `sandbox` reloads the app):

| prop | |
| --- | --- |
| `src` | a `.swbn` (URL or bytes), or a `.wbn` URL on this site |
| `services` | `{ ai?: AiService }` |
| `permissions` | `{ ai?: "granted" \| "denied" \| "prompt" }` |
| `spendLimit` | the app's AI spend limit, US dollars per UTC day; default `5`, `null` for none; see [Spend limit](#spend-limit) |
| `colorScheme` | `"light" \| "dark" \| "system"` (default); see [Light and dark](#light-and-dark) |
| `sandbox` | origin template with `{key}`; default `https://{key}.apps.auiusercontent.com`, or in an appOS app's own page the sandbox it runs in |
| `onPermissionRequest` | `({ capability, app }) => boolean \| Promise<boolean>`; replaces the built-in dialog |
| `onVerified`, `onLoad`, `onError`, `onLog` | progress, the app's console |
| `forwardErrors` | a URL the app's error reports go to; see [Error reports](#error-reports) |
| `className`, `style`, `title` | the wrapper and the frame |

Without React: `embedApp(iframe, options)` returns `{ update(options), destroy() }`.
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
`null` for none, whole cents up to `10000`). It can change live.

- **Metered in the page, per visitor.** Each finished call's token usage
  times the model's list price (appOS's one price table,
  `src/lib/ai-spend.ts`), priced by the model the stream's
  `response-metadata` names, else the app's hint. A model the table doesn't
  know costs as much as the dearest one.
- **Kept in `localStorage`** on your site, per app id, so it holds across
  reloads in that browser. Where storage is blocked it lasts the page load.
  `spendStore` (`{ get(), set(value) }`, set once) keeps it elsewhere.
- **A call starts only while the app is under its limit**, so the last one
  can go over by what one call costs. Over it, the app gets `over-limit`:
  "This app reached its AI spend limit for today on this site ($5/day)."
- **Why the host's limit, not the visitor's appOS account:** an embed has
  no appOS sign-in, and your backend pays for the calls, so the limit is
  yours to set.
- **It stops a runaway app, not an attacker.** Anyone can call your
  gateway without the page; rate-limit and budget it on the server too.

### Error reports

Inside appOS, the shell files an app's errors where someone can see them.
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

- **Origin isolation.** The app runs on its own origin,
  `{key}.apps.auiusercontent.com`, where `key` is the hash of the app's DID,
  in an iframe with `allow-scripts allow-same-origin allow-forms
  allow-popups allow-downloads`. The host's page and the app can't read each other's DOM,
  storage or cookies. They talk only through `postMessage`, checked by
  origin and source on both sides.
- **Signatures.** For a `.swbn`, the host checks the integrity block and
  every signature before it boots anything (`loadBundle`), for early errors.
  The check that matters runs in the sandbox: the boot page verifies the
  signatures, that the DID's current keys signed it, that the DID hashes to
  the origin's label, and that the build is no older than what that origin
  ran. The service worker checks again before serving a byte. A host can
  only run what the app's key or publisher signed, on that app's origin.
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

Any https site, or http on `localhost` or `127.0.0.1` while you build, in
any browser. There is no list to join. The sandbox
knows two kinds of parent
(`sandbox/src/frame-policy.ts`):

- **appOS shells** (`ALLOWED_PARENTS` in `sandbox/src/config.ts`): the whole
  protocol, including updates, apps from a URL, erasing an origin and
  replacing an app whose keys changed.
- **Embedders**: any https origin, or http on `localhost`/`127.0.0.1` for
  dev. They may open and load a bundle (`appos:open`, `appos:load`,
  `appos:load-url`), move the app to a route (`appos:navigate`) and answer the app's capability calls,
  nothing else.
  The sandbox's `frame-ancestors` allows `https:` and local http for this.

The sandbox never reads `location.ancestorOrigins`, so this works the same in
every browser, Firefox included. The boot page learns its parent from the
parent's first message. An app's page then runs only in the frame its boot
page named with a token, or in one appOS opened itself as the top page.
Anywhere else it stops before the app's scripts run.

**Apps hosting apps.** An appOS app may use `<AppOSApp>` in its own page,
at any depth. When the host page is itself framed (an app's page in appOS,
or a site inside another site), the app runs on an origin of its own for
that page, not its usual one: its storage starts empty and belongs to that
page only, and the person's own copy of the app is never
touched. The page's `permissions`, `services` and `onPermissionRequest`
answer none of its asks then: its AI calls and permission asks go up as the
host page's own, to appOS (or the site on top), which asks the person and
counts the spend. An app that sets its own Content-Security-Policy must
allow the sandbox origins in `frame-src`. The threat model is
`sandbox/src/frame-policy.md`.

Why the parent's identity doesn't need a list:

- **The parent can't choose the code.** It only delivers bytes. The sandbox
  runs a signed bundle only on the origin of its DID and only if the DID's
  keys signed it, and an unsigned one only on the origin of a URL on the
  parent's own origin.
- **The parent can't reach anyone else's data.** Browsers partition a framed
  origin's storage, service workers included, by the top-level site. An
  embedder gets a fresh copy of the app with its own data, separate from
  the app in appOS or on any other site. A downgrade or erase only touches
  its own copy, and takeover and erase are shell-only anyway.
- **What the parent does see** is its own copy: the app's capability calls
  (prompts included), its console output, and what it renders. That is the
  shell's role.
- **What the app can do to its parent**: post messages, which @assistant-ui/appos
  checks by origin and source and answers only for the services the host
  gave it. The frame has no `allow-top-navigation`, so it can't navigate the
  page. It can open popups (`allow-popups`) and hand the person a file
  (`allow-downloads`), as in appOS.

The one dangerous chain is appOS on top with something else in between:
appOS → app A → app B, or appOS → app A → some site → app B. B would then
run on appOS's partition, with the user's real data, and A's side as its
shell. So:

- the sandbox's boot page learns its parent from the parent's first message
  (`event.origin`) and whether that parent is the top page; an app runs on
  its own origin only under a top page, and on an origin made for its parent
  under any other, so B inside A never touches appOS's B;
- every app page, even one served straight from the service worker, stops
  before its own scripts run unless it is in the frame its boot page named
  (or one appOS, as the top page, opened directly).

Limits of this choice:

- An embedder on the same site as an appOS shell shares its partition. The
  tailnet dev setup (`mac-mini.taile68139.ts.net:10031` and `:10090`),
  `localhost` ports and `127.0.0.1` ports are one site each, so dev embeds
  there share data with the dev appOS (on `:10031`, and nomOS on `:3200`). Production appOS and the sandbox are on their own sites.
- Cookies an app sets with `SameSite=None` are not partitioned in Chrome
  while third-party cookies are on, so they would be shared across
  embedders. Apps should keep their data in storage, not cookies.

Your own sandbox: deploy `sandbox/` on a wildcard domain you control, add
it to `APP_HOST_SUFFIXES`, and pass `sandbox="https://{key}.apps.example.com"`.
Locally, `pnpm sandbox` in appOS serves `http://{key}.localhost:10032`.

## Not supported yet

- Capabilities other than `ai`: voice and the microphone, files, the
  backend handle and LiveWorkers, share links, cloud updates. Their calls get
  `unavailable` at once.
- Persisted permission answers: a "prompt" answer lasts for the page load.
- Updates and key rotation: a bundle signed by new keys for the same DID
  fails with `keys-changed` (appOS offers a takeover; the embed doesn't).
- Apps served file by file from a URL (`appos:remote`); unsigned bundles
  from another origin (sign them).
