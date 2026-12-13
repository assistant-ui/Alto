// The shell's end of an app's backend handle (packages/appos-client,
// `backend.fetch` / `backend.connect`). The app's frame hands the shell a
// MessagePort; requests on it go to /api/cloud/app/v1/<path> on this origin
// with the app's token and its running build, which the shell adds itself.
// The frame never sees the token, and no URL an app fetches reaches a
// backend: the sandbox has no cloud path.
//
// LiveWorker paths (/actors, /actor/<id>/…) go through the LiveWorker router first
// (src/lib/live-workers/hosts.ts): it picks a new LiveWorker's host and sends requests
// for LiveWorkers on other hosts there.
import type { InstalledApp } from "./apps";
import { CloudError, liveWorkerLink, appToken, bundleHash, ensureUploaded, loadAccount, type LazyBundle } from "./cloud";
import { appBytes, isHosted } from "./hosted";
import { isRole, parseLiveWorkerId, type Role } from "./live-workers/model";
import { createLiveWorker, routeLiveWorker, type LiveWorkerEntry, type CloudSide } from "./live-workers/hosts";
import { dialLimit } from "./dial";
import { innerBundle } from "./swbn/integrity";
import { readManifest } from "./swbn/manifest";

/** What the bridge needs to know about the app on the other end. */
export interface BackendApp {
  did: string;
  /** The app's name (a new cloud file is named after it). */
  name?: string;
  version?: string;
  build?: number;
  /** The signed bundle; empty for an app its host serves (`hosted` then names it). */
  bundle: ArrayBuffer;
  /** An app its host serves (src/lib/hosted.ts): its build's hash, and its bytes only when a host must be sent them. */
  hosted?: LazyBundle & { declares: boolean };
}

/** The app's build as hosts name it. */
const hashOf = (app: BackendApp) => (app.hosted ? Promise.resolve(app.hosted.hash) : bundleHash(app.bundle));
/** What the cloud is sent to hold this build: the bundle, or how to get it. */
const uploadOf = (app: BackendApp) => app.hosted ?? app.bundle;

const BASE = "/api/cloud/app/v1";
const MAX_BODY = 1024 * 1024;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** Headers a frame may not set: credentials, identity, hop-by-hop, fetch metadata. */
const DROPPED = /^(authorization|cookie|origin|referer|host|connection|content-length|transfer-encoding|upgrade|keep-alive|te|trailer|expect|x-appos-.*|sec-.*|proxy-.*)$/i;

/**
 * The URL a backend path goes to, or undefined if it leaves the app's
 * backend namespace (after dot segments and %2e are resolved).
 */
export function backendUrl(path: unknown, origin = location.origin): URL | undefined {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 4096) return undefined;
  if (/[\\\u0000-\u001f]/.test(path)) return undefined;
  let url: URL;
  try {
    url = new URL(BASE + path, origin);
  } catch {
    return undefined;
  }
  if (url.origin !== origin || !url.pathname.startsWith(`${BASE}/`)) return undefined;
  return url;
}

/** A backend path as the URL resolves it (dot segments gone): what is checked, and what goes on. */
const pathOf = (url: URL) => url.pathname.slice(BASE.length) + url.search;

type Message =
  | { op: "fetch"; id: number; method: string; path: string; headers: [string, string][]; body?: ArrayBuffer }
  | { op: "abort"; id: number }
  | { op: "ws"; id: number; path: string; protocols: string[] }
  | { op: "ws-send"; id: number; data: string | ArrayBuffer }
  | { op: "ws-close"; id: number; code?: number; reason?: string };

async function checkSignedIn() {
  const acct = await loadAccount();
  if (acct.status === "unavailable" && acct.unreachable) throw new CloudError("unreachable", "appOS can't reach your account right now.");
  if (acct.status === "unavailable") throw new CloudError("unavailable", "The appOS cloud is not available here.");
  if (acct.status !== "signed-in") throw new CloudError("signed-out", "Sign in to appOS Cloud first.");
}

async function token(did: string, fresh = false) {
  await checkSignedIn();
  return (await appToken(did, fresh)).token;
}

const jsonError = (status: number, error: string, message: string) =>
  new Response(JSON.stringify({ error, message }), { status, headers: { "content-type": "application/json" } });

async function clientHeaders(app: BackendApp, h: Headers) {
  h.set("x-appos-client-version", encodeURIComponent(app.version ?? "0"));
  if (app.build !== undefined) h.set("x-appos-client-build", String(app.build));
  h.set("x-appos-client-hash", await hashOf(app));
}

