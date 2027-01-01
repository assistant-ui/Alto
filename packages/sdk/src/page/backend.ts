import { appAnswer, bodiless, PLATFORM_HEADERS } from "./answer.ts";
import { parentOrigin } from "./parent-origin.ts";
import { callTarget, directFetch } from "./dbat.ts";
import { hostOrigin } from "../../../protocol/src/file-host.ts";
import { CloudError } from "./cloud-error.ts";
import { ask } from "./shell-ask.ts";
import { type Hello, getHello } from "./hello.ts";
import { directBackend, shellIsHome } from "./backend-direct.ts";
import { liveWorkerPathOf, explain } from "./sheets.ts";
import { onAbort } from "./on-abort.ts";

/** Request bodies through the handle, like the cloud's own cap. */
export const MAX_BODY = 1024 * 1024;

// --- The shell's port: Alto's controls (controlCall) and what the shell hears of the app's own calls ("seen")

type Wire =
  | { op: "head"; id: number; status: number; statusText: string; headers: [string, string][] }
  | { op: "chunk"; id: number; data: Uint8Array }
  | { op: "end"; id: number }
  | { op: "error"; id: number; code: string; message: string };

interface Pending {
  head?: (res: Response) => void;
  fail?: (e: Error) => void;
  stream?: ReadableStreamDefaultController<Uint8Array>;
  /** Stops listening for the caller's abort. */
  over?: () => void;
}

let port: Promise<MessagePort> | undefined;
let nextId = 0;
const pending = new Map<number, Pending>();

/** The call has ended: nothing waits for it any more. */
function end(id: number) {
  pending.get(id)?.over?.();
  pending.delete(id);
}

function onWire(e: MessageEvent) {
  const m = e.data as Wire;
  const p = pending.get(m?.id);
  if (!p) return;
  switch (m.op) {
    case "head": {
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => void (p.stream = c),
        cancel: () => {
          end(m.id);
          void port?.then((pt) => pt.postMessage({ op: "abort", id: m.id }));
        },
      });
      p.head?.(new Response(bodiless(m.status) ? null : stream, { status: m.status, statusText: m.statusText, headers: m.headers }));
      p.head = p.fail = undefined;
      break;
    }
    case "chunk":
      p.stream?.enqueue(m.data);
      break;
    case "end":
      end(m.id);
      try {
        p.stream?.close();
      } catch {
        /* cancelled */
      }
      break;
    case "error": {
      end(m.id);
      const err = new CloudError(m.code, m.message);
      if (p.fail) p.fail(err);
      else p.stream?.error(err);
      break;
    }
  }
}

/** The port to the shell, set up on first use and pipelined so the first call doesn't wait on alto:backend:reply. */
function bridge(): Promise<MessagePort> {
  if (window.parent === window) return Promise.reject(new CloudError("no-shell", "Open this app from Alto."));
  if (!port) {
    const channel = new MessageChannel();
    channel.port1.onmessage = onWire;
    const ready = Promise.resolve(channel.port1);
    port = ready;
    ask("alto:backend", {}, 20_000, [channel.port2]).catch((e: unknown) => {
      if (port === ready) port = undefined;
      channel.port1.close();
      const err = e instanceof CloudError ? e : new CloudError("unavailable", e instanceof Error ? e.message : String(e));
      for (const [id, p] of [...pending]) {
        end(id);
        if (p.fail) p.fail(err);
        else p.stream?.error(err);
      }
    });
  }
  return port;
}

/** A backend path: "/actors", "/actor/cloud-Board-x/sw". Never a URL. */
export function backendPath(input: string | Request): string {
  let path: string;
  if (typeof input === "string") path = input;
  else {
    // A Request made from a path resolves against this page; only that is accepted.
    const u = new URL(input.url);
    if (u.origin !== location.origin) throw new TypeError("backend.fetch takes a backend path, not another site's URL.");
    path = u.pathname + u.search;
  }
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new TypeError(`backend.fetch takes a path like "/actor/<id>/x", not ${JSON.stringify(path)}.`);
  }
  return path;
}

/**
 * A body's bytes, with the type its encoding gives it (a FormData's multipart boundary, a URLSearchParams' form type,
 * a Blob's own type): the same encoding, so the type matches the bytes. Ends early when the signal aborts.
 */
