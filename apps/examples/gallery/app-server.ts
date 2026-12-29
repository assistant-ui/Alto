// The gallery's server as an Alto app (`pnpm build:app`, alto({ server })): the examples' /api/<route> files, the
// same ones gallery/server.ts serves under vite. Alto runs it as the app's server,
// in its cloud or, without one, in the gallery's own page. Error reports (forwardErrors) need it. The AI route isn't
// reached from inside Alto: there, an embedded app's AI calls go up to Alto (@alto-os/shell).
import { apiRouteName, apiRoutes } from "../scripts/examples.ts";

type Route = Partial<Record<string, (request: Request) => Response | Promise<Response>>>;

const modules = import.meta.glob<Route>("../examples/*/*/host/api/*.ts");
const routes = apiRoutes(Object.keys(modules).map((k) => k.slice("../examples/".length)));

export default {
  async fetch(request: Request): Promise<Response> {
    const file = routes.get(apiRouteName(new URL(request.url).pathname) ?? "");
    if (!file) return new Response(null, { status: 404 });
    const handler = (await modules[`../examples/${file}`]())[request.method];
    return handler ? handler(request) : new Response(null, { status: 405 });
  },
};
