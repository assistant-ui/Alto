// The conversations a person took out of Chat ("Remove from Chat", or their session deleted for good), as the computer they
// ran on keeps them (AgentbaseHost, agentbase.ts). Alto leaves them out at once; the computer, whose list it is, takes the
// person's word for it, signed by their browser as they pressed. While it is away the word waits here, for it alone: it is
// in no answer and in no log. Once the computer took it, its own list counts and nothing is kept: the person may bring one
// back there. All of it goes with the computer, and after KEPT_MS, when the computer shows an ended one no more.
export interface Hidden {
  at: number;
  /** For the computer, until it answered. None: nobody signed (it ran out of Trash), the computer can't, or it said no. */
  signature?: unknown;
  /** The computer was sent it. */
  sent?: true;
}
export type HiddenAll = Record<string, Hidden>;

/** A computer shows an ended conversation for 30 days. */
const KEPT_MS = 31 * 86_400_000;
const MOST = 500;
/** A conversation as a computer names it, and the longest signature kept for one. */
const CONVERSATION = /^[A-Za-z0-9_-]{1,64}$/;
const SIGNATURE_MAX = 2 * 1024;

export const isConversation = (v: unknown): v is string => typeof v === "string" && CONVERSATION.test(v);
/** A signature as a page sends it: the computer alone checks it. */
export const isSignature = (v: unknown): boolean => typeof v === "object" && v !== null && !Array.isArray(v) && JSON.stringify(v).length <= SIGNATURE_MAX;

/** Those that still count, the newest `MOST`. */
export const stillHidden = (all: HiddenAll | undefined, now = Date.now()): HiddenAll =>
  Object.fromEntries(
    Object.entries(all ?? {})
      .filter(([, h]) => h.at > now - KEPT_MS)
      .sort(([, a], [, b]) => a.at - b.at)
      .slice(-MOST),
  );

export const withHidden = (all: HiddenAll, conversation: string, signature: unknown): HiddenAll => stillHidden({ ...all, [conversation]: { at: Date.now(), ...(signature !== undefined && { signature }) } });

/**
 * What is kept after the computer's answer (`why`: it didn't take it out), to a word it was sent; undefined: it was sent
 * none, so its answer says nothing. `pressed`: the person waits for it, just now.
 *
 * - None: it is out there, and the computer's list counts from now on.
 * - "not-ended": it is asked again once the agent has ended.
 * - "too-soon", "late": somebody brought it back at the computer since, or its agent was started again. That is newer than the
 *   word, so nothing is left of it. "too-soon" can't tell the two apart yet, so a kept word is asked about once more.
 * - Any other ("gone", "not-paired", "bad-signature"): the word never counts there, which doesn't say that the computer won't
 *   show it again. Alto alone goes on leaving it out.
 */
export function answeredHidden(all: HiddenAll, conversation: string, why: string | undefined, pressed: boolean): HiddenAll | undefined {
  const { [conversation]: had, ...rest } = all;
  if (had?.signature === undefined || !had.sent) return undefined;
  if (why === undefined || why === "late" || (why === "too-soon" && pressed)) return rest;
  if (why === "not-ended" || why === "too-soon") return all;
  return { ...rest, [conversation]: { at: had.at } };
}
