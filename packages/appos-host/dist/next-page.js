import { t as compile } from "./chunks/routes.js";
// packages/appos-host/src/next/page.ts
function install(routes) {
	const matchers = routes.map(compile);
	const original = window.fetch.bind(window);
	let server;
	const serverUrl = "/_appos/server.js";
	window.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input), location.href);
		if (url.origin !== location.origin) return original(input, init);
		if (matchers.some((m) => m(url.pathname))) {
			server ??= import(serverUrl).then((m) => m.default);
			return (await server).fetch(new Request(input, init));
		}
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : void 0));
		const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
		if (headers.get("rsc") === "1" && method === "GET") {
			const base = url.pathname === "/" ? "/index" : url.pathname.replace(/\/$/, "");
			const segment = headers.get("next-router-segment-prefetch");
			const res = await original(segment ? `${base}.segments${segment}.segment.rsc` : `${base}.rsc`);
			if (!res.ok) return res;
			return new Response(res.body, {
				status: 200,
				headers: { "content-type": "text/x-component" }
			});
		}
		return original(input, init);
	};
}
export { install };