/** Sends one handle request to the cloud with the app's token and build. */
async function sendToCloud(app: BackendApp, url: URL, method: string, headers: Headers, body: ArrayBuffer | undefined, signal: AbortSignal) {
  const h = new Headers(headers);
  await clientHeaders(app, h);
  const go = async (bearer: string) => {
    h.set("authorization", `Bearer ${bearer}`);
    const dial = dialLimit(signal, url.pathname);
    try {
      return await fetch(url, { method, headers: h, body, credentials: "omit", cache: "no-store", redirect: "manual", signal: dial.signal });
    } finally {
      dial.answered();
    }
  };
  try {
    // Signed out: say so before uploading the bundle for nothing; signed in, mint the token and check the bundle in parallel.
    await checkSignedIn();
    const needsUpload =
      !(method === "GET" && /^\/(actors|trash)$/.test(url.pathname.slice(BASE.length))) && !shellOnly(url.pathname.slice(BASE.length));
    const [bearer] = await Promise.all([
      token(app.did, false),
      needsUpload ? ensureUploaded(app.did, uploadOf(app)) : Promise.resolve(""),
    ]);
    const res = await go(bearer);
    // An expired or rotated token: once more with a new one.
    return res.status === 401 ? await go(await token(app.did, true)) : res;
  } catch (e) {
    if (signal.aborted) throw e;
    return e instanceof CloudError ? jsonError(e.code === "signed-out" ? 401 : 503, e.code, e.message) : jsonError(503, "unavailable", String(e));
  }
}

const declaredCache = new WeakMap<ArrayBuffer, boolean>();
/** Whether the app's manifest declares appos.actors. */
const declares = (app: BackendApp) => app.hosted?.declares ?? declaresLiveWorkers(app.bundle);

/** Whether a bundle's manifest declares appos.actors (read once per bundle). */
function declaresLiveWorkers(bundle: ArrayBuffer): boolean {
  let v = declaredCache.get(bundle);
  if (v === undefined) {
    try {
      const m = readManifest(innerBundle(new Uint8Array(bundle)));
      v = m.backend !== undefined || m.backendError !== undefined;
    } catch {
      v = true; // Unreadable: let the cloud say what's wrong.
    }
    declaredCache.set(bundle, v);
  }
  return v;
}

/** The cloud as the LiveWorker router sees it, for one app. */
function cloudSide(app: BackendApp): CloudSide {
  return {
    fetch: (path, init) =>
      sendToCloud(app, backendUrl(path)!, init.method, init.headers ?? new Headers(), init.body, init.signal ?? new AbortController().signal),
    signedIn: async () => (await loadAccount()).status === "signed-in",
    declared: async () => declares(app),
    link: async (id) => liveWorkerLink(app.did, id, await hashOf(app)),
  };
}

/** The app as the backend handle sees it. */
export const backendApp = (
  app: Pick<InstalledApp, "bundleId" | "name" | "version" | "build" | "bundle" | "bundleUrl" | "bundleHash" | "manifest">,
): BackendApp => ({
  did: app.bundleId,
  ...(app.name ? { name: app.name } : {}),
  version: app.version,
  build: app.build,
  bundle: app.bundle,
  ...(isHosted(app) &&
    app.bundleHash && {
      hosted: {
        hash: app.bundleHash,
        load: () => appBytes(app),
        url: app.bundleUrl,
        declares: app.manifest?.backend !== undefined || app.manifest?.backendError !== undefined,
      },
    }),
});

/** Pre-warms the signed-in person's app token and cloud bundle check in parallel while the app's frame boots. */
export function warmBackend(app: BackendApp): void {
  if (!declares(app)) return;
  void loadAccount().then((acct) => {
    if (acct.status !== "signed-in") return;
    void appToken(app.did).catch(() => {});
    void ensureUploaded(app.did, uploadOf(app)).catch(() => {});
  });
}

/** The user's LiveWorkers of this app on every host, as the app's appos.liveWorkers.list() sees them; [] when none answers. */
export async function listLiveWorkers(app: BackendApp): Promise<LiveWorkerEntry[]> {
  const res = await routeLiveWorker(app, { method: "GET", path: "/actors", headers: new Headers() }, cloudSide(app)).catch(() => undefined);
  if (!res?.ok) return [];
  return ((await res.json()) as { actors: LiveWorkerEntry[] }).actors;
}

/**
 * Home's own calls on a LiveWorker (Delete, Restore, Delete now), its Trash, opening it to the web (appOS's
 * prompt, App info, Files; src/lib/open-web.ts) and giving it room (src/lib/storage.ts): never an app frame's.
 */
