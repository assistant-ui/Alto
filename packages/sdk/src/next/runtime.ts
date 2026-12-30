// The server side of a Next.js app built for Alto: its route handlers
// behind one WinterTC module, `export default { fetch }`. The Alto cloud
// runs it as the app's server Worker; without a cloud the page runs it.
// The same file runs in both.
//
// Model strings ("openai/gpt-5") go through the AI SDK's stock gateway
// provider, as on Vercel. AI_GATEWAY_API_KEY is "alto" unless the app sets
// its own: requests to the Vercel gateway host with that key are answered
// by Alto's AI gateway (the cloud's outbound gateway, or the page through
// the service worker).
import { byPriority, compile } from "./routes.ts";
import { answer as answering } from "./request.ts";
import { NextRequest } from "./server.ts";
import { ALTO_GATEWAY_KEY } from "../../../protocol/src/ai-gateway.ts";

type Handler = (request: Request, context: { params: Promise<unknown> }) => unknown;
type RouteModule = Record<string, unknown>;
const decoded = (path: string) => {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
};

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/**
 * What a handler answers. redirect(), permanentRedirect() and notFound() from
 * next/navigation throw, and the error's digest says the answer:
 * `NEXT_REDIRECT;replace;<address>;307;`, where the address may hold a `;`, or
 * `NEXT_HTTP_ERROR_FALLBACK;404`. It is read as Next's route handlers read it
 * (handleHandlerError in its app-route module). Any other error is thrown on.
 */
async function answer(handler: Handler, request: Request, params: unknown): Promise<unknown> {
  try {
    return await answering(request, async () => handler(new NextRequest(request), { params: Promise.resolve(params) }));
  } catch (error) {
    const digest = typeof error === "object" && error && "digest" in error ? error.digest : undefined;
    const parts = typeof digest === "string" ? digest.split(";") : [];
    if (parts[0] === "NEXT_REDIRECT" && (parts[1] === "replace" || parts[1] === "push")) {
      const location = parts.slice(2, -2).join(";");
      const status = Number(parts.at(-2));
      // A form's POST, by the types Next looks for, gets a 303: the browser opens the address and doesn't post the form there too.
      const form = request.method === "POST" && /^(application\/x-www-form-urlencoded$|multipart\/form-data)/.test(request.headers.get("content-type") ?? "");
      if (location && [303, 307, 308].includes(status)) return new Response(null, { status: form ? 303 : status, headers: { location } });
    } else if (parts[0] === "NEXT_HTTP_ERROR_FALLBACK") {
      const status = Number(parts[1]);
      if ([401, 403, 404].includes(status)) return new Response(null, { status });
    }
    throw error;
  }
}

/**
 * `load` imports a route's module. It runs on the route's first request, after
 * that request's secrets are in process.env, so a module's top-level reads see
 * them. A module that fails to load answers 500 on each request to its route.
 */
export function serve(table: { pathname: string; load: () => Promise<RouteModule>; only?: string[] }[]) {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  g.process ??= {};
  // In place: a host's own process.env (Node's, where the app runs on one) stays the object it is.
  g.process.env ??= {};
  g.process.env.AI_GATEWAY_API_KEY ??= ALTO_GATEWAY_KEY;
  // The first match answers, so the most specific route goes first, as in Next.
  const routes = [...table].sort((a, b) => byPriority(a.pathname, b.pathname)).map((r) => ({ match: compile(r.pathname), load: r.load, only: r.only && new Set(r.only), mod: undefined as Promise<RouteModule> | undefined }));

  return {
    /** `secrets`: the cloud's env for this app (its server secrets); empty in the page. */
    async fetch(request: Request, secrets?: Record<string, unknown>): Promise<Response> {
      if (secrets) {
        for (const [k, v] of Object.entries(secrets)) if (typeof v === "string") g.process!.env![k] = v;
      }
      const path = new URL(request.url).pathname;
      for (const route of routes) {
        const params = route.match(path);
        if (!params) continue;
        // A closed route (dynamicParams = false) answers only the params it generated; the rest are files or 404.
        // Next lists their paths without the slash a request's path may end in.
        const listed = path.replace(/([^/])\/$/, "$1");
        if (route.only && !route.only.has(listed) && !route.only.has(decoded(listed))) return new Response("Not Found", { status: 404 });
        let mod: RouteModule;
        try {
          mod = await (route.mod ??= route.load());
        } catch (error) {
          console.error(error);
          return new Response("Internal Server Error", { status: 500 });
        }
        const method = request.method.toUpperCase();
        const handler = (mod[method] ?? (method === "HEAD" ? mod.GET : undefined)) as Handler | undefined;
        const allow = METHODS.filter((m) => typeof mod[m] === "function").join(", ");
        if (typeof handler !== "function") {
          if (method === "OPTIONS") return new Response(null, { status: 204, headers: { allow } });
          return new Response(null, { status: 405, headers: { allow } });
        }
        try {
          const response = await answer(handler, request, params);
          if (response instanceof Response) return response;
          console.error(`The ${method} handler for ${path} returned no Response.`);
        } catch (error) {
          console.error(error);
        }
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response("Not Found", { status: 404 });
    },
  };
}
