// The page side of a Next.js app built for appOS: a classic script the
// adapter puts first in every page's <head>. appOS serves the bundle's files
// (GET only), so this answers what a Next server would, inside the page:
// - requests to a route handler go to the app's server module, loaded on
//   first use (/_appos/server.js, `export default { fetch }`);
// - the router's RSC requests (header `rsc: 1`) get the prerendered
//   payloads, so client navigation works between static pages.
import { compile } from "./routes.ts";

type Server = { fetch(request: Request): Promise<Response> };

export function install(routes: string[]): void {
  const matchers = routes.map(compile);
  const original = window.fetch.bind(window);
  let server: Promise<Server> | undefined;
  const serverUrl = "/_appos/server.js";

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin) return original(input, init);
    if (matchers.some((m) => m(url.pathname))) {
      server ??= import(serverUrl).then((m: { default: Server }) => m.default);
      return (await server).fetch(new Request(input, init));
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (headers.get("rsc") === "1" && method === "GET") {
      const base = url.pathname === "/" ? "/index" : url.pathname.replace(/\/$/, "");
      const segment = headers.get("next-router-segment-prefetch");
      const res = await original(segment ? `${base}.segments${segment}.segment.rsc` : `${base}.rsc`);
      // Anything else makes the router fall back to a full page load.
      if (!res.ok) return res;
      return new Response(res.body, { status: 200, headers: { "content-type": "text/x-component" } });
    }
    return original(input, init);
  };
}
