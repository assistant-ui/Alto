# Package a Next.js app

Start with a page you can prerender. Add a route handler if the page needs a request at runtime. Alto’s Next.js adapter can put both into one bundle. **Route handlers are experimental.** Try the actual bundle before relying on an existing project’s server behavior.

**Download project** gives you the complete temperature converter below. With Node.js 22.18 or later, run `npm install` and `npm run build` in its folder. [Test the route](#test-the-route) both on localhost and inside the bundle.

## Add the adapter

Use Next.js 16.2 or later with the App Router. In an existing project, install the SDK. If you want a fresh example, [make a small project](#start-from-an-empty-folder) first.

```sh
npm install @alto-os/sdk
```

Wrap your existing configuration in `withAlto`. For a new `next.config.mjs`, this is enough.

```js next.config.mjs
import { withAlto } from "@alto-os/sdk/next";

export default withAlto({ reactStrictMode: true });
```

Run `npm run build` with a build script of `next build`. Look for `dist/app.wbn` and the unpacked files in `.next/alto/`. Your normal Next.js build is still there. `next dev` continues to run your site as usual.

If you just need one build, install the SDK and run `alto pack . --out dist/app.wbn` with the [Alto CLI](01-cli.md). That command selects the adapter for you and uses a separate build directory under `.next/cache/alto/`.

## Start from an empty folder

Skip this step if you have a project. With Node.js 22.18 or later and npm, start in an empty directory.

```sh
npm init -y
npm pkg set type=module scripts.build="next build" scripts.dev="next dev"
npm install next@16.5.3 react react-dom @alto-os/sdk
mkdir -p app/api/temperature
```

Save the `next.config.mjs` above. Create `app/layout.jsx`.

```jsx app/layout.jsx
export default function Layout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
```

## Try a route handler

Here’s a small check you can add to a disposable Next.js project. It makes one request to the app’s own URL and needs no outside services or credentials. Use your project’s `app` or `src/app` folder.

Create `app/api/temperature/route.js`.

```js app/api/temperature/route.js
export function GET(request) {
  const raw = new URL(request.url).searchParams.get("celsius");
  const celsius = Number(raw);
  if (!raw?.trim() || !Number.isFinite(celsius)) {
    return Response.json({ error: "Enter a number" }, { status: 400 });
  }
  return Response.json({ fahrenheit: celsius * 1.8 + 32 });
}
```

In `app/page.jsx`, render a button that calls it. Use the existing page filename if you have one.

```jsx app/page.jsx
"use client";

import { useState } from "react";

export default function Page() {
  const [answer, setAnswer] = useState("");

  async function convert() {
    setAnswer("Checking…");
    try {
      const response = await fetch("/api/temperature?celsius=20");
      if (!response.ok) {
        const json = response.headers.get("content-type")?.includes("application/json");
        const reason = json ? (await response.json()).message : await response.text();
        throw new Error(reason || "HTTP " + response.status);
      }
      const { fahrenheit } = await response.json();
      setAnswer(fahrenheit + " °F");
    } catch (error) {
      setAnswer("Could not convert. " + error.message);
    }
  }

  return (
    <main>
      <h1>Temperature</h1>
      <button onClick={convert}>Convert 20 °C</button>
      <p role="status">{answer}</p>
    </main>
  );
}
```

## Test the route

Run `npm run build`. The adapter packs the handler in `_alto/server.js` and declares `/api/temperature` in the manifest.

1. Start with `npm run dev`. In the browser, click **Convert 20 °C**. Expect **68 °F**. Stop the server.
2. Test the **bundle** without an account. Follow [Embed an app](../03-embed-an-app.md), copying `dist/app.wbn` into the site at `public/hello.wbn` in place of the counter. Change the frame title to *Temperature*. Run the site and try the button again. You should get the same answer.
3. To try it inside Alto, run `alto dev .` from the Next.js project. Sign in to Alto on the site that opens the preview, then press the button. The page loads from your machine. The handler needs access to a host that runs app servers.

## What runs where

- **Pages and assets.** Prerendered pages, React Server Component payloads and static assets ship in the bundle. Treat everything the build produces, including backend code, as public. With `output: "export"`, the bundle holds the files of `out/`. To use dynamic route handlers, leave out `output: "export"`.
- **Paths built ahead.** Alto has only the paths of a page like `app/post/[slug]` that Next built: those from `generateStaticParams`, or from `getStaticPaths` in `pages/`. A link to any other opens the app’s start page. The build names each page whose other paths Next would build on request. For a complete list, return `fallback: false` in `pages/` or set `dynamicParams = false` in `app/`. With `cacheComponents`, Next disallows `dynamicParams`, so the build still names the App Router page even when the list is complete. Give every path in `generateStaticParams`, or show the rest on a static page that reads the query string in the browser.
- **Revalidation.** The build names the pages that Next.js would refresh over time. That includes App Router pages with `export const revalidate = 60`, Pages Router pages whose `getStaticProps` returns `revalidate: 60`, and pages with a default interval from `"use cache"`. With `getStaticPaths`, the warning names the page once if any built path revalidates. `fallback: true` alone doesn’t trigger the warning. Each page stays as built until the next app update. Calling `revalidatePath` or `revalidateTag` in a route handler has no effect either.
- **Prerendered route handlers.** Alto serves a prerendered `GET` response with status 200 as a bundle file. It stays unchanged until the next app update. The build lists handlers with timed revalidation separately. For changing data, have a client component fetch from a dynamic route handler, as in the temperature converter above. Replace `dynamic = "force-static"` with `dynamic = "force-dynamic"`. With `cacheComponents`, import `connection` from `next/server` and call `await connection()` inside `GET` instead.
- **Metadata routes.** Alto can only serve static metadata files. For example, with `export const revalidate = 3600` in `app/sitemap.js`, the build lists `/sitemap.xml` separately. The file stays as built until the next app update.
- **Dynamic route handlers.** The sandbox routes matching requests to the app’s server module. Alto’s shell asks its cloud to run it. On a site using `@alto-os/shell` the handler runs in the browser. Check access on the host for private operations. When a handler redirects, the page can read the address it ends at, so never put a secret there that the page mustn’t have.
- **Next’s modules in a handler.** `next/server`, `next/headers`, `next/cache` and `next/navigation` work. Alto sends an app’s server no cookies and keeps none from it. The build warns once per route or helper file that uses `request.cookies` or `response.cookies` from `next/server` or `cookies()` from `next/headers`. It checks the server bundle’s source files, including routes like `app/api/public/route.ts`, workspace helpers outside the app folder and files that import `NextRequest` only as a type. It skips build output, `node_modules` and Alto’s own SDK. A string like `"request.cookies"` in a file that imports `next/server` can also trigger the warning. `headers()` reads the request being answered. `cookies()` starts empty, and a cookie you set there lasts only for that request. In Alto’s cloud each request has its own context, as in Next. Where the handlers run in the browser, they answer one at a time once one imports `next/headers`: each waits until the one before it has returned its Response. There, call both before the handler returns. Later, in a stream or in `after()`, they throw or read the request of a handler that runs at that moment. Don’t call them in a stream’s `pull()` or `cancel()`, in the cloud either: those run for the stream’s reader, without the request, and they throw. Read them in the handler and use the values in the stream. A handler that imports `next/og` stops the build. Have Next make the picture at build time instead, with a static `opengraph-image` file. Without `cacheComponents`, you can also prerender a GET route with `export const dynamic = "force-static"`. For a route with parameters, also supply `generateStaticParams` and set `dynamicParams = false`. The build names any other `next/*` module a handler imports, with its routes: it is untried there.
- **401 and 403 responses.** Set `experimental.authInterrupts` to `true` in `next.config` and rebuild. A route handler then answers 401 when it calls `unauthorized()` from `next/navigation` and 403 when it calls `forbidden()`. With the setting off or omitted, either call results in a 500.
- **Work after the response.** Give it to `after()` from `next/server`. In Alto’s cloud a function starts once the response is over, also when the handler answers with a stream, redirects or throws. It then has up to 30 seconds, and longer work is cut off. If the handler sets a `Content-Length`, the function starts as soon as the handler has returned. If you call `after()` once the handler has returned, in its stream for example, the function starts at once. Where the handlers run in the browser, a function always starts at once, so don’t read a value in it that is set later. There the work runs while the page is open and stops when the page closes or reloads. An error in it goes to the app’s log and doesn’t change the response. Work that must finish belongs in [a file backend](../07-app-development/03-live-files.md).
- **Data.** A handler’s in-memory variables can disappear or vary between requests. Use [a file backend](../07-app-development/03-live-files.md) for shared state that must persist.
- **Secrets.** Don’t include credentials in `NEXT_PUBLIC_*`, the Next config, page output or files in `public/`. The adapter can report possible leaks but can’t prove a bundle is safe. [Review server configuration](../07-app-development/06-backends.md) before publishing.

## What to check before porting a site

A bundle doesn’t run a full Next.js server. Check the build warnings for dynamically rendered or partly prerendered pages, server actions, revalidation, middleware, and `redirects`, `rewrites` and `headers` in the Next config. Move request-time work into a supported route handler, replace server actions with explicit requests, and plan for unoptimized images. Don’t rely on cookies: a request to a route handler carries none, and one that a handler sets isn’t kept. Test packages that expect Node APIs in the actual runtime.

If your goal is to put someone else’s Alto app inside a Next.js page, use [the embedding guide](../03-embed-an-app.md) in a client component. Your site can keep its existing build.
