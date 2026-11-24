// packages/appos-host/src/next/page.ts
var client = () => import("./chunks/src.js");
var aiSdk = () => import("./chunks/ai-sdk.js");
var GATEWAY_HOST = "ai-gateway.vercel.sh";
/** Platform answers that mean "no cloud here"; anything else is the app's own answer. */
var NO_CLOUD = /* @__PURE__ */ new Set([
	"signed-out",
	"unavailable",
	"sign-in-not-configured",
	"no-cloud",
	"no-shell"
]);
var SERVER_URL = "/_appos/server.js";
var server;
var local = () => server ??= import(SERVER_URL).then((m) => m.default);
/** Set once this page has no cloud at all (outside appOS, or an embed); signed out is checked again each time. */
var noCloud = false;
/** A route handler request: the app's server Worker in the cloud, else the module in this page. */
async function serverFetch(request, signal) {
	if (!noCloud) {
		const url = new URL(request.url);
		const body = request.method === "GET" || request.method === "HEAD" ? void 0 : await request.clone().arrayBuffer();
		const { CloudError, backend } = await client();
		try {
			const res = await backend.fetch(`/server${url.pathname}${url.search}`, {
				method: request.method,
				headers: request.headers,
				body,
				signal
			});
			const type = res.headers.get("content-type") ?? "";
			if (res.status < 400 || !type.includes("json")) return res;
			const code = (await res.clone().json().catch(() => null))?.error;
			if (typeof code !== "string" || !NO_CLOUD.has(code)) return res;
		} catch (e) {
			if (signal.aborted) throw e;
			if (!(e instanceof CloudError)) throw e;
			noCloud = true;
		}
	}
	return (await local()).fetch(request);
}
function gatewayError(status, type, message) {
	return Response.json({ error: {
		message,
		type
	} }, { status });
}
/** appOS's AI gateway in the page: the Vercel gateway protocol (cloud/ai.ts), served by the shell's AI. */
async function gatewayFetch(request) {
	if (request.headers.get("authorization") !== "Bearer appos") return gatewayError(401, "authentication_error", "appOS answers AI gateway calls made with its own key only.");
	if (request.method !== "POST" || !/\/language-model$/.test(new URL(request.url).pathname)) return gatewayError(404, "not_found", "appOS's AI gateway serves language models only.");
	const { apposModel } = await aiSdk();
	const model = apposModel((request.headers.get("ai-language-model-id") ?? "default").replace(/^anthropic\//, ""));
	const options = await request.json();
	if (request.headers.get("ai-language-model-streaming") !== "true") try {
		const { content, finishReason, usage, providerMetadata, warnings } = await model.doGenerate(options);
		return Response.json({
			content,
			finishReason,
			usage,
			providerMetadata,
			warnings
		});
	} catch (e) {
		const err = e;
		const type = err.code === "rate-limited" ? "rate_limit_exceeded" : err.code === "bad-request" ? "invalid_request_error" : "failed_dependency";
		return gatewayError(err.code === "rate-limited" ? 429 : err.code === "bad-request" ? 400 : 424, type, err.message ?? String(e));
	}
	const { stream } = await model.doStream(options);
	const enc = new TextEncoder();
	const body = stream.pipeThrough(new TransformStream({ transform(part, controller) {
		const out = part.type === "error" ? {
			type: "error",
			error: part.error?.message ?? String(part.error)
		} : part;
		controller.enqueue(enc.encode(`data: ${JSON.stringify(out)}\n\n`));
	} }));
	return new Response(body, { headers: { "content-type": "text/event-stream" } });
}
/** Answers one request the service worker relayed, streaming the response back on its port. */
async function answer(m, port) {
	const abort = new AbortController();
	port.onmessage = (e) => {
		if (e.data?.op === "abort") abort.abort();
	};
	try {
		const request = new Request(m.url, {
			method: m.method,
			headers: m.headers,
			body: m.body,
			signal: abort.signal
		});
		const res = new URL(m.url).hostname === GATEWAY_HOST ? await gatewayFetch(request) : await serverFetch(request, abort.signal);
		port.postMessage({
			op: "head",
			status: res.status,
			statusText: res.statusText,
			headers: [...res.headers]
		});
		if (res.body) {
			const reader = res.body.getReader();
			abort.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				const copy = value.slice();
				port.postMessage({
					op: "chunk",
					data: copy.buffer
				}, [copy.buffer]);
			}
		}
		port.postMessage({ op: "end" });
	} catch (e) {
		if (!abort.signal.aborted) port.postMessage({
			op: "error",
			message: e instanceof Error ? e.message : String(e)
		});
	} finally {
		port.close();
	}
}
function install() {
	const sw = navigator.serviceWorker;
	sw?.addEventListener("message", (e) => {
		const m = e.data;
		if (m?.type === "appos:server-fetch" && e.ports[0]) answer(m, e.ports[0]);
	});
	sw?.startMessages();
	const original = window.fetch.bind(window);
	window.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input), location.href);
		if (url.origin !== location.origin) return original(input, init);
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
