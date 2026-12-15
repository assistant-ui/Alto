// A deploy of the cloud worker resets the AppRunners that are running: Cloudflare applies the new code to a Durable
// Object that hasn't hibernated (one a page polls never does) after the deployment's max delay, and what was in flight
// fails with "Durable Object reset because its code was updated." (Cloudflare: durable-objects/observability/
// troubleshooting). Seen as 500 backend-error on the Board's reads right after each deploy (ER-2717).
//
// A Durable Object call Cloudflare dropped on its own ("Network connection lost.", or any error it marks retryable) is
// answered the same way: the object behind it is fine, and the next try reaches it (ER-3224). So is a call through a stub
// whose object shut down (a deploy, an eviction): the next stub reaches the new instance (ER-3449).
//
// The error reaches the edge two ways: the stub's fetch throws it, or the runner catches it from its facet and answers
// resetAnswer(). Either way a read (GET, HEAD) goes once more on a new stub (Cloudflare: never reuse a stub that
// threw), which reaches the new code; anything else may have taken effect already, so it gets 503 with Retry-After.

/** Set by a runner on the 503 it answers when a reset cut a request off; the edge reads it and takes it off. */
export const RUNNER_RESET = "x-appos-runner-reset";

/** Cloudflare's reset of a Durable Object whose code was updated while it ran. An overloaded object's errors never count. */
export function isCodeReset(e: unknown): boolean {
  return e instanceof Error && (e as { overloaded?: unknown }).overloaded !== true && e.message.includes("reset because its code was updated");
}

/** What Workers throws when the connection under a call (to a Durable Object, a facet, a service) dropped mid-call. */
export const CONNECTION_LOST = "Network connection lost.";

/**
 * What Workers throws on a call through a stub whose Durable Object shut down ("Connection closed: this Durable Object
 * instance is no longer active. Reconnect or retry the request."): it restarts, and a new stub reaches the new instance
 * (Cloudflare: durable-objects/concepts/durable-object-lifecycle).
 */
export const OBJECT_GONE = "this Durable Object instance is no longer active";

/**
 * A call Cloudflare dropped for reasons of its own, not the code's: the connection was lost, the object shut down under
 * it, or the error is one it marks `retryable` (Cloudflare: durable-objects/best-practices/error-handling). An
 * overloaded object's errors never count: trying again makes that worse.
 */
export function isDropped(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const flags = e as { retryable?: unknown; overloaded?: unknown };
  return flags.overloaded !== true && (flags.retryable === true || e.message === CONNECTION_LOST || e.message.includes(OBJECT_GONE));
}

/**
 * Why a runner ends its facet for a new one (AppRunner #endFacet): a newer build, or its subrequest cap. A call the
 * facet was running rejects with this message, and is answered as a reset: the next try reaches the new facet.
 */
export const FACET_UPGRADED = "upgraded";
export const FACET_RESTARTED = "The LiveWorker restarted; try again.";

/** A reset, a dropped connection, or the runner's own replacement of its facet, cut this request off. */
export const isRestart = (e: unknown): boolean =>
  isCodeReset(e) || isDropped(e) || (e instanceof Error && (e.message === FACET_UPGRADED || e.message === FACET_RESTARTED));

/** The answer to a request a reset or a dropped connection cut off: try again in a second. */
export function cutAnswer(): Response {
  return Response.json({ error: "restarting", message: "appOS was interrupted. Try again." }, { status: 503, headers: { "Retry-After": "1", "Cache-Control": "no-store" } });
}

/** A runner's cutAnswer, marked for the edge (toRunner). */
export function resetAnswer(): Response {
  const res = cutAnswer();
  res.headers.set(RUNNER_RESET, "1");
  return res;
}

const READS = new Set(["GET", "HEAD"]);

/**
 * A request to an AppRunner: `stub` gives a new stub each time, `make` the request. A read that a reset or a dropped
 * connection cut off goes once more; anything else, or a second reset, is answered 503 with Retry-After. Other errors are thrown as they came.
 */
export async function toRunner(stub: () => { fetch(request: Request): Promise<Response> }, make: () => Request): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const request = make();
    let res: Response;
    try {
      res = await stub().fetch(request);
    } catch (e) {
      if (!isCodeReset(e) && !isDropped(e)) throw e;
      res = resetAnswer();
    }
    if (res.headers.get(RUNNER_RESET) === null) return res;
    console.log(JSON.stringify({ src: "appos-cloud", event: "runner-reset", method: request.method, attempt }));
    if (attempt === 0 && READS.has(request.method)) {
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const out = new Response(res.body, res);
    out.headers.delete(RUNNER_RESET);
    return out;
  }
}
