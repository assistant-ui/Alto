// A deploy of the cloud worker resets the AppRunners that are running: Cloudflare applies the new code to a Durable
// Object that hasn't hibernated (one a page polls never does) after the deployment's max delay, and what was in flight
// fails with "Durable Object reset because its code was updated." (Cloudflare: durable-objects/observability/
// troubleshooting). Seen as 500 backend-error on the Board's reads right after each deploy (ER-2717).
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

/**
 * Why a runner ends its facet for a new one (AppRunner #endFacet): a newer build, or its subrequest cap. A call the
 * facet was running rejects with this message, and is answered as a reset: the next try reaches the new facet.
 */
export const FACET_UPGRADED = "upgraded";
export const FACET_RESTARTED = "The LiveWorker restarted; try again.";

/** A reset, or the runner's own replacement of its facet, cut this request off. */
export const isRestart = (e: unknown): boolean => isCodeReset(e) || (e instanceof Error && (e.message === FACET_UPGRADED || e.message === FACET_RESTARTED));

/** The answer to a request a reset cut off: appOS was updating; try again in a second. */
export function resetAnswer(): Response {
  return Response.json(
    { error: "restarting", message: "appOS was updating. Try again." },
    { status: 503, headers: { "Retry-After": "1", "Cache-Control": "no-store", [RUNNER_RESET]: "1" } },
  );
}

const READS = new Set(["GET", "HEAD"]);

/**
 * A request to an AppRunner: `stub` gives a new stub each time, `make` the request. A read that a reset cut off goes
 * once more; anything else, or a second reset, is answered 503 with Retry-After. Other errors are thrown as they came.
 */
export async function toRunner(stub: () => { fetch(request: Request): Promise<Response> }, make: () => Request): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const request = make();
    let res: Response;
    try {
      res = await stub().fetch(request);
    } catch (e) {
      if (!isCodeReset(e)) throw e;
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
