// What an answer of /api/cloud/* that isn't ok says, and what to say when none came, here for everyone who asks there.
import { brokeOff } from "../../../../../packages/protocol/src/cloud-answer";
import { PartError } from "../browser/stale-chunks";
import { ShellError } from "../telemetry/shell-error";

export { brokeOff };

/**
 * Whether the cloud said no on purpose, or gave no answer: accounts or the cloud out of reach, cut off by a deploy,
 * timed out (408) or too busy (429). The status says it, never a list of codes. 501 (this Alto doesn't have that) and 507 (full) are a no, and
 * whatever else means one in the cloud answers with a 4xx.
 */
export const saidNo = (status: number): boolean => (status < 500 ? status !== 408 && status !== 429 : status === 501 || status === 507);

/**
 * Whether an answer that isn't what was asked for says that this Alto has no cloud (or sign-in) at all: its code does, or
 * without one it is a page of its own at that address (2xx) or nothing there (404). Any other error is a moment's (a
 * deploy, too many requests).
 */
export const noneHere = (status: number, error?: unknown): boolean =>
  typeof error === "string" ? error === "no-cloud" || error === "sign-in-not-configured" : (status >= 200 && status < 300) || status === 404;

/** Whether a change that failed with `e` may be in all the same: the connection was lost, or its server broke off under it. */
export const lostAnswer = (e: unknown): boolean => e instanceof TypeError || (e instanceof ShellError && "lost" in e && e.lost === true);

/** Whether a call that failed with `e` never went out, as what threw it says (a CloudError's `unsent`): nothing can have gone through. */
export const neverSent = (e: unknown): boolean => e instanceof ShellError && (e as { details?: { unsent?: unknown } }).details?.unsent === true;

export interface Refusal {
  code: string;
  message: string;
  /** False: nobody decided anything, so asking again may well work. */
  answered: boolean;
}

/** The refusal in a body already read. `noAnswer`: the code its caller's callers know for no answer. */
export function readRefusal(status: number, body: unknown, noAnswer = "unavailable"): Refusal {
  const said = body as { error?: string | { code?: string; type?: string; message?: string }; message?: string } | null | undefined;
  const wrong = `Something went wrong (${status}). Try again.`;
  const error = said?.error;
  // A page of a proxy's on the way says no code: nobody's no.
  const answered = !!error && saidNo(status);
  // The AI gateway's errors name a code where Alto refuses the call, else only the gateway's type.
  if (error && typeof error === "object") return { code: error.code ?? error.type ?? "provider", message: error.message ?? wrong, answered };
  // A 429 names the limit, which its caller may tell the person of.
  return { code: error && (answered || status === 429) ? error : noAnswer, message: said?.message ?? wrong, answered };
}

/** A Refusal, thrown. */
export class RefusalError extends ShellError implements Refusal {
  constructor(
    readonly code: string,
    message: string,
    readonly answered = false,
  ) {
    super(message);
  }
}

/**
 * Whether a call may be sent again. "repeatable": again does nothing twice, whatever became of the first (a read, a
 * removal, a setting set). "once": the first may have gone through, and again would do it twice (something added).
 */
export type Again = "repeatable" | "once";

/** What to say when a request got no answer at all: fetch's own words differ by browser ("Failed to fetch", "Load failed"). */
export const noAnswer = (again: Again = "repeatable", who = "the cloud"): string =>
  again === "once"
    ? `Alto lost its connection to ${who}. This may have gone through: check before you try again.`
    : navigator.onLine
      ? `Alto can't reach ${who} right now. Try again in a moment.`
      : "You're offline. Try again once you're connected.";

/**
 * The ok answer of `sending`, or a RefusalError: its refusal, or noAnswer's words when the connection was lost or `who`
 * broke off under it (brokeOff). With this device offline before, nothing was sent to the cloud. Another `who` may be on
 * this very computer, in reach all the same.
 * A call its own caller aborted throws as it does, and so does one that never went out, as a part of Alto didn't load.
 */
export async function answered(again: Again, sending: Promise<Response>, who?: string): Promise<Response> {
  const may = who || navigator.onLine ? again : "repeatable";
  const lost = () => new RefusalError("unavailable", noAnswer(may, who));
  const res = await sending.catch((e: unknown) => {
    if (neverSent(e)) throw new RefusalError("unavailable", (e as Error).message);
    throw e instanceof RefusalError || e instanceof PartError || (e as { name?: unknown } | null)?.name === "AbortError" ? e : lost();
  });
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (brokeOff(res.status, body)) throw lost();
  const { code, message, answered } = readRefusal(res.status, body);
  throw new RefusalError(code, message, answered);
}

/** answered()'s JSON: one cut off partway is no answer either. */
export async function answeredJson<T>(again: Again, sending: Promise<Response>, who?: string): Promise<T> {
  const res = await answered(again, sending, who);
  return (await res.json().catch(() => {
    throw new RefusalError("unavailable", noAnswer(again, who));
  })) as T;
}

/** The body of an answered() call as it arrives, whose breaking off is no answer either: an error in Alto's words. */
export function answeredBody(again: Again, res: Response, who?: string): ReadableStream<Uint8Array> {
  const reader = res.body!.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const { done, value } = await reader.read();
        if (done) c.close();
        else c.enqueue(value);
      } catch (e) {
        c.error((e as { name?: unknown } | null)?.name === "AbortError" ? e : new RefusalError("unavailable", noAnswer(again, who)));
      }
    },
    cancel: (why) => reader.cancel(why),
  });
}
