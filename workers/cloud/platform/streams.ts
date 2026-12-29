// An event stream an app answers with, as one the platform can end (AppRunner #track): when its person's access
// ends, when an agent's token expires, when a signed URL does and when its file is closed to the web. Pure; worker.ts
// keeps the cuts by person.

/** Whether an answer is an event stream: the answers endable() can end. */
export function isStream(res: Response): boolean {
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

/**
 * `res` as a stream the platform can end, when it is an event stream (text/event-stream) with a body; undefined for
 * any other answer, which goes out as it is. `cut()` closes it for the client and cancels the app's side. With
 * `until` (epoch ms) it is cut then by itself. `onEnd` runs once, however it ends.
 */
export function endable(res: Response, until?: number, onEnd?: () => void): { res: Response; cut: () => void } | undefined {
  if (!res.body || !isStream(res)) return undefined;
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
