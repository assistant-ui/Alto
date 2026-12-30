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
// Unless the runner says the app never got it (Unreached, CallUnrun): then any call goes once more, where it can be sent again.

/** Set by a runner on the 503 it answers when a reset cut a request off; the edge reads it and takes it off. */
export const RUNNER_RESET = "x-alto-runner-reset";
/** RUNNER_RESET's value when none of the app's code ran for the request (Unreached, CallUnrun). */
const UNRUN = "unrun";
/**
 * On a webhook delivery to a runner: its body is wanted back, should the app never get it (toWebhook). On the answer: this
 * is that body, of so many bytes.
 */
export const DELIVERY_BACK = "x-alto-delivery-back";
/**
 * How long such a call waits before it goes again: the object it found starts anew (AppRunner #startAnew), or a load of
 * the app's code was cut off, which isn't asked for again before loads.ts AGAIN_MS.
 */
const UNRUN_WAIT_MS = 1_100;

/** Cloudflare's reset of a Durable Object whose code was updated while it ran. An overloaded object's errors never count. */
function isCodeReset(e: unknown): boolean {
  return e instanceof Error && (e as { overloaded?: unknown }).overloaded !== true && e.message.includes("reset because its code was updated");
}

/** An error's message. One that came from another Worker may have its name in front (seen between two in wrangler dev). */
const messageOf = (e: Error): string => e.message.replace(/^(Error: )+/, "");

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
function isDropped(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const flags = e as { retryable?: unknown; overloaded?: unknown };
  return flags.overloaded !== true && (flags.retryable === true || messageOf(e) === CONNECTION_LOST || e.message.includes(OBJECT_GONE));
}

/**
 * Why a runner ends its facet for a new one (AppRunner #endFacet): a newer build, or its subrequest cap. A call the
 * facet was running rejects with this message, and is answered as a reset: the next try reaches the new facet.
 */
export const FACET_UPGRADED = "upgraded";
export const FACET_RESTARTED = "The LiveWorker restarted; try again.";

/** What a load of an app's code fails with when a reset or a dropped connection cut it off (loads.ts). */
export const LOAD_CUT = "Alto was interrupted as it loaded this app's code; try again.";

/** A call that reached no code of the app: its object starts anew, and the call may be made again, whatever it does. */
export class CallUnrun extends Error {
  constructor() {
    super(FACET_RESTARTED);
  }
}

/** The runner's own words: its ends of a facet, and a load that was cut off. */
const OWN_ENDS = new Set([FACET_UPGRADED, FACET_RESTARTED, LOAD_CUT]);

/**
 * A reset, a dropped connection, or the runner's own replacement of its facet, cut this request off. The one question
 * callers ask: which of them it was changes nothing. An app's own fetch that lost its connection matches too, so whoever
 * tries again on it needs a bound of its own.
 */
export const isRestart = (e: unknown): boolean =>
  isCodeReset(e) || isDropped(e) || (e instanceof Error && OWN_ENDS.has(messageOf(e)));

/**
 * One of our Durable Objects still runs the version before the caller's, for the minutes a deploy takes: it lacks a
 * method the caller has. Workers' own words for that, whole: an app's "… is not a function" is the app's error.
 */
export const isOldObject = (e: unknown): boolean => e instanceof Error && /^(?:TypeError: )?The RPC receiver does not implement the method "\w+"\.$/.test(messageOf(e));

const READS = new Set(["GET", "HEAD"]);

/**
 * The answer to a `method` request a reset or a dropped connection cut off: a read goes again in a second. Nothing here
 * knows how far any other got, so it may have been done, and doing it again may do it twice. A call relayed in a POST
 * (a connection's) has its own method in the body: whoever relays it says the words (connections/account.ts).
 */
export function cutAnswer(method: string, unrun = false): Response {
  const message = READS.has(method) || unrun ? "Alto was interrupted. Try again." : "Alto was interrupted. This may have gone through: check before you try again.";
  return Response.json({ error: "restarting", message }, { status: 503, headers: { "Retry-After": "1", "Cache-Control": "no-store" } });
}

/** A runner's cutAnswer, marked for the edge (toRunner). */
export function resetAnswer(method: string, unrun = false): Response {
  const res = cutAnswer(method, unrun);
  res.headers.set(RUNNER_RESET, unrun ? UNRUN : "1");
  return res;
}

/**
 * A webhook delivery to an AppRunner, by `send`. Its sender may not send it twice (GitHub doesn't by itself), so one the
 * app never got goes once more. The edge keeps no body for that, which anyone could make it do for any address: the
 * runner, which reads it only once it knows the address and its rate, gives it back.
 */
export async function toWebhook(send: (headers: Headers, body: BodyInit | null) => Promise<Response>, request: Request, headers: Headers): Promise<Response> {
  headers.set(DELIVERY_BACK, "1");
  const res = await send(headers, request.body);
  const bytes = res.headers.get(DELIVERY_BACK);
  if (bytes === null) return res;
  const body = await res.arrayBuffer().catch(() => undefined);
  // The object ended before all of it was back.
  if (body?.byteLength !== Number(bytes)) return cutAnswer(request.method, true);
  await new Promise((go) => setTimeout(go, UNRUN_WAIT_MS));
  const again = new Headers(headers);
  for (const k of [DELIVERY_BACK, "content-length", "transfer-encoding"]) again.delete(k);
  return send(again, body);
}

/**
 * A request to an AppRunner: `stub` gives a new stub each time, `make` the request. A read that a reset or a dropped
 * connection cut off goes once more, and so does a call the app never got when `whole`: `make` gives its
 * body each time (or it has none), not a stream that is gone. Anything else, or a second reset, is answered 503 with
 * Retry-After. Other errors are thrown as they came.
 */
export async function toRunner(stub: () => { fetch(request: Request): Promise<Response> }, make: () => Request, { whole }: { whole: boolean }): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const request = make();
    let res: Response;
    try {
      res = await stub().fetch(request);
    } catch (e) {
      if (!isRestart(e)) throw e;
      res = resetAnswer(request.method);
    }
    const reset = res.headers.get(RUNNER_RESET);
    if (reset === null) return res;
    const unrun = reset === UNRUN;
    console.log(JSON.stringify({ src: "alto-cloud", event: "runner-reset", method: request.method, attempt, ...(unrun ? { unrun } : {}) }));
    if (attempt === 0 && (READS.has(request.method) || (unrun && whole))) {
      await res.body?.cancel().catch(() => {});
      if (unrun) await new Promise((go) => setTimeout(go, UNRUN_WAIT_MS));
      continue;
    }
    const out = new Response(res.body, res);
    out.headers.delete(RUNNER_RESET);
    return out;
  }
}
