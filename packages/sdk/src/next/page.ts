// The page side of a Next.js app or a Vite app with a server. Both builds
// put this classic script first in every page's <head>. Alto serves the
// bundle's files (GET only), so this answers the app's other requests:
// - The sandbox's service worker hands this page every request to a route
//   handler (the manifest's alto.server.routes). Inside Alto they go to the
//   app's server Worker in the Alto cloud through the backend handle, and
//   only there: signed out they answer 401 sign-in-required (the client shows
//   "Sign in to continue"), and with the cloud down or absent 503
//   cloud-unavailable. Only with no Alto shell (a tab of its own, or a
//   site's embed through @alto-os/shell) does the page run the same module itself
//   (/_alto/server.js, `export default { fetch }`).
// - Requests to the Vercel AI Gateway with Alto's key, from that module
//   running here, reach this page the same way and go to the shell's AI.
// - A page in a frame of the app's own (workers/sandbox/src/frame-policy.md)
//   hands both up to the page around it: only the app's top page has the shell.
// - The router's RSC requests (header `rsc: 1`) get the prerendered
//   payloads, so client navigation works between static pages.
// @alto-os/sdk loads on first use: it reads the document when it starts.
import { AI_GATEWAY_HOST, ALTO_GATEWAY_KEY, gatewayError } from "../../../protocol/src/ai-gateway.ts";
import { SERVER_REDIRECT_HEADER } from "../../../protocol/src/cloud-headers.ts";
import { parentOrigin } from "../page/parent-origin.ts";

const client = () => import("../index.ts");

/** `env`: the app's settings. They stay in the cloud, so here it is empty. */
type Server = { fetch(request: Request, env: Record<string, never>): Promise<Response> };

interface Relayed {
  type: "alto:server-fetch";
  url: string;
  method: string;
  headers: [string, string][];
  body?: ArrayBuffer;
}

/** Platform answers that mean the cloud can't serve this app now, or here at all. */
const CLOUD_DOWN = new Set(["no-broker", "temporarily_unavailable", "unavailable", "unreachable", "timeout", "cloud-unavailable", "no-cloud", "sign-in-not-configured"]);
const cloudUnavailable = () =>
  Response.json({ error: "cloud-unavailable", message: "The Alto cloud can't run this app's server right now." }, { status: 503 });
const signInRequired = () => Response.json({ error: "sign-in-required", message: "Sign in to Alto to use this app." }, { status: 401 });

const SERVER_URL = "/_alto/server.js";
let server: Promise<Server> | undefined;
const local = () => (server ??= import(SERVER_URL).then((m: { default: Server }) => m.default));

/**
 * Whether Alto's shell runs this page. None in a tab of its own, or in a site's embed: @alto-os/shell says `site` in
 * its hello. Alto's shell always answers hello, as itself (one that doesn't answer counts as the shell: its requests
 * then fail as the cloud's).
 */
let shell: Promise<boolean> | undefined;
const inShell = () =>
  (shell ??= window.parent === window ? Promise.resolve(false) : client().then(async ({ alto }) => !(await alto.onSite())));

/**
 * The redirect the cloud told in SERVER_REDIRECT_HEADER, as the route answered it: the browser follows it for the app's
 * fetch, the service worker for a download. A path is one on the address the cloud gave the server: this page's origin.
 */
function redirectOf(res: Response): Response | undefined {
  const [, status, to] = /^(30[12378]) (\S+)$/.exec(res.headers.get(SERVER_REDIRECT_HEADER) ?? "") ?? [];
  if (!to) return undefined;
  const headers = new Headers(res.headers);
  headers.delete(SERVER_REDIRECT_HEADER);
  headers.set("location", to.startsWith("/") ? location.origin + to : to);
  return new Response(null, { status: Number(status), headers });
}

