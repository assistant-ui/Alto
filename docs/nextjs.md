# Next.js apps on appOS

> By adopting the web as the framework-defined infra for the backend, you have a Schelling point many people can agree on. Any other design leads to a lot of disagreement. With the web we have a Schelling point, and that's why this is the right shape of the technology.

An unchanged Next.js app builds into an appOS app, the way Vercel turns the same app into its own infrastructure. One source, two adapters: Vercel's adapter for Vercel, appOS's for a bundle.

```sh
pnpm appos pack examples/next-hello      # or sign / push / dev / publish
# what it runs:
pnpm host:build                                                  # the adapter, from its source
NEXT_ADAPTER_PATH=packages/appos-host/dist/next.js next build   # writes .next/appos/
```

- `next dev`, `next build` and Vercel deploys stay as they are. The adapter is only set for the appOS build.
- Code: `packages/appos-host/src/next/` (`appos-host/next`), the sandbox's service worker (`sandbox/src/sw.ts`), the cloud's `cloud/ai.ts` and `cloud/secrets.ts`. Example: `examples/next-hello`.
- Tests: `tests/e2e/next.spec.ts` (no cloud: an embed), `tests/cloud/next.spec.ts` (signed in, through the cloud), `tests/cloud/api.spec.ts` ("an app server"), `tests/unit/next-cloud.test.ts`.

## Adapter, not post-processing

- Next 16.2 made the build adapter API stable (`adapterPath`, or `NEXT_ADAPTER_PATH` with no config change). We use it.
- `onBuildComplete` lists every output by type, with its file and pathname. Scraping `.next/` instead would depend on file layouts that change between versions.
- `modifyConfig` only sets `images.unoptimized` for the appOS build.
- Route handlers are bundled from their source with esbuild, not from Next's compiled output. Next compiles them for Node, with its server runtime bundled in. Their source already takes a web `Request` and returns a `Response`.

## How each output maps

| Next.js | appOS bundle |
|---|---|
| Static and client pages (prerendered HTML, `/_next/static`) | Bundle files. `/a` is `/a/index.html`, also served at `/a`. |
| RSC payloads (`.rsc`, `.segments/`) | Bundle files. The page shim answers the router's `rsc: 1` fetches with them, so client navigation works. |
| `public/`, static metadata routes (`app/manifest.ts`, icons) | Bundle files. `manifest.webmanifest` names the app in appOS. |
| Route handlers (`app/**/route.ts`) | One server module, `/_appos/server.js`: `export default { fetch }` with a router, `next/server` shimmed. The manifest declares it: `appos.server: { main, routes }`. |
| `fetch("/api/...")` from the page | The sandbox's service worker sends it to the page shim (`/_appos/next.js`, first in `<head>`), which sends it to the app's server Worker through the backend handle, or runs the module itself. |
| Dynamic RSC pages, server actions | Not yet. The build warns. |
| Middleware / `proxy.ts` | Not yet. Skipped with a warning. |
| `next/image` | Built unoptimized: files are served as they are. |
| `process.env` | `NEXT_PUBLIC_*` is inlined. Everything else is a server secret: in the cloud, never in the bundle (`appos secrets`). |
| Storage | The app origin's own IndexedDB, Cache and OPFS, as in any appOS app. Shared state goes through LiveWorkers (`appos-client`). |

## Route handlers: one server Worker per app

```
page: fetch("/api/chat")
  ▼ sandbox service worker (any method, routes from appos.server.routes)
page shim ── MessagePort ──▶ backend.fetch("/server/api/chat")  (appos-client)
  ▼ the shell adds the app token and the build the frame runs
dashboard /api/cloud/app/v1/server/api/chat ──▶ appos-cloud AppEntry
  ▼ Worker Loader: the bundle's /_appos/server.js, that build, env = the app's secrets
fetch(request, env) ── outbound ──▶ Gateway (the app's appos.network, plus appOS's AI gateway)
```

