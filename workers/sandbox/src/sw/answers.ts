/// <reference lib="webworker" />
import { COMPANION_RELAY, companionOrigin } from "../config";
import { agentSource } from "../inject.ts";
import { EVENT_SOURCE_MARK, eventIds } from "../event-source.ts";
import { withAgent } from "../page-html.ts";
import { toResponse, type RemoteMeta, type StoredResponse } from "../store";
import { NULL_BODY } from "../../../../packages/app-bundle/src/swbn/range";
import { fetchOnAppServer } from "../../../../packages/protocol/src/remote-app-url";
import type { EmptyMessage, EmptyReason } from "../../../../packages/protocol/src/empty-reason";
import { APP_ORIGIN } from "./origin";

declare const self: ServiceWorkerGlobalScope;

const COMPANION_ORIGIN = APP_ORIGIN ? undefined : companionOrigin(self.location.origin);
const FIREFOX = self.navigator.userAgent.includes("Firefox/");
const CHROME = self.navigator.userAgent.includes("Chrome/");
let cachedAgent: { parent: string | null; script: string } | undefined;

/**
 * The agent for this origin's pages (agentSource): they run only in a frame the boot page put them in, one a page of
 * this origin made, or one the recorded parent opened directly. With it, the responder that hands the app's companion
 * origin its bundle.
 */
function agent(parent: string | null): string {
  if (cachedAgent?.parent !== parent) {
    cachedAgent = { parent, script: agentSource(parent, COMPANION_ORIGIN) };
  }
  return cachedAgent.script;
}

/** Answers whose body is still on its way, each with the promise that ends once it is sent or its reader stopped. */
const sending = new WeakMap<Response, Promise<void>>();

/**
 * Keeps this worker up until `work` is done and the answer it gives, if it gives one, is sent (sending). Firefox ends a
 * worker 30 s after its last event, or 60 s with one still open, in the middle of whatever it reads or sends. Its own
 * requests and a port's messages are no events, but a message from a page is one, so this origin's pages are asked for it
 * (inject.ts). All of them are: the one that waits may be a web worker or a frame in the page, and those don't answer.
 * `client`: who waits for the work. Once it is gone, nobody does.
 */
export function stayUp<T>(work: Promise<T>, client?: string): Promise<T> {
  let open = true;
  const done = () => {
    open = false;
    clearInterval(asking);
  };
  const asking = setInterval(async () => {
    // Looked up each time: a page can go without this worker hearing of it, and a message to one in Chrome's
    // back-forward cache, which neither call finds, would drop it from there. The first call isn't waited for: for a web
    // worker it answers only once that has started, and the work may be a script it starts with.
    if (client) void self.clients.get(client).then((found) => found || done());
    const pages = await self.clients.matchAll({ type: "window" });
    if (open) for (const page of pages) page.postMessage({ type: "alto:keep-alive" });
  }, 15_000);
  work.then((answer) => sending.get(answer as Response)).then(done, done);
  return work;
}

/**
 * A server's answer, passed on to a page as it arrives. In Firefox its body goes through this worker, which so knows how
 * long that takes (stayUp). Not in WebKit, which never says that the reader of such a body stopped: the server would go
 * on sending. Firefox says so, but goes on with the request until `stop` ends it. In Chrome and Firefox an EventSource
 * reconnects only if its stream ends cleanly (event-source.ts). Cancellation still travels back to the server.
 */
export function passOn(res: Response, stop?: AbortController, eventStream = false): Response {
  if (!(FIREFOX || (CHROME && eventStream)) || !res.body || NULL_BODY.has(res.status)) return res;
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const answer = new Response(readable, res);
  const sent = eventStream
    ? res.body.pipeTo(writable, { preventAbort: true }).catch(() => writable.close())
    : res.body.pipeTo(writable);
  sending.set(
    answer,
    sent.catch(() => stop?.abort()),
  );
  return answer;
}

/** Offline an EventSource gets no answer, as on a site. Chrome and WebKit then try again. A 502 closes it for good. */
function serverAnswer(res: Response, source?: string): Response {
  return source && res.status >= 400 && !self.navigator.onLine ? Response.error() : res;
}

/** Who asks for a file: a fetch event, or a page that saves one (saveFile). */
export type Asker = Pick<FetchEvent, "request" | "clientId" | "resultingClientId" | "waitUntil">;

/**
 * Serves a path of an app from a URL: the same path on its server, read straight from it (fetchOnAppServer: CORS, so
 * the server must send Access-Control-Allow-Origin: *; AUI-889, no proxy). HTML documents get the log/location agent,
 * unless `save`d.
 */
export async function serveRemote(app: RemoteMeta, url: URL, parent: string | null, save = false): Promise<Response> {
  const source = save ? undefined : url.hash.split(EVENT_SOURCE_MARK)[1];
  const upstream = new URL(app.base);
  upstream.pathname = url.pathname;
  upstream.search = url.search;
  const stop = new AbortController();
  let res: Response;
  try {
    res = await fetchOnAppServer(app.base, upstream, undefined, stop.signal);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return serverAnswer(text(502, `Alto: ${message}`), source);
  }
  const status = res.status;
  const type = res.headers.get("content-type") ?? "application/octet-stream";
  const headers = { "content-type": type, "x-content-type-options": "nosniff" };
  if (NULL_BODY.has(status)) return new Response(null, { status, headers });
  if (!save && isDocument(type)) {
    const page = withAgent(await res.text(), type, headers, { source: agent(parent) });
    return new Response(page.html, { status, headers: page.headers });
  }
  const eventStream = !!source && status === 200 && /^text\/event-stream\s*(;|$)/i.test(type);
  return passOn(new Response(res.body, { status, headers }), stop, eventStream);
}

