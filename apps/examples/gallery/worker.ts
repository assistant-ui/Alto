// The deployed gallery, a Cloudflare Worker: dist/ is served as static files, and this answers /api/<route> with the
// examples' route files, as gallery/server.ts does under vite. Built by `pnpm build:worker`.
import { apiRouteName, apiRoutes } from "../scripts/examples.ts";

type Route = Partial<Record<string, (request: Request) => Response | Promise<Response>>>;

const modules = import.meta.glob<Route>("../examples/*/*/host/api/*.ts", { eager: true });
const routes = apiRoutes(Object.keys(modules).map((k) => k.slice("../examples/".length)));

export default {
  async fetch(request: Request, env: { ASSETS: { fetch(request: Request): Promise<Response> } }): Promise<Response> {
    const file = routes.get(apiRouteName(new URL(request.url).pathname) ?? "");
    if (!file) return env.ASSETS.fetch(request);
    const handler = modules[`../examples/${file}`][request.method];
    return handler ? handler(request) : new Response(null, { status: 405 });
  },
};