- **The server Worker** is stateless: one per app build and secrets revision (loader id `appos-server:<runtime>:<bundle hash>:<rev>`). It runs the build the client runs, so a client and its server never disagree. It is reached only through the backend handle, like LiveWorkers (docs/backend.md, "No fetch path to a backend").
- **Who:** signed-in assistant-ui users. The request carries `x-appos-user` (the verified user; the frame's own is dropped), no cookies and no `authorization`. Its URL is the app's origin with the route's path.
- **Limits:** 5 s CPU and 50 subrequests a request, 1 MB request bodies, a 4 MB module.
- **The service worker** hands every request for a declared route (any method, not navigations) to the page that made it, over a MessagePort, and streams the answer back. The Next.js client's `fetch` needs no change, and nothing patches `fetch` for routes.
- **Fallback: no cloud.** Signed out, outside appOS, or embedded by another site (appos-host), the page shim runs the same module in the page, in the app's origin. That is v1's mode. Server secrets aren't there.

## AI: plain model strings

```ts
// app/api/chat/route.ts: the same file deploys to Vercel
const result = streamText({ model: "openai/gpt-5", messages });
```

- The AI SDK resolves a string with its stock gateway provider, as on Vercel. appOS injects no provider.
- appOS's AI gateway speaks the Vercel AI Gateway protocol (`@ai-sdk/gateway` 4.x): `POST <base>/language-model` with `ai-language-model-id` and `ai-language-model-streaming`, the LanguageModelV4 call options as JSON, then SSE stream parts or the generate result. Errors are `{ error: { message, type } }`, so a spent budget is the provider's rate-limit error.
- **Routing.** `@ai-sdk/gateway` has no base-URL env var (only the `baseURL` option), so appOS answers its default host. The server module's `AI_GATEWAY_API_KEY` is `appos` (the runtime sets it unless the app sets its own). Requests to `ai-gateway.vercel.sh` with that key go to appOS:
  - in the cloud, the server Worker's outbound gateway (`Gateway` with `props.ai`) answers them itself, like a service binding;
  - in the page, the service worker hands them to the page shim, which serves them with `apposModel` (the shell's AI, or an embedding site's `aiGateway`).
- **The cloud gateway** serves each call with the calling user's own AI key, which they save in Settings (kept encrypted in their account, `cloud/ai-account.ts`). There is no shared key. The binding is the capability: it knows the app and the user, and the app holds no key. One server Worker loads per build, secrets revision and user, so its gateway knows whose call it is.
- **Per user, per app:**
  - Never asked: the call is refused ("The user hasn't allowed AI for this app yet") and the shell shows "<App> wants to use AI" with a spend limit.
  - Turned off: refused.
  - No key: refused with "Add your AI key in appOS Settings."; the shell offers Settings.
  - Over the app's daily spend limit ($5/day unless the user picked $1, $20, no limit or another amount): a rate-limit error naming the limit; the shell offers "Raise limit".
  - Spend is the call's token usage times the model's price (`src/lib/ai-spend.ts`, the one price table), per UTC day.
- **No call caps.** Every call runs on the user's own key, so appOS counts no calls per app or across apps: the spend limit is the only daily limit. One cap stays: at most 4,096 output tokens a call.
- **Telling the shell.** A refused call marks the server's response `x-appos-ai-refused: <why>` when the refusal came before the headers. A streamed response carries `x-appos-ai-since`, and the shell asks `GET /api/cloud/ai/refused` once the body ends. The shell strips both headers before the frame sees them, and the cloud drops any `x-appos-*` header the app set.
- **Models.** `anthropic/claude-*` picks that Claude model (`claude-sonnet-4.5` as `claude-sonnet-4-5`). Anything else is a hint: `claude-haiku-5-5` serves it. In the page, the shell decides, as before.
- Language models only. Embedding, image and the other model kinds answer `not_found`.
- An app with its own `AI_GATEWAY_API_KEY` secret talks to Vercel itself; it must list `ai-gateway.vercel.sh` in `appos.network`.

## Server secrets

```sh
appos secrets examples/my-app --key app.pem   # .env, .env.production, .env.local, .env.production.local
```

- Everything but `NEXT_PUBLIC_*` in those files (or `--env <file>`) goes to the cloud and becomes the server Worker's `env`, which the runtime copies into `process.env`. It never enters the bundle. The build lists the names it found.
- The upload is signed with the key that signs the app (`POST /api/cloud/secrets/<did>`, `cloud/secrets.ts`). The cloud checks the DID allows that key now, as for bundles. Each upload replaces all secrets; an older one is refused. No sign-in, no cookies.
- At most 64 names, 8 KB each. They are stored in the app's `AppStore`.

## Unsupported

- Dynamic rendering: `cookies()`, `headers()`, uncached data at request time, and `dynamicParams` beyond the prerendered ones.
- Server actions. Middleware. ISR and revalidation. Draft mode. `next/og` and the image optimizer.
- Route handler imports from `next/headers` and `next/cache`. Node-only packages (`fs`, native modules): the server Worker has no `nodejs_compat`.
- Pages Router API routes and `getServerSideProps`.
- Anonymous cloud use: signed-out people get the in-page mode, without secrets.
- Shared state in the server module: each request may land in another isolate. Use a LiveWorker.
- WebSockets to route handlers, and request bodies over 1 MB.

## Next steps

- Render dynamic RSC pages in the server module by running Next's own page handlers in the server Worker.
- Run middleware in the page shim for its `fetch`es, and in the server Worker for navigations.
- Publish `appos-host` on npm, so `NEXT_ADAPTER_PATH=appos-host/next` works anywhere. Then offer the same adapter to other hosts.
