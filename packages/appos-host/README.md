# appos-host

Embed an appOS app in your website. Your page becomes the app's shell: it
loads the app's bundle, runs it in appOS's sandbox on the app's own origin,
answers the app's capability calls with services you provide, and sets the
default permissions. The app needs no changes. It calls `appos.ai` (or
`apposModel()` from `appos-client/ai-sdk`) exactly as it does inside appOS.

```tsx
import { AppOSApp, aiGateway } from "appos-host";

<AppOSApp
  src="/apps/article-assistant.wbn"
  services={{ ai: aiGateway({ url: "/api/ai" }) }}
  permissions={{ ai: "granted" }}
  style={{ height: 600 }}
/>;
```

Your backend's end of `aiGateway` (any runtime with `Request`/`Response`):

```ts
import { aiResponse, aiErrorResponse } from "appos-host/server";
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
  own site, https (or http on localhost). Its identity is that URL (without
  query or fragment): the origin is `{hash of the URL}.apps.auiusercontent.com`,
  as appOS does for apps opened from a URL. Trust is your HTTPS: **whoever
  controls that URL controls the app**, and the sandbox only accepts the
  bundle from a page on the same origin. Moving the file to a new URL makes
  it a new app, with new, empty storage. Use this for a site's own examples;
  sign apps that others embed or that keep user data across moves.

Pack a built app in your site's build:

```ts
import { pack } from "appos-host/pack";

const { out, hash } = await pack({ dir: "examples/assistant/dist", out: "public/apps/assistant.wbn" });
// "[hash]" in `out` becomes the first 12 hex digits of the SHA-256: assistant.[hash].wbn
```

or from a shell: `appos pack examples/assistant --out public/apps/assistant.wbn`
(it runs the folder's `build` script first, like `appos sign`; `--no-build`
skips it). A content-hashed name gives the app a new identity, and new
storage, on every change; use a stable name if the app keeps data.

## Why this name and shape

- `appos-host` sits next to `appos-client`: the client is what an app
  imports, the host is what a website that runs apps imports.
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
| `sandbox` | origin template with `{key}`; default `https://{key}.apps.auiusercontent.com` |
| `onPermissionRequest` | `({ capability, app }) => boolean \| Promise<boolean>`; replaces the built-in dialog |
| `onVerified`, `onLoad`, `onError`, `onLog` | progress, the app's console |
| `className`, `style`, `title` | the wrapper and the frame |

Without React: `embedApp(iframe, options)` returns `{ update(options), destroy() }`.

`AiService = ({ options, model, signal }) => AsyncIterable<part> | ReadableStream<part>`.
`options` are AI SDK `LanguageModelV4` call options, already filtered;
`model` is the app's hint. Throw `new AiError(code, message)` to fail a call
with a code the app sees (`rate-limited`, `denied`, `unavailable`, …).

### "Set up AI" is the host's job

Inside appOS, a call with no provider fails with `not-configured` and the
shell offers Settings. An embed has no settings: the host decides which
model serves its apps, so the service is either there or not. A host with no
AI leaves out `services.ai` (the app sees `unavailable`). `aiGateway` and
`aiResponse` never answer `not-configured`; a gateway without a key should
fail at startup, or answer `unavailable`.

## Security model

- **Origin isolation.** The app runs on its own origin,
  `{key}.apps.auiusercontent.com`, where `key` is the hash of the app's DID,
  in an iframe with `allow-scripts allow-same-origin allow-forms
  allow-popups`. The host's page and the app can't read each other's DOM,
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
  sending page's own origin (https, or http on localhost) and only on the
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

## Third-party hosts

The sandbox only boots apps for parent origins on its list
(`ALLOWED_PARENTS` in `sandbox/src/config.ts`, also its `frame-ancestors`).
Today that means:

- **Hosted sandbox:** add your origin to that list (a PR to appOS). The
  example host (`aui-with-appos/host`) is on it.
- **Your own sandbox:** deploy `sandbox/` on a wildcard domain you control,
  with your origins in `VITE_APPOS_TEST_PARENTS` at build time and your
  domain in `APP_HOST_SUFFIXES`, and pass `sandbox="https://{key}.apps.example.com"`.
- **Locally:** `pnpm sandbox` in appOS serves `http://{key}.localhost:10032`.

Opening the hosted sandbox to any parent is the next decision: the list is
not what protects an app's data (signatures and storage partitioning are),
but it is what stops any site from framing any app.

## Not supported yet

- Capabilities other than `ai`: voice and the microphone, files, the
  backend handle and actors, share links, cloud updates. Their calls get
  `unavailable` at once.
- Persisted permission answers: a "prompt" answer lasts for the page load.
- Updates and key rotation: a bundle signed by new keys for the same DID
  fails with `keys-changed` (appOS offers a takeover; the embed doesn't).
- Apps served file by file from a URL (`appos:remote`); unsigned bundles
  from another origin (sign them).
- Published packages: until then, depend on it with `link:` to
  `packages/appos-host` in an appOS checkout.
