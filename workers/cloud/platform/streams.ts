// An event stream an app answers with, as one the platform can end (AppRunner #track): when its person's access
// ends, when their CLI signs out, when an agent's token or a signed URL expires and when its file is closed to the web. worker.ts
// keeps the cuts by person.
import { REFUSAL_PROTOCOL, refusalOf } from "../../../packages/protocol/src/socket-refusal";

/** Whether an answer is an event stream: the answers endable() can end. */
function isStream(res: Response): boolean {
  return !!res.body && (res.headers.get("content-type") ?? "").includes("text/event-stream");
}

/**
 * Whether an answer stays open past the request: an event stream, or a WebSocket (the 101 upgrade). These are the
 * answers someone's access must still hold for when the app has answered (AppRunner #track); any other is finished.
 */
export function isLongLived(res: Response): boolean {
  return res.status === 101 || isStream(res);
}

/** Drops a long-lived answer refused before it went out: a WebSocket closes (4403), a stream's body is cancelled. */
export function drop(res: Response): void {
  const ws = (res as { webSocket?: { accept(): void; close(code?: number, reason?: string): void } | null }).webSocket;
  if (ws) {
    try {
      ws.accept();
      ws.close(4403, "access changed");
    } catch {
      // Closed already.
    }
  }
  res.body?.cancel().catch(() => {});
}

/** An answer that refuses a page's dial, said on the socket instead: it opens, hears why and closes (socket-refusal.ts). */
export async function saidOnSocket(res: Response): Promise<Response> {
  const { packet, close } = await refusalOf(res);
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send(packet);
  server.close(close, "refused");
  return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": REFUSAL_PROTOCOL } } as ResponseInit);
}

/** cuttable(), for an event stream with a body; undefined for any other answer, which goes out as it is. */
export function endable(res: Response, until?: number, onEnd?: () => void): { res: Response; cut: () => void } | undefined {
  return isStream(res) ? cuttable(res, until, onEnd) : undefined;
}

/**
 * `res` as an answer the platform can end, whatever its type; undefined for one without a body. `cut()` closes it for the
 * client and cancels the app's side. With `until` (epoch ms) it is cut then by itself. `onEnd` runs once, however it ends.
 */
export function cuttable(res: Response, until?: number, onEnd?: () => void): { res: Response; cut: () => void } | undefined {
  if (!res.body) return undefined;
  const reader = res.body.getReader();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    if (ended) return;
    ended = true;
    if (timer !== undefined) clearTimeout(timer);
    onEnd?.();
  };
  const cut = () => {
    end();
    try {
      ctrl.close();
    } catch {
      // Closed already.
    }
    reader.cancel("access").catch(() => {});
  };
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      ctrl = c;
    },
    pull: async (c) => {
      const r = await reader.read().catch(() => ({ done: true as const, value: undefined }));
      if (ended) return;
      if (r.done) {
        end();
        c.close();
      } else c.enqueue(r.value);
    },
    cancel: (reason) => {
      end();
      return reader.cancel(reason);
    },
  });
  // A stream that may last only so long (an agent's token, a signed URL): cut when it expires.
  if (until !== undefined) timer = setTimeout(cut, Math.max(0, until - Date.now()));
  return { res: new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }), cut };
}