/**
 * A page that runs the app's scripts, whatever its status (an error page is a page): HTML, or XHTML. Each gets the
 * agent first, which stops it outside the frame its boot page made. (SVG still gets none: frame-policy.md.)
 */
export function isDocument(type: string | undefined): boolean {
  return /^\s*(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(type ?? "");
}

/**
 * Serves a stored response. Pages (isDocument) get the log/location agent, or on a companion origin, which has no
 * shell, the relay that lets this worker ask the app for its pin again (companionRelay).
 */
export async function serve(record: StoredResponse, range: string | null, parent: string | null): Promise<Response> {
  const type = Object.entries(record.headers).find(
    ([k]) => k.toLowerCase() === "content-type",
  )?.[1];
  if (!type || !isDocument(type) || NULL_BODY.has(record.status)) {
    return toResponse(record, range);
  }
  // The app's own Content-Security-Policy headers are kept, each letting the agent's one script run (withAgent).
  const page = withAgent(new TextDecoder().decode(record.body), type, record.headers, APP_ORIGIN ? { src: COMPANION_RELAY } : { source: agent(parent) });
  return new Response(page.html, { status: record.status, headers: page.headers });
}

export function text(status: number, body: string) {
  return new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

/**
 * Hands a request to the page that made it. The Next.js adapter
 * sends route handler requests to the app's server Worker through the backend
 * handle, or runs the server module itself, and model calls to the shell's AI.
 * The response streams back over a MessagePort. One that breaks reads as broken,
 * but to an EventSource (event-source.ts) as ended: then it connects again.
 */
export async function relayToPage(event: Asker): Promise<Response> {
  const request = event.request;
  const client = event.clientId ? await self.clients.get(event.clientId) : undefined;
  if (!client || client.type !== "window") return text(503, "Alto: only the app's page can reach its server.");
  const [url, source] = request.url.split(EVENT_SOURCE_MARK);
  const readIds = source && CHROME ? eventIds() : undefined;
  let lastId: string | undefined;
  const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
  const { port1, port2 } = new MessageChannel();
  return new Promise<Response>((resolve) => {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let settled = false;
    let sent!: () => void;
    const whole = new Promise<void>((done) => (sent = done));
    const close = () => {
      sent();
      port1.close();
    };
    const stream = new ReadableStream<Uint8Array>({
      start: (c) => void (controller = c),
      cancel: () => {
        port1.postMessage({ op: "abort" });
        close();
      },
    });
    // For a page that doesn't listen: one that does says "ack" at once, and its handler may take longer. A page built
    // with an SDK from before that word has this minute for its answer.
    const timer = setTimeout(() => finish(text(504, "Alto: the app's page did not answer.")), 60_000);
    const finish = (res: Response) => {
      clearTimeout(timer);
      if (!settled) resolve(serverAnswer(res, source));
      settled = true;
    };
    request.signal?.addEventListener("abort", () => port1.postMessage({ op: "abort" }), { once: true });
    port1.onmessage = (e) => {
      const m = e.data as { op: string; status?: number; statusText?: string; headers?: [string, string][]; data?: ArrayBuffer; message?: string };
      if (m.op === "ack") clearTimeout(timer);
      else if (m.op === "head") {
        const status = m.status && m.status >= 200 && m.status <= 599 ? m.status : 502;
        const answer = new Response(NULL_BODY.has(status) ? null : stream, { status, statusText: m.statusText, headers: m.headers });
        sending.set(answer, whole);
        finish(answer);
      } else if (m.op === "chunk" && m.data) {
        const piece = new Uint8Array(m.data);
        lastId = readIds?.(piece);
        controller?.enqueue(piece);
      } else if (m.op === "end" || (m.op === "error" && settled && source)) {
        if (lastId !== undefined) client.postMessage({ type: "alto:last-event-id", source, id: lastId });
        controller?.close();
        close();
      } else if (m.op === "error") {
        if (settled) controller?.error(new Error(m.message));
        else finish(text(502, `Alto: ${m.message}`));
        close();
      }
    };
    client.postMessage(
      { type: "alto:server-fetch", url, method: request.method, headers: [...request.headers], body, source },
      body ? [port2, body] : [port2],
    );
  });
}

/**
 * A navigation to a file of no known type (application/octet-stream): every browser saves one, but WebKit takes that
 * type for HTML when it comes from here, and shows the file as text in the app's place. A type it has no name for it saves.
 */
export function asFile(res: Response): Response {
  if (!/^application\/octet-stream\b/i.test(res.headers.get("content-type") ?? "")) return res;
  const headers = new Headers(res.headers);
  headers.set("content-type", "application/x-download");
  return new Response(res.body, { status: res.status, headers });
}

/** The page that tells a parent to boot the app the long way, and why (EmptyReason). Opened by itself, it says what index.html does. */
export function emptyPage(reason: EmptyReason): Response {
  const message = JSON.stringify({ type: "alto:empty", reason } satisfies EmptyMessage);
  return new Response(
    `<!doctype html><title>Alto sandbox</title><body><script>if(parent!==window)parent.postMessage(${message},"*");else document.body.textContent="No app is loaded in this sandbox. Open one from Alto."</script>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
  );
}
