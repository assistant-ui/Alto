import { t as compile } from "./chunks/routes.js";
import { NextRequest } from "./next-server.js";
// packages/appos-client/src/theme.ts
var EVENT = "appos:color-scheme";
var DARK_QUERY = "(prefers-color-scheme: dark)";
var hasDom = typeof document !== "undefined" && !!document.documentElement && typeof window !== "undefined" && typeof window.addEventListener === "function";
function isScheme(v) {
	return v === "light" || v === "dark";
}
/** The shell's scheme, if the sandbox has set one on this page. */
function fromShell() {
	const v = hasDom ? document.documentElement.dataset.apposColorScheme : void 0;
	return isScheme(v) ? v : void 0;
}
function fromSystem() {
	return hasDom && typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches ? "dark" : "light";
}
function get() {
	return fromShell() ?? fromSystem();
}
var manual = () => document.documentElement.dataset.apposTheme === "manual";
function apply(scheme) {
	if (!hasDom || manual()) return;
	const root = document.documentElement;
	root.classList.toggle("dark", scheme === "dark");
	root.style.colorScheme = scheme;
}
/** Calls `fn` with the new scheme on every change. Returns an unsubscribe. */
function onChange(fn) {
	if (!hasDom) return () => {};
	let last = get();
	const check = () => {
		const now = get();
		if (now === last) return;
		last = now;
		fn(now);
	};
	window.addEventListener(EVENT, check);
	const query = typeof matchMedia === "function" ? matchMedia(DARK_QUERY) : void 0;
	query?.addEventListener("change", check);
	return () => {
		window.removeEventListener(EVENT, check);
		query?.removeEventListener("change", check);
	};
}
if (hasDom && !fromShell()) {
	apply(get());
	onChange(apply);
}
// packages/appos-client/src/index.ts
var CloudError = class extends Error {
	code;
	status;
	details;
	constructor(code, message, status = 0, details = {}) {
		super(message);
		this.code = code;
		this.status = status;
		this.details = details;
		this.name = "CloudError";
	}
};
function parentOrigin() {
	if (window.parent === window) return void 0;
	try {
		const a = location.ancestorOrigins?.[0];
		if (a) return a;
	} catch {}
	try {
		return document.referrer ? new URL(document.referrer).origin : void 0;
	} catch {
		return;
	}
}
document.title;
/** A file link's data (/a/<did>/<name>#d=<data>), as the shell passes it: base64url text. */
function launchDataOnce() {
	const m = /^#appos-data=([A-Za-z0-9_-]+)$/.exec(location.hash);
	if (!m) return void 0;
	history.replaceState(history.state, "", location.pathname + location.search);
	return m[1];
}
/** The actor a share link opened this app on, and the link's key, as the shell passes them. */
function launchLinkOnce() {
	const m = /^#appos-actor=([^&]+)&k=([A-Za-z0-9_-]+)$/.exec(location.hash);
	if (!m) return void 0;
	history.replaceState(history.state, "", location.pathname + location.search);
	return {
		actor: decodeURIComponent(m[1]),
		key: m[2]
	};
}
/** A port to the shell for one AI call or voice session. */
function shellPort(type) {
	if (window.parent === window) throw new CloudError("no-shell", "Open this app from appOS.");
	const ch = new MessageChannel();
	window.parent.postMessage({ type }, parentOrigin() ?? "*", [ch.port2]);
	ch.port1.start();
	return ch.port1;
}
function postPlain(port, msg) {
	try {
		port.postMessage(msg);
	} catch {
		port.postMessage(JSON.parse(JSON.stringify(msg)));
	}
}
var capError = (e) => new CloudError(e.code ?? "error", e.message ?? "The call failed.");
/**
* One AI call to the shell (the "appos:ai" port): AI SDK LanguageModelV4
* call options in (prompt, tools, maxOutputTokens…; no headers or signal),
* its stream parts out. `model` is a hint: the provider the user set up
* decides. Errors with code "not-configured" mean no AI is set up; offer
* appos.openSettings(). The AI SDK model on top is appos-client/ai-sdk.
*/
function aiCall(options, model, signal) {
	const port = shellPort("appos:ai");
	const abort = () => {
		postPlain(port, { op: "abort" });
		port.close();
	};
	signal?.addEventListener("abort", abort, { once: true });
	return new ReadableStream({
		start(controller) {
			port.onmessage = (e) => {
				const d = e.data;
				if (d.part) {
					const p = d.part;
					controller.enqueue(p.type === "error" ? {
						type: "error",
						error: capError(p.error)
					} : p);
				} else if (d.done) {
					controller.close();
					port.close();
				} else if (d.error) {
					controller.error(capError(d.error));
					port.close();
				}
			};
			postPlain(port, {
				op: "stream",
				model,
				options
			});
		},
		cancel: abort
	});
}
launchLinkOnce();
launchDataOnce();
// packages/appos-client/src/ai-sdk.ts
/**
* A language model the shell serves. The id is a hint: the shell's provider
* decides. Errors carry a stable `code` ("not-configured", "denied",
* "rate-limited", "unavailable", …).
*/
function apposModel(modelId = "default") {
	return {
		specificationVersion: "v4",
		provider: "appos",
		modelId,
		supportedUrls: {},
		async doGenerate(options) {
			const { stream } = await this.doStream(options);
			return collect(stream);
		},
		async doStream(options) {
			const { abortSignal, headers: _headers, includeRawChunks: _raw, ...call } = options;
			return { stream: aiCall(call, modelId === "default" ? void 0 : modelId, abortSignal) };
		}
	};
}
/** Collects stream parts into one generate result. */
async function collect(stream) {
	const content = [];
	const open = /* @__PURE__ */ new Map();
	let finish;
	let warnings = [];
	const reader = stream.getReader();
	for (let r = await reader.read(); !r.done; r = await reader.read()) {
		const p = r.value;
		if (p.type === "text-start" || p.type === "reasoning-start") {
			const part = {
				type: p.type === "text-start" ? "text" : "reasoning",
				text: ""
			};
			open.set(p.type + p.id, part);
			content.push(part);
		} else if (p.type === "text-delta" || p.type === "reasoning-delta") {
			const key = (p.type === "text-delta" ? "text-start" : "reasoning-start") + p.id;
			let part = open.get(key);
			if (!part) {
				part = {
					type: p.type === "text-delta" ? "text" : "reasoning",
					text: ""
				};
				open.set(key, part);
				content.push(part);
			}
			part.text += p.delta;
		} else if (p.type === "stream-start") warnings = p.warnings;
		else if (p.type === "finish") finish = p;
		else if (p.type === "error") throw p.error;
		else if (p.type === "tool-call" || p.type === "tool-result" || p.type === "file" || p.type === "source") content.push(p);
	}
	if (!finish) throw new CloudError("unavailable", "The model stream ended without finishing.");
	return {
		content,
		finishReason: finish.finishReason,
		usage: finish.usage,
		providerMetadata: finish.providerMetadata,
		warnings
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
/** The AI SDK's default provider, served by appOS. */
function apposProvider() {
	const only = (kind) => (id) => {
		throw new Error(`appOS serves language models only, not the ${kind} model "${id}".`);
	};
	return {
		specificationVersion: "v4",
		languageModel: (id) => apposModel(id.replace(/^anthropic\//, "")),
		embeddingModel: only("embedding"),
		imageModel: only("image")
	};
}
function serve(table, env = {}) {
	const g = globalThis;
	g.process ??= {};
	g.process.env = {
		...g.process.env,
		...env
	};
	g.AI_SDK_DEFAULT_PROVIDER ??= apposProvider();
	const routes = table.map((r) => ({
		match: compile(r.pathname),
		mod: r.mod
	}));
	return { async fetch(request) {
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
export { apposProvider, serve };
