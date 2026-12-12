# Next.js apps on appOS

> By adopting the web as the framework-defined infra for the backend, you have a Schelling point many people can agree on. Any other design leads to a lot of disagreement. With the web we have a Schelling point, and that's why this is the right shape of the technology.

An unchanged Next.js app builds into an appOS app, the way Vercel turns the same app into its own infrastructure. One source, two adapters: Vercel's adapter for Vercel, appOS's for a bundle.

```ts
// next.config.ts: every `next build` also packs the app
import { withAppOS } from "@assistant-ui/appos/next";
export default withAppOS({ reactStrictMode: true }, { out: "dist/app.wbn" }); // out and manifest are optional
```

```sh
pnpm appos pack examples/next-hello      # or sign / push / dev / publish, for an app without withAppOS
# what it runs:
pnpm client:build                                                # the adapter, from its source
NEXT_ADAPTER_PATH=packages/appos-client/dist/next.js next build # writes .next/appos/ and packs it
```

- `withAppOS(nextConfig, { out?, manifest? })` sets next.config's `adapterPath` to the adapter. `next dev` stays as it is: the adapter only acts in `next build`. A `NEXT_ADAPTER_PATH` in the environment wins (a deploy platform's adapter, or `appos pack`'s), so withAppOS then leaves `adapterPath` alone.
- After writing `.next/appos/`, the adapter packs it into an unsigned `.wbn`, as `appos()` packs a Vite build: `dist/app.wbn` in the app's folder (the only file there), or `out`, relative to that folder (`[hash]` works as in `pack()`). `manifest: false` is `appos()`'s option: no manifest is written or linked, and the build fails when the pages link none. `appos pack` packs into `.next/app.wbn` (it sets the internal `APPOS_OUT`, which wins over `out`).
- The adapter bundles with esbuild-wasm, a dependency of `@assistant-ui/appos`: esbuild's WebAssembly build, which has no install script, so pnpm 10+ has nothing to approve (native esbuild's postinstall stops `pnpm add` until it is approved). A site that only embeds apps uses `@assistant-ui/appos-host`, which has neither.
- Code: `packages/appos-client/src/next/` (`@assistant-ui/appos/next`), the sandbox's service worker (`sandbox/src/sw.ts`), the cloud's `cloud/ai.ts` and `cloud/secrets.ts`. Example: `examples/next-hello`.

## Adapter, not post-processing

- Next 16.2 made the build adapter API stable (`adapterPath`, or `NEXT_ADAPTER_PATH` with no config change). We use it: `withAppOS` sets the first, `appos pack` the second.
- `onBuildComplete` lists every output by type, with its file and pathname. Scraping `.next/` instead would depend on file layouts that change between versions.
- `modifyConfig` only sets `images.unoptimized` for the appOS build.
- Route handlers are bundled from their source with esbuild, not from Next's compiled output. Next compiles them for Node, with its server runtime bundled in. Their source already takes a web `Request` and returns a `Response`.
- So the bundle skips Next's webpack and Turbopack loaders. The one that changes what a route means, assistant-ui's `"use generative"` compiler (`withAui`), runs as an esbuild plugin instead: toolkits are compiled for the server with the app's own compiler, the one its `@assistant-ui/next` brings, as `next build` does. An app with no `@assistant-ui/next` compiles nothing, as `next build` without `withAui`.
- Other next.config transforms don't apply to route handlers. The build warns of these by name: `experimental.swcPlugins` and `compiler` transforms; in a Turbopack build, `turbopack.rules` loaders and `turbopack.resolveAlias` entries; in a webpack build, the rules, `resolve.alias` entries and plugins `webpack()` adds when called on an empty config, with a `use` function named "a use function". A `webpack()` that throws there is reported as a whole, not loader by loader. Changes `webpack()` makes to Next's own rules aren't reported.

## How each output maps