export async function bodyBytes(
  body: BodyInit | null | undefined,
  signal: AbortSignal | null | undefined,
): Promise<{ bytes?: ArrayBuffer; type?: string | null }> {
  if (body === null || body === undefined) return {};
  const encoded = new Response(body);
  const read = encoded.arrayBuffer();
  let over = () => {};
  const bytes = signal
    ? await Promise.race([
        read,
        new Promise<never>((_, reject) => {
          const stop = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
          if (signal.aborted) stop();
          else over = onAbort(signal, stop);
        }),
      ]).finally(() => over())
    : await read;
  if (bytes.byteLength > MAX_BODY) throw new CloudError("too-big", "Request bodies are capped at 1 MB.", 413);
  return { bytes, type: encoded.headers.get("content-type") };
}

/**
 * One of the app's own calls (backend.fetch's data): straight to the host it reaches (callTarget) with the app's token from it.
 * The shell and the person hear of the answer (ownAnswer). Rejects with a CloudError when there is no host to ask
 * ("no-broker"), the host wants the person first, or the page's host isn't the file's ("wrong-host").
 */
export async function ownCall(path: string, init: { method: string; headers: Headers; body?: ArrayBuffer; signal?: AbortSignal | null }): Promise<Response> {
  const h = await getHello();
  if (await shellIsHome(h, path)) return portCall(path, init.method, init.headers, init.body, init.signal);
  const res = await directBackend(h, path).then((b) => directFetch(b, path, init)).catch((e: unknown) => signInFirst(h, path, e));
  return ownAnswer(h, path, res);
}

/**
 * The host's answer to one of the app's own calls, however it was sent, as the app gets it. The shell hears only what it
 * shows the person (the access the answer says, an AI call it refused), and the same sheets show for what the person can
 * act on.
 */
export async function ownAnswer(h: Hello, path: string, res: Response): Promise<Response> {
  const err = res.ok ? undefined : await errorOf(res.clone());
  tellSeen(h, path, res.status, {
    ...(err ? { error: err.code } : {}),
    ...Object.fromEntries(PLATFORM_HEADERS.flatMap((k) => (res.headers.has(k) ? [[k, res.headers.get(k)]] : []))),
  });
  if (err) explain(err, liveWorkerPathOf(path));
  return appAnswer(res);
}

/** Tells the shell that the host answered one of the app's own calls, and how. A site's page isn't told. */
export function tellSeen(h: Hello, path: string, status: number, said: Record<string, string | null> = {}): void {
  if (h.site) return;
  void bridge()
    .then((pt) => pt.postMessage({ op: "seen", path, status, ...said }))
    .catch(() => {});
}

/** An own call that got no token, thrown on; signed out of the shell's own host, with the shell's sheet and its Sign in. */
export function signInFirst(h: Hello, path: string, e: unknown): never {
  if (e instanceof CloudError && e.code === "login_required" && !h.site && callTarget(h, path, parentOrigin())?.host === hostOrigin(parentOrigin())) explain(new CloudError("signed-out", e.message, 401), liveWorkerPathOf(path));
  throw e;
}

/** One call over the shell's port: Alto's controls, and the app's data on a host whose own page is the shell (shellIsHome). */
export async function portCall(path: string, method: string, headers: Headers, body: ArrayBuffer | undefined, signal: AbortSignal | null | undefined): Promise<Response> {
  const pt = await bridge();
  // Cancelled while the body was read or the bridge opened: nothing is sent. From here to the post, no await.
  signal?.throwIfAborted();
  const id = ++nextId;
  return new Promise<Response>((resolve, reject) => {
    const over = onAbort(signal, () => {
      const p = pending.get(id);
      pending.delete(id);
      pt.postMessage({ op: "abort", id });
      const reason = signal!.reason ?? new DOMException("Aborted", "AbortError");
      if (p?.fail) p.fail(reason);
      else {
        try {
          p?.stream?.error(reason);
        } catch {
          /* already closed */
        }
      }
    });
    pending.set(id, { head: resolve, fail: reject, over });
    pt.postMessage({ op: "fetch", id, method, path, headers: [...headers], body }, body ? [body] : []);
  });
}

export type Init = RequestInit & { json?: unknown };

export async function errorOf(res: Response): Promise<CloudError | undefined> {
  try {
    const b = (await res.json()) as { error?: string; message?: string } & Record<string, unknown>;
    if (typeof b.error === "string") return new CloudError(b.error, b.message ?? b.error, res.status, b);
  } catch {
    /* not JSON */
  }
  return undefined;
}
