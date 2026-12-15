// Serves the examples' backends in `vite` and `vite preview`, as each example's host/vite.config.ts does for itself:
// examples/<area>/<nn>-<slug>/host/api/<route>.ts answers /api/<route>, through the function named for the request's
// method (GET, POST, …), which takes a Request and returns a Response.
import { existsSync, readdirSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import type { Connect, Plugin } from "vite";
import { apiRouteName, apiRoutes } from "../scripts/examples.ts";
import { listExamples } from "../scripts/list-examples.ts";

type Route = Partial<Record<string, (request: Request) => Response | Promise<Response>>>;

const examples = resolve(import.meta.dirname, "../examples");

/** Every example's route files, read again for each request, so a new one is served without a restart. */
function routes(): Map<string, string> {
  const files = listExamples(examples).flatMap(({ folder }) => {
    const api = resolve(examples, folder, "host/api");
    return existsSync(api) ? readdirSync(api).map((f) => `${folder}/host/api/${f}`) : [];
  });
  return apiRoutes(files);
}

function middleware(load: (file: string) => Promise<Route>): Connect.NextHandleFunction {
  return (req, res, next) => {
    const file = routes().get(apiRouteName(new URL(req.url ?? "/", "http://x").pathname) ?? "");
    if (!file) return next();
    load(resolve(examples, file))
      .then(async (route) => {
        const handler = route[req.method ?? "GET"];
        await send(res, handler ? await handler(toRequest(req, res)) : new Response(null, { status: 405 }));
      })
      .catch(next);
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

export function exampleRoutes(): Plugin {
  return {
    name: "example-routes",
    configureServer: (server) => void server.middlewares.use(middleware((file) => server.ssrLoadModule(file))),
    configurePreviewServer: (server) => void server.middlewares.use(middleware((file) => import(pathToFileURL(file).href))),
  };
}