/** A route handler request: the app's server Worker in the cloud inside Alto, else the module in this page. */
async function serverFetch(request: Request, signal: AbortSignal): Promise<Response> {
  const { CloudError, backend } = await client();
  if (!(await inShell())) return (await local()).fetch(request, {});
  const url = new URL(request.url);
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.clone().arrayBuffer();
  const headers = new Headers(request.headers);
  headers.set(SERVER_REDIRECT_HEADER, "1");
  try {
    const res = await backend.fetch(`/server${url.pathname}${url.search}`, { method: request.method, headers, body, signal });
    const redirect = redirectOf(res);
    if (redirect) return redirect;
    const type = res.headers.get("content-type") ?? "";
    if (res.status < 400 || !type.includes("json")) return res;
    const code = ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
    if (code === "signed-out") return signInRequired();
    if (typeof code === "string" && CLOUD_DOWN.has(code)) return cloudUnavailable();
    return res;
  } catch (e) {
    if (signal.aborted || !(e instanceof CloudError)) throw e;
    // The shell's host gave no token because nobody is signed in: no broker, with the shell's word on why (401), or the
    // broker's own word.
    if (e.code === "signed-out" || e.code === "login_required" || (e.code === "no-broker" && e.status === 401)) return signInRequired();
    if (CLOUD_DOWN.has(e.code)) return cloudUnavailable();
    // Any other failure (a body too big) is this request's error.
    throw e;
  }
}

/** Alto's AI gateway in the page: the Vercel gateway protocol, served by the shell's AI. */
async function gatewayFetch(request: Request): Promise<Response> {
  if (request.headers.get("authorization") !== `Bearer ${ALTO_GATEWAY_KEY}`) {
    return gatewayError(401, "authentication_error", "Alto answers AI gateway calls made with its own key only.");
  }
  if (request.method !== "POST" || !/\/language-model$/.test(new URL(request.url).pathname)) {
    return gatewayError(404, "not_found", "Alto's AI gateway serves language models only.");
  }
  // "anthropic/claude-…" names the shell's own models; others are a hint it maps to its default.
  const id = (request.headers.get("ai-language-model-id") ?? "default").replace(/^anthropic\//, "");
  // Signals and headers stay on this side; the rest is the call.
  const { abortSignal: _signal, headers: _headers, includeRawChunks: _raw, ...options } = (await request.json()) as Record<string, unknown>;
  const { aiCall } = await client();
  const stream = aiCall(options, id === "default" ? undefined : id, request.signal);
  if (request.headers.get("ai-language-model-streaming") !== "true") {
    try {
      return Response.json(await collect(stream));
    } catch (e) {
      const err = e as { code?: string; message?: string };
      const type = err.code === "rate-limited" ? "rate_limit_exceeded" : err.code === "bad-request" ? "invalid_request_error" : "failed_dependency";
      return gatewayError(err.code === "rate-limited" ? 429 : err.code === "bad-request" ? 400 : 424, type, err.message ?? String(e));
    }
  }
  const enc = new TextEncoder();
  const body = stream.pipeThrough(
    new TransformStream<{ type: string; error?: unknown }, Uint8Array>({
      transform(part, controller) {
        const out = part.type === "error" ? { type: "error", error: (part.error as { message?: string })?.message ?? String(part.error) } : part;
        controller.enqueue(enc.encode(`data: ${JSON.stringify(out)}\n\n`));
      },
    }),
  );
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

type Part = { type: string; [key: string]: unknown };

/** A call's stream parts as the gateway's generate result: its content, finish and warnings. */
async function collect(stream: ReadableStream<Part>) {
  const content: Part[] = [];
  const open = new Map<string, { type: "text" | "reasoning"; text: string }>();
  let finish: Part | undefined;
  let warnings: unknown = [];
  const reader = stream.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    const p = r.value;
    if (p.type === "text-start" || p.type === "reasoning-start" || p.type === "text-delta" || p.type === "reasoning-delta") {
      const type = p.type.startsWith("text") ? "text" : "reasoning";
      let part = open.get(type + String(p.id));
      if (!part) {
        part = { type, text: "" };
        open.set(type + String(p.id), part);
        content.push(part);
      }
      if (typeof p.delta === "string") part.text += p.delta;
    } else if (p.type === "stream-start") warnings = p.warnings;
    else if (p.type === "finish") finish = p;
    else if (p.type === "error") throw p.error;
    else if (p.type === "tool-call" || p.type === "tool-result" || p.type === "file" || p.type === "source") content.push(p);
  }
  if (!finish) throw Object.assign(new Error("The model stream ended without finishing."), { code: "unavailable" });
  return { content, finishReason: finish.finishReason, usage: finish.usage, providerMetadata: finish.providerMetadata, warnings };
}

/** Answers one request the service worker relayed, streaming the response back on its port. */
async function answer(m: Relayed, port: MessagePort): Promise<void> {
  const abort = new AbortController();
  port.onmessage = (e) => {
    if ((e.data as { op?: string })?.op === "abort") abort.abort();
  };
  // Before any work: the service worker waits a minute for this word, then as long as the handler takes.
  port.postMessage({ op: "ack" });
  try {
    const request = new Request(m.url, { method: m.method, headers: m.headers, body: m.body, signal: abort.signal });
    const res = new URL(m.url).hostname === AI_GATEWAY_HOST ? await gatewayFetch(request) : await serverFetch(request, abort.signal);
    port.postMessage({ op: "head", status: res.status, statusText: res.statusText, headers: [...res.headers] });
    if (res.body) {
      const reader = res.body.getReader();
      abort.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), { once: true });
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const copy = value.slice();
        port.postMessage({ op: "chunk", data: copy.buffer }, [copy.buffer]);
      }
    }
    port.postMessage({ op: "end" });
  } catch (e) {
    // After an abort too: since the ack, only this page's word ends the request in the service worker.
    port.postMessage({ op: "error", message: e instanceof Error ? e.message : String(e) });
  } finally {
    port.close();
  }
}