export type ShellCall = "_delete" | "_restore" | "_purge";
const shellOnly = (path: string) => /^\/trash(?:[/?]|$)|^\/actor\/[^/?]+\/_(?:delete|restore|purge|openweb|agents|storage)(?:[/?]|$)/.test(path);

/** A shell call on one LiveWorker, on the host its id names. Throws the host's refusal, as a CloudError. */
export async function liveWorkerCall(app: BackendApp, id: string, call: ShellCall, body?: unknown): Promise<void> {
  const path = `/actor/${id}/${call}`;
  const req = {
    method: "POST",
    path,
    headers: new Headers({ "content-type": "application/json" }),
    body: new TextEncoder().encode(JSON.stringify(body ?? {})).buffer as ArrayBuffer,
  };
  const side = cloudSide(app);
  const res = (await routeLiveWorker(app, req, side)) ?? (await side.fetch(path, req));
  if (res.ok) return;
  const err = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
  throw new CloudError(err?.error ?? "error", err?.message ?? `The host answered ${res.status}.`);
}

/** The shell's Share sheet: a file's people, links and info, as its host answers them. Throws the host's refusal. */
export async function shareCall<T>(app: BackendApp, id: string, call: "_info" | "_members" | "_links" | "_people" | "_openweb" | "_agents" | "_storage", method = "GET", body?: unknown): Promise<T> {
  const path = `/actor/${id}/${call}`;
  const req = {
    method,
    path,
    headers: new Headers(body === undefined ? {} : { "content-type": "application/json" }),
    ...(body === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(body)).buffer as ArrayBuffer }),
  };
  const side = cloudSide(app);
  const res = (await routeLiveWorker(app, req, side)) ?? (await side.fetch(path, req));
  const out = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok || !out) throw new CloudError(out?.error ?? "error", out?.message ?? `The host answered ${res.status}.`);
  return out;
}

/**
 * A file's name as the file itself gives it: its LiveWorker's title() method, through the host's RPC route.
 * Undefined when the class has none, the host refuses, or it takes over 5 s. The shell
 * shows it and keeps no copy.
 */
export async function fileTitle(app: BackendApp, id: string): Promise<string | undefined> {
  const path = `/actor/${id}/_rpc`;
  const req = {
    method: "POST",
    path,
    headers: new Headers({ "content-type": "application/json" }),
    body: new TextEncoder().encode(JSON.stringify({ method: "title", args: [] })).buffer as ArrayBuffer,
    signal: AbortSignal.timeout(5000),
  };
  try {
    const side = cloudSide(app);
    const res = (await routeLiveWorker(app, req, side)) ?? (await side.fetch(path, req));
    if (!res.ok) return undefined;
    const out = (await res.json().catch(() => null)) as { result?: unknown } | null;
    const title = typeof out?.result === "string" ? out.result.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    return title || undefined;
  } catch {
    return undefined;
  }
}

/** This app's LiveWorkers in the user's cloud Trash ([] signed out, or when the app has none there). */
export async function listTrash(app: BackendApp): Promise<TrashEntry[]> {
  if (!declares(app) || (await loadAccount()).status !== "signed-in") return [];
  const res = await cloudSide(app).fetch("/trash", { method: "GET" }).catch(() => undefined);
  if (!res?.ok) return [];
  return ((await res.json()) as { actors: TrashEntry[] }).actors;
}

export interface TrashEntry {
  id: string;
  name: string;
  /** Its title on Home when it was deleted. */
  title?: string;
  /** When it was deleted (ms). */
  deleted: number;
}

/** A new LiveWorker of this app on the default host, made by the shell (`home`: its home file there). Throws the host's refusal. */
export async function newLiveWorker(
  app: BackendApp,
  name: string,
  { home = false, host, title, folder }: { home?: boolean; host?: string; title?: string; folder?: string } = {},
): Promise<LiveWorkerEntry & { host: string }> {
  const res = await createLiveWorker(app, name, cloudSide(app), { home, host, title, folder });
  const body = (await res.json().catch(() => null)) as (LiveWorkerEntry & { host: string; error?: string; message?: string }) | null;
  if (!res.ok || !body) throw new CloudError(body?.error ?? "error", body?.message ?? `The host answered ${res.status}.`);
  return body;
}

