# Next.js apps on appOS (v1)

> By adopting the web as the framework-defined infra for the backend, you have a Schelling point many people can agree on. Any other design leads to a lot of disagreement. With the web we have a Schelling point, and that's why this is the right shape of the technology.

An unchanged Next.js app builds into an appOS app, the way Vercel turns the same app into its own infrastructure. One source, two adapters: Vercel's adapter for Vercel, appOS's for a bundle.

```sh
pnpm appos pack examples/next-hello      # or sign / push / dev / publish
# what it runs:
NEXT_ADAPTER_PATH=packages/appos-host/dist/next.js next build   # writes .next/appos/
```

- `next dev`, `next build` and Vercel deploys stay as they are. The adapter is only set for the appOS build.
- Code: `packages/appos-host/src/next/` (`appos-host/next`). Example: `examples/next-hello`. Test: `tests/e2e/next.spec.ts`.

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
| Route handlers (`app/**/route.ts`) | One server module, `/_appos/server.js`: `export default { fetch }` with a router, `next/server` shimmed. |
| `fetch("/api/...")` from the page | The page shim (`/_appos/next.js`, first in `<head>`) sends it to that module instead of the network. |
| Dynamic RSC pages, server actions | Not in v1. The build warns. |
| Middleware / `proxy.ts` | Not in v1. Skipped with a warning. |
| `next/image` | Built unoptimized: files are served as they are. |
| `process.env` | Only `NEXT_PUBLIC_*`, inlined. The server module ships inside the bundle, so it can't hold secrets. |
| Storage | The app origin's own IndexedDB, Cache and OPFS, as in any appOS app. Shared state goes through actors (`appos-client`). |

- The server module runs in the app's sandboxed origin, in the page. It's a Web Actor's shape (a WinterTC fetch handler) without the actor yet.
- That keeps v1 free of sign-in and cloud work: AI comes from the shell, and nothing needs a server-side secret.

## AI: plain model strings

```ts
// app/api/chat/route.ts: the same file deploys to Vercel
const result = streamText({ model: "openai/gpt-5", messages });
```

- The AI SDK resolves a string model with `globalThis.AI_SDK_DEFAULT_PROVIDER ?? gateway` (ai 7, `getGlobalProvider`). On Vercel that's the Vercel AI Gateway.
- In appOS, the server module sets `AI_SDK_DEFAULT_PROVIDER` to appOS's provider: every language model is `apposModel(id)`.
- The shell serves those calls with the user's provider and key (Settings → AI & voice), and asks once per app. A site that embeds the app serves them with `aiGateway`. The app holds no key.
- The string is a hint. `anthropic/claude-*` picks that Claude model. Anything else goes to the shell's default model.
- `generateText` works too: `apposModel` collects the stream for `doGenerate`.
- Embedding, image and other model types aren't served yet. They throw with a clear message.

## Unsupported in v1

- Dynamic rendering: `cookies()`, `headers()`, uncached data at request time, and `dynamicParams` beyond the prerendered ones.
- Server actions. Middleware. ISR and revalidation. Draft mode. `next/og` and the image optimizer.
- Route handler imports from `next/headers` and `next/cache`. Node-only packages (`fs`, native modules). Server secrets.
- Pages Router API routes and `getServerSideProps`.

## Next steps

- Run the server module as a Web Actor in the cloud. That gives secrets, shared state and dynamic RSC. The cloud runs actors as Durable Object classes today, so it would also need to accept a default-export `fetch` handler, and an AI gateway the actor can reach.
- Render dynamic RSC pages in the server module by running Next's own page handlers in the actor.
- Run middleware in the page shim for its `fetch`es, and in the actor for navigations.
- Publish `appos-host` on npm, so `NEXT_ADAPTER_PATH=appos-host/next` works anywhere. Then offer the same adapter to other hosts.
