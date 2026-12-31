import { limited } from "./answer-limit";
import { brokeOff, noAnswer, readRefusal } from "./refusal";
import { ShellError } from "../telemetry/shell-error";

/** How long a signed-in request waits for its answer to start before it is sent again. */
const SIGNED_IN_ANSWER_MS = 10_000;

/**
 * A request that goes with the sign-in may renew it: the answer carries the new sign-in cookies, and the refresh
 * token the browser still holds is spent at accounts. If that answer never arrives (a dropped connection, a Mac going
 * to sleep), the browser keeps the spent token, and the next request sends it; accounts takes a spent token as stolen
 * once its 60-second grace is over and ends every Alto sign-in the person has (LIFE-3042: a Board tab's update check
 * on Nov 24, which asked again 95 s later). So the answer's start is waited for SIGNED_IN_ANSWER_MS, and a request
 * that got none, or no connection, is sent once more at once, inside the grace, where the same token gets the same
 * answer. Only the wait for the headers is timed: a large bundle may take as long as it takes to arrive.
 */
export async function signedInFetch(url: string, init: RequestInit = {}, answerMs = SIGNED_IN_ANSWER_MS): Promise<Response> {
  const once = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException("No answer in time.", "TimeoutError")), answerMs);
    try {
      return await fetch(url, { ...init, credentials: "same-origin", signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return await once();
  } catch {
    return once();
  }
}

export class CloudError extends ShellError {
  constructor(
    readonly code: string,
    message: string,
    /** Sent to the app's frame next to the code (version, build, hash). */
    readonly details: Record<string, unknown> = {},
    /**
     * False: nobody decided anything, so asking again may well work (Refusal).
     * "for-all": the cloud decided it, and not for who asks (the sign-in, their storage): it says the same however soon it is asked again.
     */
    readonly answered: boolean | "for-all" = code !== "unreachable",
    /** No answer said what became of it, so a change may be in all the same (lostAnswer). */
    readonly lost = false,
  ) {
    super(message);
  }
}

/** Whether a change that failed with `e` may be in all the same: the connection was lost, or its server broke off under it. */
export const lostAnswer = (e: unknown): boolean => e instanceof TypeError || (e instanceof ShellError && "lost" in e && e.lost === true);

const unanswered = (changes: boolean) => (e: unknown): never => {
  if ((e as { name?: unknown } | null)?.name === "AbortError") throw e;
  throw new CloudError("unreachable", noAnswer(changes ? "once" : "repeatable"), {}, false, changes);
};

function cloudFetch(path: string, init: RequestInit, changes: boolean): Promise<Response> {
  // A device already offline sent nothing.
  const online = navigator.onLine;
  return fetch(`/api/cloud${path}`, { credentials: "same-origin", cache: "no-store", ...init }).catch(unanswered(changes && online));
}

export async function cloudJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const changes = (init.method ?? "GET") !== "GET";
  return cloudAnswer<T>(await cloudFetch(path, init, changes), changes);
}

/** The same, limited: who has a way in to the person's files, and who a handle is. */
export const readSoon = <T>(path: string, then = "Reload the page to try again."): Promise<T> =>
  limited("read", () => new CloudError("unreachable", `The Alto cloud didn't answer. ${then}`), async (signal, heard) => {
    const res = await cloudFetch(path, { signal }, false);
    heard();
    return cloudAnswer<T>(res, false);
  });

/** The JSON of `res`, or a thrown refusal. A body cut off partway is no answer. `changes`: whether the call changes anything, so that no word of what became of it is a lost answer. */
export async function cloudAnswer<T>(res: Response, changes: boolean): Promise<T> {
  const type = res.headers.get("content-type") ?? "";
  // A page where JSON should be: no cloud on this shell ("unavailable"), or with a server error, one that is down.
  if (!type.includes("json")) throw new CloudError(res.status >= 500 ? "unreachable" : "unavailable", `The Alto cloud didn't answer as expected (${res.status}). Try again.`, {}, false, changes && brokeOff(res.status, null));
  const body = (await res.json().catch(unanswered(changes))) as T;
  if (!res.ok) {
    const { code, message, answered } = readRefusal(res.status, body, "unreachable");
    throw new CloudError(code, message, {}, answered && ([401, 403, 507].includes(res.status) || "for-all"), changes && brokeOff(res.status, body as { error?: unknown } | null));
  }
  return body;
}