/** Whether one of the app server's model calls since `since` (the cloud's ms) was refused, and why. */
async function aiRefusedSince(did: string, since: string): Promise<string | null> {
  const res = await fetch(`/api/cloud/ai/refused?app=${encodeURIComponent(did)}&since=${encodeURIComponent(since)}`, {
    credentials: "same-origin",
    cache: "no-store",
  }).catch(() => undefined);
  if (!res?.ok) return null;
  return ((await res.json().catch(() => null)) as { refused?: string | null } | null)?.refused ?? null;
}

/**
 * What a frame's backend call found about the person's access: an answer, signed out, the sign-in not readable just
 * now, or not a member. `liveWorker`: the LiveWorker the call went to. Other refusals say nothing of it. `role`: their
 * role in it now, on an answer that says it (the cloud's x-appos-role; a WebSocket's opening can't).
 */
type Access = { state: "ok" | "signed-out" | "unreachable" | "not-member"; liveWorker?: string; role?: Role };

const liveWorkerOf = (path: string) => {
  const m = /^\/actor\/([^/?]+)/.exec(path);
  return m ? decodeURIComponent(m[1]) : undefined;
};

/** What an answer to a frame's backend call at `path` says about the person's access. */
async function accessOf(res: Response, path: string): Promise<Access | undefined> {
  const liveWorker = liveWorkerOf(path);
  const at = (state: Access["state"]): Access => ({ state, ...(liveWorker && { liveWorker }) });
  if (res.ok || res.status === 101) {
    const role = res.headers.get("x-appos-role");
    return isRole(role) && liveWorker ? { ...at("ok"), role } : at("ok");
  }
  if (res.status !== 401 && res.status !== 403 && res.status !== 503) return undefined;
  const err = (await res.clone().json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401 && err?.error === "signed-out") return at("signed-out");
  if (res.status === 503 && err?.error === "unreachable") return at("unreachable");
  if (res.status === 403 && err?.error === "not-member" && liveWorker) return at("not-member");
  return undefined;
}

/**
 * Serves one frame's handle port. `current` returns the app as it is now
 * (an update can replace the bundle while it runs). `onAccess` hears what
 * each call found about the person's access. Returns a cleanup.
 */
