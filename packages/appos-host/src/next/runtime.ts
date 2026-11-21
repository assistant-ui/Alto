// The server side of a Next.js app built for appOS: its route handlers
// behind one WinterTC-style module, `export default { fetch }`, which the
// page shim (page.ts) calls. It runs in the app's own sandboxed origin.
//
// Model strings ("openai/gpt-5") resolve through the AI SDK's default
// provider. On Vercel that is the AI Gateway; here it is appOS's: every
// language model is apposModel(id), which the shell serves with the
// provider and key the user set up. The app holds no key.
import { apposModel } from "../../../appos-client/src/ai-sdk.ts";
import { compile } from "./routes.ts";
import { NextRequest } from "./server.ts";

type Handler = (request: Request, context: { params: Promise<unknown> }) => unknown;
type RouteModule = Record<string, unknown>;

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/** The AI SDK's default provider, served by appOS. */
export function apposProvider() {
  const only = (kind: string) => (id: string) => {
    throw new Error(`appOS serves language models only, not the ${kind} model "${id}".`);
  };
  return {
    specificationVersion: "v4" as const,
    // "anthropic/claude-…" names the shell's own models; others are a hint
    // the shell maps to its default.
    languageModel: (id: string) => apposModel(id.replace(/^anthropic\//, "")),
    embeddingModel: only("embedding"),
    imageModel: only("image"),
  };
}

export function serve(table: { pathname: string; mod: RouteModule }[], env: Record<string, string> = {}) {
  const g = globalThis as { process?: { env?: Record<string, string> }; AI_SDK_DEFAULT_PROVIDER?: unknown };
  g.process ??= {};
  g.process.env = { ...g.process.env, ...env };
  g.AI_SDK_DEFAULT_PROVIDER ??= apposProvider();
  const routes = table.map((r) => ({ match: compile(r.pathname), mod: r.mod }));

  return {
    async fetch(request: Request): Promise<Response> {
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
