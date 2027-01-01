/**
 * The fetch of every request this CLI makes, so that each has an end: a server may take a connection and never answer. Who
 * waits on purpose (a stream, a tool's call with its own time) gives a `signal`, and ends it by that.
 */

/** How long a server may take to begin its answer, unless the caller knows that it takes longer. */
const ANSWER_MS = 25_000;
/** How long an answer may stand still once it began. One that still brings bytes, however slowly, is never cut. */
const STILL_MS = 60_000;

/** A request that got no answer in time. Anything but a read may still have been done: it says so, unless it may be sent again (`repeatable`). */
export class NoAnswer extends Error {
  readonly host: string;
  constructor(host: string, maybeDone: boolean) {
    super(`${host} didn't answer in time${maybeDone ? ", so this may or may not have happened. Check before doing it again." : "."}`);
    this.host = host;
  }
}
/** A fetch for requests that do no harm twice, or whose sender says itself that they may have happened. */
export const repeatable = (fetcher: typeof globalThis.fetch): typeof globalThis.fetch => (input, init) =>
  fetcher(input, init).catch((error: unknown) => {
    throw error instanceof NoAnswer ? new NoAnswer(error.host, false) : error;
  });

async function ended(input: RequestInfo | URL, init?: RequestInit, answerMs = ANSWER_MS): Promise<Response> {
  const body = init?.body;
  // A file sent may take long itself: Node gives its answer 5 minutes from when it is all sent.
  if (init?.signal || (body && typeof body !== "string" && !(body instanceof URLSearchParams))) return globalThis.fetch(input, init);
  const late = new AbortController();
  const end = (ms: number) => setTimeout(() => late.abort(new NoAnswer(new URL(input instanceof Request ? input.url : input).host, !/^(GET|HEAD)$/i.test(init?.method ?? "GET"))), ms).unref();
  let timer = end(answerMs);
  try {
    const response = await globalThis.fetch(input, { ...init, signal: late.signal });
    if (!response.body) return response;
    const again = () => {
      clearTimeout(timer);
      timer = end(STILL_MS);
    };
    again();
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, into) {
          again();
          into.enqueue(chunk);
        },
        flush: () => clearTimeout(timer),
      }),
    );
    return new Response(body, response);
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}
export { ended as fetch };