export function serveBackend(
  port: MessagePort,
  current: () => Promise<BackendApp>,
  onAiRefused?: (refused: string) => void,
  onAccess?: (access: Access) => void,
): () => void {
  const aborts = new Map<number, AbortController>();
  const sockets = new Map<number, WebSocket>();
  // Sockets the app closed while they were still being dialled, and whether the frame went: one that opens after
  // either is closed at once (doSocket's awaits cross tasks).
  const dialling = new Set<number>();
  const closedEarly = new Set<number>();
  let ended = false;
  const send = (m: unknown, transfer: Transferable[] = []) => port.postMessage(m, transfer);

  async function doFetch(m: Extract<Message, { op: "fetch" }>) {
    const abort = new AbortController();
    aborts.set(m.id, abort);
    try {
      const url = backendUrl(m.path);
      const path = url ? pathOf(url) : "";
      const method = typeof m.method === "string" ? m.method.toUpperCase() : "";
      let res: Response;
      if (!url) res = jsonError(400, "bad-path", "Not a backend path.");
      else if (!METHODS.has(method)) res = jsonError(405, "method", `${m.method} is not allowed.`);
      else if (shellOnly(path)) res = jsonError(403, "shell-only", "Only appOS itself deletes, restores, opens files to the web and manages their agents.");
      else if (m.body !== undefined && (!(m.body instanceof ArrayBuffer) || m.body.byteLength > MAX_BODY)) {
        res = jsonError(413, "too-big", "Request bodies are capped at 1 MB.");
      } else {
        const app = await current();
        const headers = new Headers();
        for (const [k, v] of Array.isArray(m.headers) ? m.headers : []) {
          if (typeof k === "string" && typeof v === "string" && !DROPPED.test(k)) headers.set(k, v);
        }
        const body = method === "GET" || method === "HEAD" ? undefined : m.body;
        res =
          (await routeLiveWorker(app, { method, path, headers, body, signal: abort.signal }, cloudSide(app))) ??
          (await sendToCloud(app, url, method, headers, body, abort.signal));
      }
      // workers/cloud/worker.ts AI_REFUSED_HEADER and AI_SINCE_HEADER: for the shell, not the app.
      const refused = res.headers.get("x-appos-ai-refused");
      const since = res.headers.get("x-appos-ai-since");
      if (refused) onAiRefused?.(refused);
      const access = await accessOf(res, path);
      if (access) onAccess?.(access);
      // For the shell, not the app: the page hears its role through appos.onAccess.
      const headers = [...res.headers].filter(([k]) => !/^x-appos-(ai-|role$)/i.test(k));
      send({ op: "head", id: m.id, status: res.status, statusText: res.statusText, headers });
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          send({ op: "chunk", id: m.id, data: value }, [value.buffer]);
        }
      }
      send({ op: "end", id: m.id });
      // A streamed server response makes its model calls as it streams: once it ends, was one refused?
      if (onAiRefused && !refused && since && !res.headers.get("content-length")) {
        const app = await current();
        void aiRefusedSince(app.did, since).then((r) => r && onAiRefused(r));
      }
    } catch (e) {
      if (!abort.signal.aborted) send({ op: "error", id: m.id, code: "network", message: e instanceof Error ? e.message : String(e) });
    } finally {
      aborts.delete(m.id);
    }
  }

  async function doSocket(m: Extract<Message, { op: "ws" }>) {
    const url = backendUrl(m.path);
    const path = url ? pathOf(url) : "";
    dialling.add(m.id);
    try {
      if (!url) throw new CloudError("bad-path", "Not a backend path.");
      const liveWorker = /^\/actor\/([^/?]+)/.exec(path);
      if (liveWorker && parseLiveWorkerId(liveWorker[1])?.host !== "cloud") {
        throw new CloudError("unsupported", "Live connections reach only live files in the cloud for now.");
      }
      const app = await current();
      await checkSignedIn();
      const [bearer, hash] = await Promise.all([
        token(app.did),
        hashOf(app),
        ensureUploaded(app.did, uploadOf(app)),
      ]);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("appos_v", encodeURIComponent(app.version ?? "0"));
      if (app.build !== undefined) url.searchParams.set("appos_b", String(app.build));
      url.searchParams.set("appos_h", hash);
      const own = (Array.isArray(m.protocols) ? m.protocols : []).filter(
        (p) => typeof p === "string" && /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/.test(p) && !p.startsWith("appos"),
      );
      if (ended || closedEarly.delete(m.id)) {
        if (!ended) send({ op: "ws-close", id: m.id, code: 1000, reason: "", clean: true });
        return;
      }
      const ws = new WebSocket(url, ["appos", `appos.bearer.${bearer}`, ...own]);
      ws.binaryType = "arraybuffer";
      sockets.set(m.id, ws);
      ws.onopen = () => {
        const liveWorker = liveWorkerOf(path);
        onAccess?.({ state: "ok", ...(liveWorker && { liveWorker }) });
        send({ op: "ws-open", id: m.id, protocol: ws.protocol === "appos" ? "" : ws.protocol });
      };
      ws.onmessage = (e) => send({ op: "ws-message", id: m.id, data: e.data });
      ws.onclose = (e) => {
        sockets.delete(m.id);
        send({ op: "ws-close", id: m.id, code: e.code, reason: e.reason, clean: e.wasClean });
      };
    } catch (e) {
      const code = (e as { code?: string })?.code;
      const liveWorker = liveWorkerOf(path);
      if (code === "signed-out" || code === "unreachable") onAccess?.({ state: code, ...(liveWorker && { liveWorker }) });
      send({ op: "error", id: m.id, code: code ?? "network", message: e instanceof Error ? e.message : String(e) });
    } finally {
      dialling.delete(m.id);
      closedEarly.delete(m.id);
    }
  }

  port.onmessage = (e: MessageEvent<Message>) => {
    const m = e.data;
    if (!m || typeof m !== "object" || typeof m.id !== "number") return;
    switch (m.op) {
      case "fetch":
        void doFetch(m);
        break;
      case "abort":
        aborts.get(m.id)?.abort();
        aborts.delete(m.id);
        break;
      case "ws":
        void doSocket(m);
        break;
      case "ws-send": {
        const ws = sockets.get(m.id);
        if (ws?.readyState === WebSocket.OPEN && (typeof m.data === "string" || m.data instanceof ArrayBuffer)) ws.send(m.data);
        break;
      }
      case "ws-close":
        if (dialling.has(m.id) && !sockets.has(m.id)) closedEarly.add(m.id);
        try {
          sockets.get(m.id)?.close(typeof m.code === "number" ? m.code : undefined, typeof m.reason === "string" ? m.reason : undefined);
        } catch {
          sockets.get(m.id)?.close();
        }
        break;
    }
  };
  port.start();
  return () => {
    ended = true;
    for (const a of aborts.values()) a.abort();
    for (const ws of sockets.values()) ws.close();
    aborts.clear();
    sockets.clear();
    port.close();
  };
}
