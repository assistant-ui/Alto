// The server side of a Next.js app built for appOS: its route handlers
// behind one WinterTC module, `export default { fetch }`. The appOS cloud
// runs it as the app's server Worker; without a cloud the page runs it
// (page.ts). The same file runs in both.
//
// Model strings ("openai/gpt-5") go through the AI SDK's stock gateway
// provider, as on Vercel. AI_GATEWAY_API_KEY is "appos" unless the app sets
// its own: requests to the Vercel gateway host with that key are answered
// by appOS's AI gateway (the cloud's outbound gateway, or the page through
// the service worker). docs/nextjs.md, "AI".
import { compile } from "./routes.ts";
import { NextRequest } from "./server.ts";

type Handler = (request: Request, context: { params: Promise<unknown> }) => unknown;
type RouteModule = Record<string, unknown>;

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/** The AI_GATEWAY_API_KEY that sends the gateway provider to appOS (cloud/ai.ts). */
export const APPOS_GATEWAY_KEY = "appos";

export function serve(table: { pathname: string; mod: RouteModule }[], env: Record<string, string> = {}) {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  g.process ??= {};
  g.process.env = { AI_GATEWAY_API_KEY: APPOS_GATEWAY_KEY, ...g.process.env, ...env };
  const routes = table.map((r) => ({ match: compile(r.pathname), mod: r.mod }));

  return {
    /** `secrets`: the cloud's env for this app (its server secrets); none in the page. */
    async fetch(request: Request, secrets?: Record<string, unknown>): Promise<Response> {
      if (secrets) {
        for (const [k, v] of Object.entries(secrets)) if (typeof v === "string") g.process!.env![k] = v;
      }
      const path = new URL(request.url).pathname;
      for (const { match, mod } of routes) {
        const params = match(path);
        if (!params) continue;
        const method = request.method.toUpperCase();
        const handler = (mod[method] ?? (method === "HEAD" ? mod.GET : undefined)) as Handler | undefined;
        const allow = METHODS.filter((m) => typeof mod[m] === "function").join(", ");
        if (typeof handler !== "function") {
          if (method === "OPTIONS") return new Response(null, { status: 204, headers: { allow } });
          return new Response(null, { status: 405, headers: { allow } });
        }
        try {
          const response = await handler(new NextRequest(request), { params: Promise.resolve(params) });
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
