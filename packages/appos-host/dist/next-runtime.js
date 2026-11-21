import { NextRequest } from "./next-server.js";
// packages/appos-host/src/next/routes.ts
function compile(pathname) {
	const names = [];
	let source = "";
	for (const seg of pathname.split("/").filter(Boolean)) {
		const optional = /^\[\[\.\.\.(.+)\]\]$/.exec(seg);
		const many = /^\[\.\.\.(.+)\]$/.exec(seg);
		const one = /^\[(.+)\]$/.exec(seg);
		if (optional) {
			names.push({
				name: optional[1],
				many: true
			});
			source += "(?:/(.*))?";
		} else if (many) {
			names.push({
				name: many[1],
				many: true
			});
			source += "/(.+)";
		} else if (one) {
			names.push({
				name: one[1],
				many: false
			});
			source += "/([^/]+)";
		} else source += "/" + seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	}
	const re = new RegExp(`^${source || "/"}/?$`);
	return (path) => {
		const m = re.exec(path);
		if (!m) return void 0;
		const params = {};
		names.forEach(({ name, many }, i) => {
			const v = m[i + 1];
			if (v === void 0) return;
			params[name] = many ? v.split("/").map(decodeURIComponent) : decodeURIComponent(v);
		});
		return params;
	};
}
// packages/appos-host/src/next/runtime.ts
var METHODS = [
	"GET",
	"HEAD",
	"POST",
	"PUT",
	"PATCH",
	"DELETE",
	"OPTIONS"
];
/** The AI_GATEWAY_API_KEY that sends the gateway provider to appOS (cloud/ai.ts). */
var APPOS_GATEWAY_KEY = "appos";
function serve(table, env = {}) {
	const g = globalThis;
	g.process ??= {};
	g.process.env = {
		AI_GATEWAY_API_KEY: APPOS_GATEWAY_KEY,
		...g.process.env,
		...env
	};
	const routes = table.map((r) => ({
		match: compile(r.pathname),
		mod: r.mod
	}));
	return { 
	/** `secrets`: the cloud's env for this app (its server secrets); none in the page. */
async fetch(request, secrets) {
		if (secrets) {
			for (const [k, v] of Object.entries(secrets)) if (typeof v === "string") g.process.env[k] = v;
		}
		const path = new URL(request.url).pathname;
		for (const { match, mod } of routes) {
			const params = match(path);
			if (!params) continue;
			const method = request.method.toUpperCase();
			const handler = mod[method] ?? (method === "HEAD" ? mod.GET : void 0);
			const allow = METHODS.filter((m) => typeof mod[m] === "function").join(", ");
			if (typeof handler !== "function") {
				if (method === "OPTIONS") return new Response(null, {
					status: 204,
					headers: { allow }
				});
				return new Response(null, {
					status: 405,
					headers: { allow }
				});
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
	} };
}
export { APPOS_GATEWAY_KEY, serve };
