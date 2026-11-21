// packages/appos-host/src/next/server.ts
var NextRequest = class extends Request {
	get nextUrl() {
		return new URL(this.url);
	}
	get cookies() {
		const jar = /* @__PURE__ */ new Map();
		for (const pair of (this.headers.get("cookie") ?? "").split(/;\s*/)) {
			const i = pair.indexOf("=");
			if (i > 0) jar.set(pair.slice(0, i), decodeURIComponent(pair.slice(i + 1)));
		}
		return {
			get: (name) => jar.has(name) ? {
				name,
				value: jar.get(name)
			} : void 0,
			getAll: () => [...jar].map(([name, value]) => ({
				name,
				value
			})),
			has: (name) => jar.has(name)
		};
	}
};
function unsupported(what) {
	throw new Error(`NextResponse.${what}() is middleware-only, and appOS doesn't run middleware yet.`);
}
var NextResponse = class NextResponse extends Response {
	static json(body, init) {
		return Response.json(body, init);
	}
	static redirect(url, init) {
		const status = typeof init === "number" ? init : init?.status ?? 307;
		return new NextResponse(null, {
			status,
			headers: { location: String(url) }
		});
	}
	static next() {
		return unsupported("next");
	}
	static rewrite() {
		return unsupported("rewrite");
	}
};
/** Runs `task` after the response, as Next's `after()` does. */
function after(task) {
	Promise.resolve().then(() => typeof task === "function" ? task() : task).catch((error) => console.error(error));
}
export { NextRequest, NextResponse, after };