| Next.js | appOS bundle |
|---|---|
| Static and client pages (prerendered HTML, `/_next/static`) | Bundle files. `/a` is `/a/index.html`, also served at `/a`. |
| RSC payloads (`.rsc`, `.segments/`) | Bundle files. The page shim answers the router's `rsc: 1` fetches with them, so client navigation works. |
| `public/`, static metadata routes (`app/manifest.ts`, icons) | Bundle files, `public/` as is. The manifest the pages link (`<link rel="manifest">`, which `app/manifest.ts` makes Next add) names the app in appOS; pages that link none get a link to `public/manifest.webmanifest` or `manifest.json`, else to a `manifest.webmanifest` the adapter writes, named for the page's `<title>` or `package.json`'s `name`. A public file at a URL Next also builds wins, as in `next start`, whether Next builds a static file there (`public/robots.txt` and `app/robots.js`) or a route handler, dynamic ones included (`public/feed.xml` and `app/feed.xml/route.js`), and the build names it. A page's own file (`/about/index.html`, `/404.html`) wins over a public file at that path, and `/_appos/` is appOS's, in any letter case. A link to a path that doesn't exist is left out, as `next start` skips it. The build names each public file it leaves out. |
| Route handlers (`app/**/route.ts`) | One server module, `/_appos/server.js`: `export default { fetch }` with a router, `next/server` shimmed. The manifest declares it: `appos.server: { main, routes }`. |
| `fetch("/api/...")` from the page | The sandbox's service worker sends it to the page shim (`/_appos/next.js`, first in `<head>`), which sends it to the app's server Worker through the backend handle, or runs the module itself. |
| Dynamic RSC pages, server actions | Not yet. The build warns. |
| Middleware / `proxy.ts` | Not yet. Skipped with a warning. |
| `next/image` | Built unoptimized: files are served as they are. |
| `process.env` | `NEXT_PUBLIC_*` and next.config's `env` are inlined where route handlers or their dependencies read `process.env.NAME` or `process.env["NAME"]`, as Next inlines them. Destructuring (`const { NAME } = process.env`) and computed keys (`process.env[name]`) aren't inlined: they read `process.env` at request time, which holds the server secrets. Server env (what the app's .env files hold but `NEXT_PUBLIC_*`) is never inlined in route handlers: "Server secrets". Every other next.config `env` value a route reads ships in `/_appos/server.js`: a value from the shell or CI at build time, from another file next.config loads (a monorepo root's .env), or built from a .env value (a URL with a .env password in it). Next inlines next.config `env` and `NEXT_PUBLIC_*` in client components and prerendered pages too, server env copies included, and writes in what `compiler.define` and `compiler.defineServer` define, and in a webpack build, a DefinePlugin or EnvironmentPlugin that `webpack()` adds. Every file of the bundle is public. The build names each next.config `env` key and each `compiler.define`, `compiler.defineServer` and EnvironmentPlugin value, whatever it holds, and each `NEXT_PUBLIC_*` name and DefinePlugin key whose value or code holds a .env value that could be a secret ("Server secrets"), whose value is in one of them, with the files. A DefinePlugin's code is read as written (`JSON.stringify(value)`, `"'" + value + "'"`). A DefinePlugin `runtimeValue`, and a `webpack()` that throws when called on an empty config, are named: their defines aren't read. It looks for the value's text, however the file escapes it, so a short value like `true` is named when any file holds that text. |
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
- **Loading:** each route's module loads on the route's first request. One that throws while loading answers 500 on each request to its route; the other routes still answer.
- **The service worker** hands every request for a declared route (any method, not navigations) to the page that made it, over a MessagePort, and streams the answer back. A GET or HEAD for a path the bundle has a file at gets the file, as in `next start`: a catch-all route (`app/[...path]/route.js`) leaves `public/` files and `/_next/static/` to the bundle. The Next.js client's `fetch` needs no change, and nothing patches `fetch` for routes.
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

- Server env is everything but `NEXT_PUBLIC_*` in the .env files `next build` loads, read with the app's own Next.js loader (`@next/env`), so `KEY: value` lines count too. `appos secrets` sends it (or `--env <file>`'s) to the cloud, where it becomes the server Worker's `env`, which the runtime copies into `process.env` on each request. The shell's value for a name the files hold wins, as in Next. A route's module loads on its first request, after that copy: reads at its top level and in its dependencies see the secrets.
- Server env is never inlined in route handlers, and the build lists its names. A next.config `env` key other than `NEXT_PUBLIC_*` that .env lists, or whose value equals a .env value under any name, is server env too: route handlers don't inline it, and the build names it with the .env key whose value it holds. A short value like `true` counts when .env also holds it. Add the key to .env, for `appos secrets` to set it, or give it a value of its own.
- A `NEXT_PUBLIC_*` name is inlined whatever it holds, as in Next.
- A page, metadata route (`sitemap.xml`) or `force-static` route handler that reads server env at build time is prerendered with the value in its output (HTML and RSC payload, a Pages Router page, `404.html`, the route's body), which ships in the bundle, and `public/` ships as is. The build looks for each .env value that could be a secret, 8 characters or more with at least one digit or symbol and not a bare URL origin, in every bundle file but the code Next and appOS write: Next's compiled code (`/_next/static/`, where the "is public" warning names what next.config's `env` and defines put; a value a loader or another plugin writes there isn't looked for) and appOS's own (`/_appos/`). It looks in `public/`'s scripts too. It names the value's key and files, and says to take the value out of the page, `public/` file or `force-static` route if it is secret. An ordinary value with a digit or a symbol is named too, such as an email address. A URL with userinfo, a path, a query, a fragment or any other character in its host is looked for (`postgres://user:pass@host/db`, a Slack webhook URL, `https://host/?token=...`, `sqlserver://localhost;user=sa;password=...`).
- A value of letters and spaces only (`production`, `localhost`, `Next Hello`, a passphrase of words), a value under 8 characters (`PORT=3000`, `DEBUG=true`) and a bare URL origin, `scheme://host[:port]` with at most a trailing `/` and a host of letters, digits, dots and hyphens or a bracketed IPv6 address (`https://myshop.com`, `http://localhost:3000`, `http://[::1]:3000`), aren't looked for: such a secret ships unnamed. To keep a secret out, read it in a route handler that runs at request time.
- Any other next.config `env` value a route reads ships in the public bundle, and the build names its key. To keep a secret out, a route reads its .env name and builds the value it needs from it there, not in next.config.
- An inlined read keeps its build value: a cloud secret of the same name doesn't replace it.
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
- Offer the same adapter to other hosts.
