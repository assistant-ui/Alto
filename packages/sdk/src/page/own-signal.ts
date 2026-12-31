// fetch with a signal of this call's own. Safari keeps a signal that follows another (AbortSignal.any, a Request's) for good
// once fetch was given it, and the whole page with it, also when the call has long ended (on-abort.ts). The caller's
// signal is only listened to here, until the answer is read to its end, fails, is dropped, or the page goes. No export of
// the package.
import { bodiless } from "./answer.ts";
import { onAbort } from "./on-abort.ts";

/**
 * Answers nobody read and nobody holds any more: their caller's signal is let go. By the source of the stream made here,
 * never by the browser's own body: Safari collects that object while its reader still reads.
 */
const dropped = new FinalizationRegistry<() => void>((over) => over());

/** Whether this browser makes streams of bytes, as a fetched body is (Safari from 26). */
const BYTES = (() => {
  try {
    return !!new ReadableStream({ type: "bytes" });
  } catch {
    return false;
  }
})();

/** `body` passed on as it is read, `over` run as it ends, fails or is cancelled, or is dropped unread. */
function untilRead(body: ReadableStream<Uint8Array>, over: () => void): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const source = {
    /** `to`: a stream of bytes' controller; a plain one has all of it but `byobRequest`. */
    async pull(to: ReadableByteStreamController) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            over();
            to.close();
            // A read into the reader's own buffer waits for this word of the end.
            to.byobRequest?.respond(0);
            return;
          }
          if (value.byteLength) return to.enqueue(value as Uint8Array<ArrayBuffer>);
        }
      } catch (e) {
        over();
        to.error(e);
      }
    },
    cancel(why: unknown) {
      over();
      return reader.cancel(why);
    },
  };
  // The stream holds its source for as long as it can be read.
  dropped.register(source, over);
  const cancel = (why: unknown) => source.cancel(why);
  // Nothing is read ahead of the app, as with the body itself.
  return BYTES
    ? new ReadableStream({ type: "bytes", pull: (to) => source.pull(to), cancel })
    : new ReadableStream<Uint8Array>({ pull: (to) => source.pull(to as unknown as ReadableByteStreamController), cancel }, { highWaterMark: 0 });
}

/** `fetch(url, init)`, which `signal` stops as it would there, also half-way through the answer. */
export async function fetchUntil(url: string | URL, init: Omit<RequestInit, "signal">, signal: AbortSignal | null | undefined): Promise<Response> {
  if (!signal) return fetch(url, init);
  signal.throwIfAborted();
  const own = new AbortController();
  const over = onAbort(signal, () => own.abort(signal.reason));
  try {
    const res = await fetch(url, { ...init, signal: own.signal });
    // Nothing to read, or nothing a page may (a redirect not followed: status 0).
    if (!res.body || bodiless(res.status) || res.status < 200) {
      over();
      return res;
    }
    return new Response(untilRead(res.body, over), { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (e) {
    over();
    throw e;
  }
}
