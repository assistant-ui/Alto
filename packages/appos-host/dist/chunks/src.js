// packages/appos-client/src/update-text.ts
/** "0.0.1 (3)", "build 3", "1.0.0", or undefined when nothing usable came. */
function releaseText(details) {
	const version = typeof details.version === "string" && details.version.trim() ? details.version.trim() : void 0;
	const build = typeof details.build === "number" && Number.isInteger(details.build) && details.build > 0 ? details.build : void 0;
	if (build === void 0) return version;
	return version ? `${version} (${build})` : `build ${build}`;
}
/** The sheet's text for update-required. Never prints a missing version. */
function updateRequiredText(appName, details) {
	const runs = releaseText(details);
	return runs ? `This live file runs ${appName} ${runs}. Update to join.` : `This live file needs a newer ${appName}. Update to join.`;
}
/**
* The sheet for upgrade-pending / upgrade-denied. The owner (`canApprove`) gets
* Approve (and Deny while it is pending); anyone else gets the server's words.
*/
function upgradeSheet(appName, code, message, details) {
	if (details.canApprove !== true) return {
		title: code === "upgrade-pending" ? "Waiting for the owner" : "Update declined",
		text: message,
		actions: []
	};
	const runs = releaseText({
		version: details.running,
		build: details.runningBuild
	});
	const wants = releaseText({
		version: details.requested,
		build: details.requestedBuild
	}) ?? "the newer version";
	return {
		title: `Update ${appName}?`,
		text: `${runs ? `This file runs ${appName} ${runs}. ` : ""}Approve ${wants} to update it for everyone.`,
		actions: code === "upgrade-pending" ? ["deny", "approve"] : ["approve"]
	};
}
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
/**
* Whether the SDK keeps <html>'s "dark" class and color-scheme in step
* (default true). false leaves them as they are: style from get() and
* onChange() yourself. Same as <html data-appos-theme="manual">.
*/
function autoApply(on) {
	if (!hasDom) return;
	if (on) {
		delete document.documentElement.dataset.apposTheme;
		apply(get());
	} else document.documentElement.dataset.apposTheme = "manual";
}
if (hasDom && !fromShell()) {
	apply(get());
	onChange(apply);
}
var theme = {
	get,
	onChange,
	autoApply
};
// packages/appos-client/src/index.ts
var VERSION_KEY = "appos:version";
/** Request bodies through the handle, like the cloud's own cap. */
var MAX_BODY = 1048576;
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
var seq = 0;
/** Asks the appOS shell; it answers only frames it opened, on their own origin. */
function ask(type, data = {}, timeoutMs = 2e4, transfer = []) {
	if (window.parent === window) return Promise.reject(new CloudError("no-shell", "Open this app from appOS."));
	const id = `${Date.now()}-${++seq}`;
	const origin = parentOrigin();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			removeEventListener("message", onMessage);
			reject(new CloudError("timeout", `appOS did not answer ${type}.`));
		}, timeoutMs);
		const onMessage = (e) => {
			if (e.source !== window.parent || origin && e.origin !== origin) return;
			const d = e.data;
			if (d?.type !== `${type}:reply` || d.id !== id) return;
			clearTimeout(timer);
			removeEventListener("message", onMessage);
			if (d.error) reject(new CloudError(d.error, d.message ?? d.error, 0, d));
			else resolve(d);
		};
		addEventListener("message", onMessage);
		window.parent.postMessage({
			type,
			id,
			...data
		}, origin ?? "*", transfer);
	});
}
/** Tells the shell something it doesn't answer (appos:badge). Outside a shell, nothing. */
function tell(type, data) {
	if (window.parent === window) return;
	try {
		window.parent.postMessage({
			type,
			...data
		}, parentOrigin() ?? "*");
	} catch {}
}
async function openFiles(arg = {}) {
	if (typeof arg === "string") {
		await ask("appos:files-open-address", { address: arg }, 6e4);
		return;
	}
	const { multiple = false, kind } = arg;
	try {
		return await ask("appos:files-open", {
			multiple,
			...kind ? { kind } : {}
		}, 864e5);
	} catch (e) {
		if (e instanceof CloudError && e.code === "cancelled") return null;
		throw e;
	}
}
var hello;
var getHello = () => hello ??= ask("appos:hello").then((h) => {
	if (h.removed?.length) for (const fn of removedListeners) fn(h.removed);
	removedSeen = h.removed ?? [];
	if (h.embedded) shownBy(h.selection ?? null);
	return h;
}, (e) => (hello = void 0, Promise.reject(e)));
var removedListeners = [];
var removedSeen;
/** "0.0.1 (12)" for apps with builds, else the version. */
var labelOf = (h) => h.build === void 0 ? h.version : `${h.version} (${h.build})`;
var embedSeq = 0;
/**
* Shows the page at `path` of the app with DID `app` in `slot`, a box of this page's that is the page's place: as wide
* as the slot, and as tall as the page's content (the slot's height is set to it). The shell runs the page as a frame of
* its own app, laid over the slot, so it keeps its own storage, files and grants, and this page never reaches into it.
* The app has to list `path` in its manifest's appos.embeddable. `remove()` takes it away. Outside a shell, nothing.
*/
function embed(slot, app, path) {
	if (typeof app !== "string" || !app || typeof path !== "string" || !path.startsWith("/")) throw new TypeError("appos.embed takes an element, an app's DID and a path starting with /.");
	if (window.parent === window) return { remove() {} };
	const id = `embed-${++embedSeq}`;
	let sent = "";
	let frame = 0;
	const send = () => {
		frame = 0;
		const r = slot.getBoundingClientRect();
		const rect = {
			x: r.left,
			y: r.top,
			width: r.width,
			height: r.height
		};
		const key = JSON.stringify(rect);
		if (key === sent) return;
		sent = key;
		tell("appos:embed", {
			id,
			app,
			path,
			rect
		});
	};
	const later = () => void (frame ||= requestAnimationFrame(send));
	const sizes = new ResizeObserver(later);
	sizes.observe(slot);
	sizes.observe(document.documentElement);
	addEventListener("scroll", later, {
		capture: true,
		passive: true
	});
	addEventListener("resize", later);
	const onSize = (e) => {
		const d = e.data;
		if (e.source !== window.parent || d?.type !== "appos:embed-size" || d.id !== id || typeof d.height !== "number") return;
		slot.style.height = `${d.height}px`;
	};
	addEventListener("message", onSize);
	send();
	return { remove() {
		if (frame) cancelAnimationFrame(frame);
		sizes.disconnect();
		removeEventListener("scroll", later, { capture: true });
		removeEventListener("resize", later);
		removeEventListener("message", onSize);
		tell("appos:embed-end", { id });
	} };
}
/**
* Tells the pages this one shows (appos.embed) what is selected here, as it changes: the words, the address of what
* they are in, and their lines there. null: nothing is selected. Nothing comes back.
*/
function setSelection(selection) {
	if (selection !== null && (typeof selection?.address !== "string" || typeof selection.text !== "string")) throw new TypeError("appos.setSelection takes { address, lines?, text } or null.");
	tell("appos:selection", { selection: selection && {
		address: selection.address,
		...selection.lines && { lines: [selection.lines[0], selection.lines[1]] },
		text: selection.text
	} });
}
var shownSelection = null;
var shown = false;
var selectionListeners = /* @__PURE__ */ new Set();
/** This frame is a page another app shows: its selection from now on, and the page's height for the slot. */
function shownBy(first) {
	if (shown) return;
	shown = true;
	shownSelection = first;
	for (const fn of [...selectionListeners]) fn(shownSelection);
	addEventListener("message", (e) => {
		const d = e.data;
		if (e.source !== window.parent || d?.type !== "appos:selection") return;
		shownSelection = d.selection ?? null;
		for (const fn of [...selectionListeners]) fn(shownSelection);
	});
	reportHeight();
}
/** The page's height is its body's: sent as it changes, for the slot. A page that is shown keeps its body as tall as what it shows. */
function reportHeight() {
	let last = -1;
	const send = () => {
		const body = document.body;
		if (!body) return;
		const height = Math.ceil(body.getBoundingClientRect().bottom + scrollY + (parseFloat(getComputedStyle(body).marginBottom) || 0));
		if (height === last) return;
		last = height;
		tell("appos:embed-size", { height });
	};
	const watch = () => {
		new ResizeObserver(send).observe(document.body);
		send();
	};
	if (document.body) watch();
	else addEventListener("DOMContentLoaded", watch, { once: true });
}
/**
* For a page another app shows (appos.embed): `fn` hears what is selected in that app, now and each time it changes
* (null for nothing), with the app. Never called in a page no app shows. Returns the unsubscribe.
*/
function onSelection(fn) {
	selectionListeners.add(fn);
	if (shown) queueMicrotask(() => selectionListeners.has(fn) && fn(shownSelection));
	else if (window.parent !== window) getHello().catch(() => {});
	return () => void selectionListeners.delete(fn);
}
var current;
var upgradeListeners = [];
async function ready() {
	if (current) return current;
	const h = await getHello();
	const label = labelOf(h);
	let stored = null;
	try {
		stored = localStorage.getItem(VERSION_KEY);
		localStorage.setItem(VERSION_KEY, label);
	} catch {}
	current = {
		version: h.version,
		...h.build !== void 0 ? { build: h.build } : {},
		...stored && stored !== label ? {
			previousVersion: stored,
			upgrade: {
				from: stored,
				to: label
			}
		} : {}
	};
	if (current.upgrade) for (const fn of upgradeListeners) fn(current.upgrade.from, current.upgrade.to);
	return current;
}
var sheetHost;
function closeSheet() {
	sheetHost?.remove();
	sheetHost = void 0;
}
/** A small modal sheet inside the app's frame. */
function showSheet(opts) {
	closeSheet();
	const host = document.createElement("div");
	host.setAttribute("data-appos-sheet", "");
	const root = host.attachShadow({ mode: "open" });
	root.innerHTML = `<style>
    :host { all: initial; }
    .scrim { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: end center;
      background: rgb(0 0 0 / .35); font: 14px/1.4 ui-sans-serif, system-ui, sans-serif; }
    .sheet { box-sizing: border-box; width: min(420px, calc(100vw - 24px)); margin: 12px; padding: 18px;
      border-radius: 14px; background: #fff; color: #111; box-shadow: 0 10px 40px rgb(0 0 0 / .25); }
    h2 { margin: 0 0 6px; font-size: 16px; } p { margin: 0 0 14px; color: #555; }
    .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
    button { font: inherit; padding: 8px 14px; border-radius: 9px; border: 1px solid #ccc; background: transparent; color: inherit; cursor: pointer; }
    button.primary { background: #111; color: #fff; border-color: #111; }
    @media (prefers-color-scheme: dark) { .sheet { background: #1b1b1b; color: #eee; } p { color: #aaa; }
      button { border-color: #444; } button.primary { background: #eee; color: #111; border-color: #eee; } }
  </style><div class="scrim" role="dialog" aria-modal="true"><div class="sheet"><h2></h2><p></p><div class="row"></div></div></div>`;
	root.querySelector("h2").textContent = opts.title;
	root.querySelector("p").textContent = opts.text;
	const row = root.querySelector(".row");
	const actions = [...opts.actions ?? []];
	if (opts.dismissable !== false) actions.unshift({
		label: "Not now",
		run: () => {}
	});
	for (const a of actions) {
		const b = document.createElement("button");
		b.textContent = a.label;
		if (a.primary) b.className = "primary";
		b.onclick = async () => {
			b.disabled = true;
			try {
				await a.run();
			} finally {
				closeSheet();
			}
		};
		row.append(b);
	}
	document.body.append(host);
	sheetHost = host;
}
var appName = document.title || "this app";
/** The LiveWorker a backend path belongs to ("/actor/<id>"), if any. */
var liveWorkerPathOf = (path) => /^\/actor\/[^/?#]+/.exec(path)?.[0];
/** Shows the built-in sheet for a cloud problem the user can act on (`liveWorkerPath`: the LiveWorker the call went to). */
function explain(error, liveWorkerPath) {
	switch (error.code) {
		case "signed-out":
			showSheet({
				title: "Sign in to continue",
				text: `Sign in to appOS Cloud to use ${appName}'s shared data.`,
				actions: [{
					label: "Sign in to appOS Cloud",
					primary: true,
					run: () => void ask("appos:sign-in").catch(() => {})
				}]
			});
			break;
		case "update-required":
			showSheet({
				title: "Update to join",
				text: updateRequiredText(appName, error.details),
				dismissable: false,
				actions: [{
					label: "Update",
					primary: true,
					run: () => void ask("appos:update-from-cloud", typeof error.details.hash === "string" ? { hash: error.details.hash } : {}, 12e4).catch((e) => showSheet({
						title: "Couldn't update",
						text: e instanceof Error && e.message ? e.message : `${appName} did not update.`
					}))
				}]
			});
			break;
		case "upgrade-pending":
		case "upgrade-denied": {
			const sheet = upgradeSheet(appName, error.code, error.message, error.details);
			const decide = async (approve) => {
				try {
					await liveWorkerJson(`${liveWorkerPath}/_upgrade`, {
						method: "POST",
						json: { approve }
					});
					if (approve) location.reload();
				} catch {}
			};
			showSheet({
				title: sheet.title,
				text: sheet.text,
				actions: liveWorkerPath ? sheet.actions.map((a) => a === "approve" ? {
					label: "Approve",
					primary: true,
					run: () => decide(true)
				} : {
					label: "Deny",
					run: () => decide(false)
				}) : []
			});
			break;
		}
	}
}
var port;
var nextId = 0;
var pending = /* @__PURE__ */ new Map();
function onWire(e) {
	const m = e.data;
	const p = pending.get(m?.id);
	if (!p) return;
	switch (m.op) {
		case "head": {
			const stream = new ReadableStream({
				start: (c) => void (p.stream = c),
				cancel: () => {
					pending.delete(m.id);
					port?.then((pt) => pt.postMessage({
						op: "abort",
						id: m.id
					}));
				}
			});
			const nullBody = m.status === 204 || m.status === 205 || m.status === 304;
			p.head?.(new Response(nullBody ? null : stream, {
				status: m.status,
				statusText: m.statusText,
				headers: m.headers
			}));
			p.head = p.fail = void 0;
			break;
		}
		case "chunk":
			p.stream?.enqueue(m.data);
			break;
		case "end":
			pending.delete(m.id);
			try {
				p.stream?.close();
			} catch {}
			break;
		case "error": {
			pending.delete(m.id);
			const err = new CloudError(m.code, m.message);
			if (p.fail) p.fail(err);
			else p.stream?.error(err);
			p.socket?._closed(1006, m.message, false);
			break;
		}
		case "ws-open":
			p.socket?._opened(m.protocol);
			break;
		case "ws-message":
			p.socket?._message(m.data);
			break;
		case "ws-close":
			pending.delete(m.id);
			p.socket?._closed(m.code, m.reason, m.clean);
	}
}
/** The port to the shell, set up on first use. */
function bridge() {
	port ??= (async () => {
		const channel = new MessageChannel();
		channel.port1.onmessage = onWire;
		await ask("appos:backend", {}, 2e4, [channel.port2]);
		return channel.port1;
	})().catch((e) => {
		port = void 0;
		throw e;
	});
	return port;
}
/** A backend path: "/actors", "/actor/cloud-Board-x/sw". Never a URL. */
function backendPath(input) {
	let path;
	if (typeof input === "string") path = input;
	else {
		const u = new URL(input.url);
		if (u.origin !== location.origin) throw new TypeError("backend.fetch takes a backend path, not another site's URL.");
		path = u.pathname + u.search;
	}
	if (!path.startsWith("/") || path.startsWith("//")) throw new TypeError(`backend.fetch takes a path like "/actor/<id>/x", not ${JSON.stringify(path)}.`);
	return path;
}
async function bodyBytes(body) {
	if (body === null || body === void 0) return void 0;
	const buf = await new Response(body).arrayBuffer();
	if (buf.byteLength > MAX_BODY) throw new CloudError("too-big", "Request bodies are capped at 1 MB.", 413);
	return buf;
}
/**
* The app's backend. It has no URL: `fetch()` can't reach it, so a URL that
* came from anywhere (a link, a message, another site) never becomes a call
* to it. Paths name a LiveWorker and what to send it:
*
*   /whoami
*   /actors                    GET: the user's LiveWorkers; POST /actors/<Class>: a new one
*   /actor/<id>/<path>         one LiveWorker
*/
var backend = {
	/** Sends a request to the backend; resolves to its streamed response. */
	async fetch(input, init = {}) {
		const path = backendPath(input);
		const req = typeof input === "string" ? void 0 : input;
		const method = (init.method ?? req?.method ?? "GET").toUpperCase();
		const headers = new Headers(init.headers ?? req?.headers);
		const body = await bodyBytes(init.body !== void 0 ? init.body : req && !["GET", "HEAD"].includes(method) ? await req.arrayBuffer() : void 0);
		const signal = init.signal ?? req?.signal;
		signal?.throwIfAborted();
		const pt = await bridge();
		const id = ++nextId;
		return new Promise((resolve, reject) => {
			pending.set(id, {
				head: resolve,
				fail: reject
			});
			signal?.addEventListener("abort", () => {
				const p = pending.get(id);
				pending.delete(id);
				pt.postMessage({
					op: "abort",
					id
				});
				const reason = signal.reason ?? new DOMException("Aborted", "AbortError");
				if (p?.fail) p.fail(reason);
				else try {
					p?.stream?.error(reason);
				} catch {}
			}, { once: true });
			pt.postMessage({
				op: "fetch",
				id,
				method,
				path,
				headers: [...headers],
				body
			}, body ? [body] : []);
		});
	},
	/** A WebSocket to the backend, relayed by the shell. */
	async connect(path, protocols = []) {
		const p = backendPath(path);
		const pt = await bridge();
		const id = ++nextId;
		const socket = new BackendSocket(pt, id);
		pending.set(id, { socket });
		pt.postMessage({
			op: "ws",
			id,
			path: p,
			protocols: typeof protocols === "string" ? [protocols] : protocols
		});
		return socket;
	}
};
/** A WebSocket-like socket over the handle: send, close, open/message/close/error events. */
var BackendSocket = class extends EventTarget {
	port;
	id;
	static CONNECTING = 0;
	static OPEN = 1;
	static CLOSING = 2;
	static CLOSED = 3;
	readyState = 0;
	protocol = "";
	binaryType = "arraybuffer";
	onopen = null;
	onmessage = null;
	onclose = null;
	onerror = null;
	constructor(port, id) {
		super();
		this.port = port;
		this.id = id;
	}
	send(data) {
		if (this.readyState !== 1) throw new DOMException("The socket is not open.", "InvalidStateError");
		const out = typeof data === "string" || data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
		this.port.postMessage({
			op: "ws-send",
			id: this.id,
			data: out
		});
	}
	close(code, reason) {
		if (this.readyState >= 2) return;
		this.readyState = 2;
		this.port.postMessage({
			op: "ws-close",
			id: this.id,
			code,
			reason
		});
	}
	#emit(e) {
		this.dispatchEvent(e);
		this[`on${e.type}`]?.call(this, e);
	}
	/** @internal */
	_opened(protocol) {
		this.readyState = 1;
		this.protocol = protocol;
		this.#emit(new Event("open"));
	}
	/** @internal */
	_message(data) {
		this.#emit(new MessageEvent("message", { data }));
	}
	/** @internal */
	_closed(code, reason, clean) {
		if (this.readyState === 3) return;
		const wasOpen = this.readyState === 1 || this.readyState === 2;
		this.readyState = 3;
		pending.delete(this.id);
		if (!clean && !wasOpen) this.#emit(new Event("error"));
		this.#emit(new CloseEvent("close", {
			code,
			reason,
			wasClean: clean
		}));
	}
};
async function errorOf(res) {
	try {
		const b = await res.json();
		if (typeof b.error === "string") return new CloudError(b.error, b.message ?? b.error, res.status, b);
	} catch {}
}
/** A file link's data (/a/<did>/<name>#d=<data>), as the shell passes it: base64url text. */
function launchDataOnce() {
	const m = /^#appos-data=([A-Za-z0-9_-]+)$/.exec(location.hash);
	if (!m) return void 0;
	history.replaceState(history.state, "", location.pathname + location.search);
	return m[1];
}
/** The LiveWorker a share link opened this app on, and the link's key, as the shell passes them. */
function launchLinkOnce() {
	const m = /^#appos-actor=([^&]+)&k=([A-Za-z0-9_-]+)$/.exec(location.hash);
	if (!m) return void 0;
	history.replaceState(history.state, "", location.pathname + location.search);
	return {
		actor: decodeURIComponent(m[1]),
		key: m[2]
	};
}
async function liveWorkerJson(path, init = {}) {
	const headers = new Headers(init.headers);
	let body = init.body;
	if (init.json !== void 0) {
		body = JSON.stringify(init.json);
		headers.set("content-type", "application/json");
	}
	const { json: _, ...rest } = init;
	const res = await backend.fetch(path, {
		...rest,
		headers,
		body
	});
	if (!res.ok) {
		const err = await errorOf(res) ?? new CloudError("error", `${path} failed (${res.status})`, res.status);
		explain(err, liveWorkerPathOf(path));
		throw err;
	}
	return await res.json();
}
/** A connection to one LiveWorker: RPC, fetch and a live socket, each with the user's claims. */
var LiveWorker = class {
	id;
	path;
	/** The signed-in user's roles, as of open(). */
	roles = [];
	constructor(id) {
		this.id = id;
		this.path = `/actor/${encodeURIComponent(id)}`;
	}
	/** backend.fetch() to the LiveWorker's own fetch handler, at `sub` under it. Problems the user can act on get the SDK's sheets. */
	async fetch(sub = "/", init = {}) {
		const res = await backend.fetch(this.path + (sub.startsWith("/") ? sub : `/${sub}`).replace(/^\/$/, ""), init);
		if (!res.ok) {
			const err = await errorOf(res.clone());
			if (err) explain(err, this.path);
		}
		return res;
	}
	/** Calls a method of the LiveWorker's class. Throws CloudError on failure. */
	async call(method, ...args) {
		return (await liveWorkerJson(`${this.path}/_rpc`, {
			method: "POST",
			json: {
				method,
				args
			}
		})).result;
	}
	/** A WebSocket to the LiveWorker's fetch handler. */
	websocket(sub = "/", protocols = []) {
		return backend.connect(this.path + (sub.startsWith("/") ? sub : `/${sub}`), protocols);
	}
	/**
	* The owner and members to show: [{ id, role, name?, image? }]. `name` and
	* `image` (an https avatar URL) come from each person's assistant-ui
	* account; someone who never signed in to appOS has only id and role.
	* The backend reads the same list with env.appos.profiles(). Cloud LiveWorkers only.
	*/
	async profiles() {
		return (await liveWorkerJson(`${this.path}/_profiles`)).profiles;
	}
	/** Owner, roles, the build it runs. Shows the owner a newer build a member asked for (Approve / Deny). */
	async info() {
		const info = await liveWorkerJson(`${this.path}/_info`);
		this.roles = info.roles;
		const p = info.pending;
		if (info.isOwner && p && !p.denied) {
			const decide = (approve) => void liveWorkerJson(`${this.path}/_upgrade`, {
				method: "POST",
				json: { approve }
			}).catch(() => {});
			showSheet({
				title: "Update this board?",
				text: `Someone wants to update ${appName} to ${p.version}. It runs ${info.running?.version ?? "?"} now.`,
				dismissable: false,
				actions: [{
					label: "Deny",
					run: () => decide(false)
				}, {
					label: "Approve",
					primary: true,
					run: () => decide(true)
				}]
			});
		}
		return info;
	}
};
var liveWorkers = {
	/**
	* A new LiveWorker of class `name`, owned by the user, on their default host.
	* `host` says where it went: "cloud" or the host's name.
	*/
	create(name) {
		return liveWorkerJson(`/actors/${encodeURIComponent(name)}`, { method: "POST" });
	},
	/** A connection to a LiveWorker the user holds a role in. Rejects with "not-member" otherwise. */
	async open(id) {
		const a = new LiveWorker(id);
		await a.info();
		return a;
	},
	/** The LiveWorkers the user owns or holds a role in, on every host. */
	async list() {
		return (await liveWorkerJson("/actors")).actors;
	},
	/** Owner only: gives `user` a role in LiveWorker `id`. */
	/** Owner only: gives `user` (their appOS ID) a role in LiveWorker `id`. */
	async grant(id, user, role) {
		await liveWorkerJson(`${new LiveWorker(id).path}/_members`, {
			method: "POST",
			json: {
				user,
				role
			}
		});
	},
	/** Owner only: takes `user`'s role in LiveWorker `id` away. */
	async revoke(id, user) {
		await liveWorkerJson(`${new LiveWorker(id).path}/_members`, {
			method: "DELETE",
			json: { user }
		});
	},
	/**
	* The LiveWorker a share link opened this app on, joined with the link's key
	* (once per launch). Undefined when the app was not opened from one.
	*/
	async launched() {
		const l = launchLink;
		launchLink = void 0;
		if (!l) return void 0;
		const a = new LiveWorker(l.actor);
		await liveWorkerJson(`${a.path}/_join`, {
			method: "POST",
			json: { key: l.key }
		});
		await a.info();
		return a;
	}
};
/**
* A link that opens this app on LiveWorker `id` and gives whoever opens it `role`
* (editor by default; viewers can share only as viewers). The app shows it
* in its own share sheet.
*/
async function share(id, role = "editor") {
	const { key } = await liveWorkerJson(`${new LiveWorker(id).path}/_invite?role=${role}`);
	return (await ask("appos:share-link", {
		actor: id,
		key
	})).url;
}
/**
* Opens appOS's Share sheet for LiveWorker `id`: the people on it with their role
* and the link each joined by, and, for its owner, the share links (new,
* copy, revoke). The same sheet for every app; resolves once it is shown.
*/
async function openShare(id) {
	await ask("appos:share-sheet", { actor: id });
}
/**
* Calls `fn` when appOS finds the signed-in person's access to a LiveWorker
* changed (revoked, or they left on another device). Returns an unsubscribe.
*/
function onAccess(fn) {
	const origin = parentOrigin();
	const listener = (e) => {
		if (e.source !== window.parent || origin && e.origin !== origin) return;
		const d = e.data;
		if (d?.type !== "appos:access" || typeof d.actor !== "string") return;
		fn({
			actor: d.actor,
			role: d.role === "owner" || d.role === "editor" || d.role === "viewer" ? d.role : null
		});
	};
	addEventListener("message", listener);
	return () => removeEventListener("message", listener);
}
/** The text of the live file this frame runs, when it is shared by link (appos.liveText()). */
var LiveText = class {
	/** The link that opens this file, to copy and send. */
	url;
	#port;
	#data;
	#rev = 0;
	/** The newest local write the cloud hasn't confirmed. */
	#pending;
	#sent = 0;
	#acked = 0;
	#first;
	#resolveFirst;
	#changeFns = /* @__PURE__ */ new Set();
	#statusFns = /* @__PURE__ */ new Set();
	#status = { state: "connecting" };
	/** @internal */
	constructor(port, url) {
		this.url = url;
		this.#port = port;
		this.#first = new Promise((r) => this.#resolveFirst = r);
		port.onmessage = (e) => this.#onMessage(e.data);
		port.start();
	}
	/** The file's text as this frame last saw it; undefined until loaded(). */
	get data() {
		return this.#data;
	}
	get rev() {
		return this.#rev;
	}
	get status() {
		return this.#status;
	}
	/** Resolves with the file's text once the cloud has sent it. */
	loaded() {
		return this.#first;
	}
	/** Runs `fn` with the text whenever someone else changed the file. */
	onChange(fn) {
		this.#changeFns.add(fn);
		return () => void this.#changeFns.delete(fn);
	}
	/** Runs `fn` when the connection changes (connecting, live with N people, offline). */
	onStatus(fn) {
		this.#statusFns.add(fn);
		return () => void this.#statusFns.delete(fn);
	}
	/** Replaces the file's text for everyone. Resent after a reconnect until the cloud confirms it. */
	save(data) {
		this.#data = data;
		this.#pending = data;
		this.#put(data);
	}
	/** True while a local write is not yet in the cloud. */
	get saving() {
		return this.#pending !== void 0;
	}
	close() {
		this.#port.postMessage({ t: "close" });
		this.#port.close();
	}
	#put(data) {
		this.#sent++;
		this.#port.postMessage({
			t: "put",
			data
		});
	}
	#setStatus(s) {
		this.#status = s;
		for (const fn of this.#statusFns) fn(s);
	}
	#changed(data) {
		if (data === this.#data) return;
		this.#data = data;
		for (const fn of this.#changeFns) fn(data);
	}
	#onMessage(m) {
		switch (m.t) {
			case "welcome": {
				this.#sent = this.#acked = 0;
				this.#rev = m.rev;
				const data = m.data;
				const first = this.#data === void 0;
				if (this.#pending !== void 0 && this.#pending !== data) this.#put(this.#pending);
				else {
					this.#pending = void 0;
					if (first) this.#data = data;
					else this.#changed(data);
				}
				this.#setStatus({
					state: "live",
					peers: m.peers
				});
				if (first) this.#resolveFirst(this.#data ?? data);
				break;
			}
			case "ack":
				this.#rev = m.rev;
				if (++this.#acked >= this.#sent) this.#pending = void 0;
				break;
			case "data":
				this.#rev = m.rev;
				if (this.#pending === void 0) this.#changed(m.data);
				break;
			case "peers":
				if (this.#status.state === "live") this.#setStatus({
					state: "live",
					peers: m.peers
				});
				break;
			case "error": if (m.code === "offline") this.#setStatus({
				state: "offline",
				message: String(m.message)
			});
			else this.#setStatus({
				state: "error",
				code: String(m.code),
				message: String(m.message)
			});
		}
	}
};
async function liveText() {
	const channel = new MessageChannel();
	try {
		const r = await ask("appos:live-file", {}, 2e4, [channel.port2]);
		return new LiveText(channel.port1, r.url);
	} catch (e) {
		channel.port1.close();
		if (e instanceof CloudError && e.code === "not-live") return void 0;
		throw e;
	}
}
/**
* Moves the file this frame runs to the appOS cloud as a live file holding
* `data` (text, at most 512 KB), and returns its link. Anyone with the link
* opens the file and edits it live; no sign-in. Already live: its link.
* Afterwards appos.liveText() connects to it.
*/
async function shareFile(data) {
	return ask("appos:share-file", { data }, 3e4);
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
/** Text deltas for one prompt: `for await (const t of appos.ai.stream({ prompt: "Hi" }))`. */
async function* aiStream(opts) {
	const reader = aiCall({
		prompt: [...opts.system ? [{
			role: "system",
			content: opts.system
		}] : [], {
			role: "user",
			content: [{
				type: "text",
				text: opts.prompt
			}]
		}],
		maxOutputTokens: opts.maxOutputTokens ?? 4096
	}, opts.model).getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return;
		if (value.type === "text-delta") yield value.delta;
		else if (value.type === "error") throw value.error;
	}
}
/**
* Live transcription. The shell holds the mic and the provider; the app gets
* text. Times are seconds since listening started. Ends with an "end" event
* (after an "error" one when it failed).
*/
function transcribe(options, onEvent) {
	let port;
	try {
		port = shellPort("appos:voice");
	} catch (e) {
		const err = e;
		queueMicrotask(() => {
			onEvent({
				event: "error",
				code: err.code,
				message: err.message
			});
			onEvent({ event: "end" });
		});
		return {
			stop() {},
			ended: Promise.resolve()
		};
	}
	const ended = new Promise((resolve) => {
		port.onmessage = (e) => {
			const ev = e.data;
			onEvent(ev);
			if (ev.event === "end") {
				port.close();
				resolve();
			}
		};
	});
	postPlain(port, {
		op: "start",
		options
	});
	return {
		stop: () => postPlain(port, { op: "stop" }),
		ended
	};
}
var permissions = {
	/** The grant now: "prompt" until the user has answered. */
	async query(cap) {
		return (await ask("appos:permission", { cap })).state;
	},
	/** Asks the user (the shell's prompt) if they never have; the answer is remembered per app. */
	async request(cap) {
		return (await ask("appos:permission", {
			cap,
			request: true
		}, 6e5)).state;
	}
};
var launchLink = launchLinkOnce();
var launchedData = launchDataOnce();
var appos = {
	/** The app's backend: backend.fetch(path), backend.connect(path). No URL reaches it. */
	backend,
	/** The app's LiveWorkers: create, open, list, grant, revoke, launched (appos.actors in the manifest). */
	liveWorkers,
	/** A share link to a LiveWorker for a role: share(id, "viewer"). */
	share,
	/** appOS's Share sheet for a LiveWorker: openShare(id). */
	openShare,
	/** Hears when the person's access to a LiveWorker changed: onAccess(({ LiveWorker, role }) => …). */
	onAccess,
	/** { version, previousVersion }: previousVersion only on the first launch after an update. */
	ready,
	/** This build's manifest version (after ready()). */
	get version() {
		return current?.version;
	},
	/** This build's appos.build, if the app has builds (after ready()). */
	get build() {
		return current?.build;
	},
	/**
	* Asks the shell for this app's newest build now (the app's server said it
	* is too old, or the app came back into view): the shell checks the app's
	* update feed and applies what it lists at once, relaunching this frame.
	* Answers when there was nothing to apply ("none"), or the check failed.
	*/
	checkForUpdate() {
		return ask("appos:check-update", {}, 12e4);
	},
	/**
	* What this origin ran before, on the first launch after an update (after
	* ready()): the version, or "0.0.1 (12)" for apps with builds.
	*/
	get previousVersion() {
		return current?.previousVersion;
	},
	/** Runs once, on the first launch after an update: migrate local data here. */
	onUpgrade(fn) {
		upgradeListeners.push(fn);
		if (current?.upgrade) fn(current.upgrade.from, current.upgrade.to);
		else ready().catch(() => {});
	},
	/**
	* The data a file link opened this app with (/a/<did>/<name>#d=<data>),
	* the first time it is asked: base64url text in the app's own format. The
	* file is local and the link reopens it, so fill the file only when it is
	* new. It came from a link: treat it as untrusted input.
	*/
	launchData() {
		const d = launchedData;
		launchedData = void 0;
		return d;
	},
	/**
	* The live file this frame runs, connected: load with loaded(), write with
	* save(), hear others with onChange(). Undefined when the file is not live
	* (see shareFile()).
	*/
	liveText,
	/** Moves this frame's file to the cloud as a live file; resolves to its link. */
	shareFile,
	/** The live file this frame runs; undefined in appOS from before live files. */
	async liveFile() {
		return (await getHello()).grain;
	},
	/** The person's files of this app: the shell's Open and New dialogs, and this app's own list of them. */
	files: {
		/** The shell's Open dialog, or with an address, one of this app's own files in its tab (see openFiles). */
		open: openFiles,
		/**
		* This app's files the person owns or that are shared with them, on every host the shell is signed in to and this
		* device, by name: what each is and where, never its data. Only this app's own type: other apps' files come only
		* through the shell's Open dialog. `folder`: only those in that folder ("" the top, "Work/Plans" deeper).
		*/
		async list({ folder } = {}) {
			return (await ask("appos:files-list", folder === void 0 ? {} : { folder }, 6e4)).files;
		},
		/** This app's files the person opened on this device lately, newest first: `limit` of them (10; at most 50). */
		async recent({ limit } = {}) {
			return (await ask("appos:files-recent", limit === void 0 ? {} : { limit }, 6e4)).files;
		},
		/**
		* The shell's New dialog: the user picks a host, a folder and a name, and the shell makes a file of this app
		* there (of `kind`, one of the app's LiveWorker classes, when given). Resolves to its LiveWorker id (open it with
		* appos.liveWorkers.open(id)), or null when the user cancelled. The app never sees the user's other files.
		*/
		async create({ kind } = {}) {
			try {
				const { actor } = await ask("appos:files-new", { ...kind ? { kind } : {} }, 864e5);
				return { id: actor };
			} catch (e) {
				if (e instanceof CloudError && e.code === "cancelled") return null;
				throw e;
			}
		},
		/**
		* The Files app only (did:web:appos.assistant-ui.workers.dev:apps:files):
		* every file of every app, on this device and every host, read-only:
		* where each is, never its data. Other apps get CloudError "forbidden".
		*/
		all() {
			return ask("appos:files-all", {}, 6e4);
		},
		/** The Files app only: opens a file all() listed in its own app, in a tab. */
		openInApp(key) {
			return ask("appos:files-open-in", { key }, 6e4);
		},
		/** The Files app only: closes a file all() listed as openWeb to the web. */
		closeOpenWeb(key) {
			return ask("appos:files-close-open-web", { key }, 6e4);
		},
		/**
		* The Files app only: renames a file. Names are unique in a folder by name alone; a taken one rejects with
		* CloudError "name-taken". Resolves to the name it has now.
		*/
		async rename(key, name) {
			return (await ask("appos:files-do", {
				op: "rename",
				key,
				name
			}, 6e4)).title;
		},
		/** The Files app only: moves a file into a folder on its host ("" for the top). */
		async move(key, folder) {
			await ask("appos:files-do", {
				op: "move",
				key,
				folder
			}, 6e4);
		},
		/**
		* The Files app only: deletes a file. Its owner's goes to Trash where its host has one ("trash") and for good
		* elsewhere ("delete"); anyone else's leaves their view on this device ("remove") and stays for its owner.
		*/
		async delete(key) {
			return (await ask("appos:files-do", {
				op: "delete",
				key
			}, 6e4)).kind;
		},
		/** The Files app only: opens the shell's Share sheet on a file (its people, roles and links). */
		async share(key) {
			await ask("appos:files-do", {
				op: "share",
				key
			}, 6e4);
		},
		/** The Files app only: the files in Trash, newest first. */
		async trash() {
			return (await ask("appos:files-do", { op: "trash" }, 6e4)).files;
		},
		/** The Files app only: back from Trash, in its folder (or at the top), its name suffixed if it was taken. */
		async restore(key) {
			await ask("appos:files-do", {
				op: "restore",
				key
			}, 6e4);
		},
		/** The Files app only: deletes a file in Trash for good, for everyone. */
		async purge(key) {
			await ask("appos:files-do", {
				op: "purge",
				key
			}, 6e4);
		},
		/** The Files app only: the shell's New dialog at a host and folder; the user picks the app. The file opens in it. */
		async newFile(host, folder = "") {
			try {
				await ask("appos:files-do", {
					op: "new",
					host,
					folder
				}, 864e5);
				return true;
			} catch (e) {
				if (e instanceof CloudError && e.code === "cancelled") return false;
				throw e;
			}
		},
		/** The Files app only: deletes every file in Trash for good. */
		async emptyTrash() {
			await ask("appos:files-do", { op: "empty" }, 3e5);
		},
		/** The Files app only: a host's folders. Folders only organize; sharing is per file. */
		folders: {
			async create(host, name, parent = "") {
				return (await ask("appos:files-do", {
					op: "mkdir",
					host,
					name,
					parent
				}, 6e4)).folder;
			},
			async rename(host, id, name) {
				return (await ask("appos:files-do", {
					op: "folder",
					host,
					id,
					name
				}, 6e4)).folder;
			},
			async move(host, id, parent) {
				return (await ask("appos:files-do", {
					op: "folder",
					host,
					id,
					parent
				}, 6e4)).folder;
			},
			/** An empty folder only (CloudError "not-empty" otherwise). */
			async delete(host, id) {
				await ask("appos:files-do", {
					op: "rmdir",
					host,
					id
				}, 6e4);
			}
		}
	},
	/**
	* Makes a new file of this app and opens it in its own tab: through the shell's New dialog (host, folder, name)
	* when the app has LiveWorkers, else on this device. Null when the user cancelled the dialog.
	*/
	async newLiveFile() {
		try {
			const r = await ask("appos:new-grain", {}, 864e5);
			return {
				id: r.file,
				kind: r.kind
			};
		} catch (e) {
			if (e instanceof CloudError && e.code === "cancelled") return null;
			throw e;
		}
	},
	/**
	* Opens another of this app's files (its id from liveFile()) in its own tab, as App info does: an app that
	* lists its own files opens one this way. Rejects with CloudError "no-file" for an id that isn't this app's.
	*/
	async openLiveFile(id) {
		await ask("appos:open-grain", { file: id });
	},
	/**
	* Asks appOS to open the file this frame runs (a LiveWorker in the appOS cloud) to the open web, for an app whose
	* manifest declares appos.openWeb. appOS shows its own prompt to the file's owner; the app never sets it. Answers
	* { open: true, url } (already open: no prompt), or { open: false } when the owner said no. `url` is the file's
	* address plus ".git" (none while the file has no address yet): git's smart HTTP there (`<url>/info/refs`,
	* `/git-upload-pack`, `/git-receive-pack`) reaches the LiveWorker's fetch() at that route, with no user the platform
	* vouches for (caller() is { roles: [], web: true }) and Authorization untouched: the app checks who they are. Every
	* refusal there answers as an address that names nothing. The owner closes it in App info or the Files app.
	*/
	requestOpenWeb() {
		return ask("appos:open-web", {}, 864e5);
	},
	/**
	* Local live files the user deleted since the app last ran: delete their data
	* (it shares this origin). Called once per launch with the ids.
	*/
	onLiveFileRemoved(fn) {
		removedListeners.push(fn);
		if (removedSeen?.length) fn(removedSeen);
		else getHello().catch(() => {});
	},
	/** Names the app in the SDK's sheets. */
	setName(name) {
		appName = name;
	},
	/** Names the file this frame runs, as Home and the tab show it. */
	async setTitle(title) {
		await ask("appos:set-title", { title });
	},
	/**
	* A count for the shell to show on this app's tile or tab (unread items, say); 0 clears it. A whole number,
	* 0 or more. Nothing comes back, and a shell may show it or ignore it (appOS itself doesn't show it yet).
	* Outside a shell it does nothing.
	*/
	setBadge(count) {
		if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("appos.setBadge takes a whole number, 0 or more.");
		tell("appos:badge", { count });
	},
	/** Another app's page in this one: embed(slot, did, path); see appos.embeddable in that app's manifest. */
	embed,
	/** What is selected here, for the pages this one shows: setSelection({ address, lines?, text }) or null. */
	setSelection,
	/** In a page another app shows: what is selected in that app, now and as it changes. */
	onSelection,
	/**
	* How many CSS px of the shell's own chrome (a host page's mark, say) cover the start of the app's header, from
	* the shell's hello: pad the header's start by it. 0 when the shell says nothing (appOS itself) or outside a shell.
	*/
	async markSpace() {
		if (window.parent === window) return 0;
		const m = (await getHello()).markSpace;
		return typeof m === "number" && Number.isFinite(m) && m > 0 ? m : 0;
	},
	/**
	* Opens a web page (https) as a new top-level page with no opener: sign-in pages, docs, anything outside the
	* app. Call it from the tap or click itself. A popup the app's sandboxed frame opens inherits the sandbox,
	* and browsers won't show pages that send Cross-Origin-Opener-Policy there; the shell opens it instead.
	* Outside appOS it opens the page itself.
	*/
	async openExternal(url) {
		if (window.parent === window) {
			window.open(url, "_blank", "noopener,noreferrer");
			return;
		}
		await ask("appos:open-external", { url });
	},
	/** Opens appOS Settings (AI & voice, permissions), e.g. after a "not-configured" error. */
	async openSettings() {
		await ask("appos:open-settings");
	},
	permissions,
	/** Language models through the shell (the "ai" capability). */
	/** Text deltas for one prompt. For the AI SDK, use apposModel() from appos-client/ai-sdk. */
	ai: { stream: aiStream },
	/** Live transcription through the shell (the "microphone" capability). */
	voice: { transcribe },
	/** Light or dark, from the shell: get(), onChange(fn), autoApply(false). Applied to <html> by default. */
	theme
};
export { BackendSocket, CloudError, LiveText, LiveWorker, aiCall, appos, appos as default, backend, explain, showSheet, theme };