type Page = Window & typeof globalThis & { "alto:server-fetch"?: MessageChannel };

/**
 * Where a page takes requests from the app's own pages in its frames. Only pages of this origin reach it, and a request
 * waits in it for a page whose script hasn't run yet. That page's own constructor makes it: a channel of the frame's
 * would end with the frame.
 */
const fromFrames = (page: Page) => (page["alto:server-fetch"] ??= new page.MessageChannel());

/** Answers a request from the service worker or a frame, or hands it up: only the app's top page has the shell. */
function take(e: MessageEvent<Relayed | null>): void {
  const [port] = e.ports;
  if (e.data?.type !== "alto:server-fetch" || !port) return;
  if (parentOrigin() === location.origin) fromFrames(window.parent as Page).port1.postMessage(e.data, [port]);
  else void answer(e.data, port);
}

export function install(): void {
  // A child can create the channel before this page loads. Only a previous install set its listener.
  const { port2 } = fromFrames(window);
  if (port2.onmessage) return;
  port2.onmessage = take;
  const sw = navigator.serviceWorker;
  sw?.addEventListener("message", take);
  // Messages from the service worker wait until the page says it listens.
  sw?.startMessages();

  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (url.origin !== location.origin) return original(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (headers.get("rsc") === "1" && method === "GET") {
      // An exported page (`output: "export"`) names its payload's file, /about.txt, itself. A page can have such a path too.
      if (url.pathname.endsWith(".txt")) {
        const file = await original(input, init);
        if (file.headers.get("content-type")?.startsWith("text/plain")) return file;
      }
      // With the origin in front: a path that begins with "//" would name another host.
      const base = location.origin + (url.pathname === "/" ? "/index" : url.pathname.replace(/\/$/, ""));
      const segment = headers.get("next-router-segment-prefetch");
      const res = await original(segment ? `${base}.segments${segment}.segment.rsc` : `${base}.rsc`);
      // No payload: the router then does a full page load, of this answer's own address. A new Response has none, so it
      // loads the address it asked for, not the .rsc file's.
      if (!res.ok) return new Response(res.body, res);
      return new Response(res.body, { status: 200, headers: { "content-type": "text/x-component" } });
    }
    return original(input, init);
  };
}
