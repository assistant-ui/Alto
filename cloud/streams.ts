// An event stream an app answers with, as one the platform can end (AppRunner #track): when its person's access
// ends, when an agent's token expires (docs/oauth.md, "At a file's address") and when a signed URL does
// (docs/backend.md, "Signed URLs"). Pure; worker.ts keeps the cuts by person.

/**
 * `res` as a stream the platform can end, when it is an event stream (text/event-stream) with a body; undefined for
 * any other answer, which goes out as it is. `cut()` closes it for the client and cancels the app's side. With
 * `until` (epoch ms) it is cut then by itself. `onEnd` runs once, however it ends.
 */
export function endable(res: Response, until?: number, onEnd?: () => void): { res: Response; cut: () => void } | undefined {
  if (!res.body || !(res.headers.get("content-type") ?? "").includes("text/event-stream")) return undefined;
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
