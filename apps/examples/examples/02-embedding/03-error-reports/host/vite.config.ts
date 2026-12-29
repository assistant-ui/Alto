import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { defineConfig, type Connect, type Plugin } from "vite";

type Route = Partial<Record<string, (request: Request) => Response | Promise<Response>>>;

// The site's page. `npm run build:app` first builds the app in ../app and copies its bundle into public/apps/, which
// this serves.
export default defineConfig({
  plugins: [react(), api()],
});

// The backend: api/<route>.ts answers /api/<route> through the function named for the request's method, which takes a
// Request and returns a Response, as a Next.js route handler or a Worker does. `vite` and `vite preview` serve it here;
// in production, any server that speaks Request and Response does.
function api(): Plugin {
  const file = (name: string) => resolve(import.meta.dirname, "api", `${name}.ts`);
  const routes = (load: (path: string) => Promise<Route>): Connect.NextHandleFunction => {
    return (req, res, next) => {
      const name = /^\/api\/([a-z0-9-]+)(\?|$)/.exec(req.url ?? "")?.[1];
      if (!name || !existsSync(file(name))) return next();
      load(file(name))
        .then(async (route) => {
          const handler = route[req.method ?? "GET"];
          await send(res, handler ? await handler(toRequest(req, res)) : new Response(null, { status: 405 }));
        })
        .catch(next);
    };
  };
  return {
    name: "api",
    configureServer: (server) => void server.middlewares.use(routes((path) => server.ssrLoadModule(path))),
    configurePreviewServer: (server) => void server.middlewares.use(routes((path) => import(pathToFileURL(path).href))),
  };
}

/** Node's request as a fetch Request, aborted when the client goes away. */
function toRequest(req: IncomingMessage, res: ServerResponse): Request {
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])),
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    duplex: hasBody ? "half" : undefined,
    signal: abort.signal,
  };
  return new Request(new URL(req.url ?? "/", `http://${req.headers.host}`), init);
}

/** A fetch Response to Node's response, streamed. */
async function send(res: ServerResponse, response: Response) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  for await (const chunk of response.body ?? []) res.write(chunk);
  res.end();
}
