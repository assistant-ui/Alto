// A command that takes something away names what the person saw of it: it can arrive long after it was pressed (the
// connection stopped meanwhile), when somebody else has changed the thing, or added to it. What nobody saw stays. A
// page from before this names nothing, and it goes as it is. An agent reads, thinks, and changes what may be another thing
// by then: its tools take the `rev` it read of whatever has words to lose, and refuse without it (mayGo).
// A command that sets a state, such as resolving a thread, needs only the state wanted.
//
// The page reads `saw` as it sends, from getState(), with its own changes that are still on their way: it foresees every
// command that changes the thing (`optimistic`), with the function the backend has for it. Without that, what the person
// did a moment ago counts as somebody else's. And once a command is foreseen, the ones pressed after it name what they
// saw as well: when the backend refuses it, they were meant for a thing that isn't there. Where the page asks
// first, it reads `saw` as the question opens: what somebody else does while it is open, nobody saw.
//
// What a page sent itself and got no answer for counts as seen: it may have arrived, and the page can't name what it made.
// The backend finds that by the id the press carried (Once's made).
//
// A command whose `saw` only the backend can say (the stamp of a picture that is on its way) waits for that answer. Where
// the one before it wasn't carried out, it goes on with what the page showed at the press. It isn't sent when the one
// before was refused as "changed", or when it may still be carried out, or was, and nobody knows.

/**
 * Whether a thing may go for somebody who saw it as `saw`: its text, its revision, how much was in it. `now` is the same
 * of the thing as it is. If not, the backend refuses with code "changed" and says in a sentence that it stays.
 */
export const asSeen = (now: string | number, saw: unknown): boolean => typeof saw !== typeof now || now === saw;

/** A retry, or an earlier move from the same page delivered out of order, is already covered. */
let page: string | undefined;
let sequence = 0;
export const moveId = () => `${page ??= crypto.randomUUID()}_${++sequence}`;
export function moveCovered(now: string | undefined, move: string): boolean {
  if (!now) return false;
  if (now === move) return true;
  const [source, sent] = move.split("_");
  const [other, kept] = now.split("_");
  return source === other && Number(kept) > Number(sent);
}

/** Only an optimistic draft has earlier marks. The first is the file's, then this page's pending moves in order.
 * Any one may be the last to have arrived and succeeded. Keep the latest in saw for older hosts. */
export type Moved = { moved?: string; earlier?: (string | null)[] };
export type SawMove = { saw: string | null; earlier?: (string | null)[] };
export const sawMove = (item?: Moved): SawMove => ({ saw: item?.moved ?? null, ...(item?.earlier && { earlier: [...item.earlier] }) });
export const beforeMove = (item: Moved) => [...(item.earlier ?? []), item.moved ?? null];
export const sawLastMove = (item: Moved, { saw, earlier }: Partial<SawMove>) =>
  saw === undefined || (item.moved ?? null) === saw || (Array.isArray(earlier) && earlier.includes(item.moved ?? null));

/** Of things that are there each for itself (a board's strokes), the ones that may go for somebody who saw those with the ids `saw`. */
export function thoseSeen<T extends { id: string | number }>(all: readonly T[], saw: unknown): T[] {
  if (!Array.isArray(saw)) return [...all];
  const ids = new Set(saw);
  return all.filter(({ id }) => ids.has(id));
}

/** What is left of them then: for the backend, and for the page, which shows it at once. */
export function leftOf<T extends { id: string | number }>(all: readonly T[], saw: unknown): T[] {
  const gone = new Set(thoseSeen(all, saw));
  return all.filter((one) => !gone.has(one));
}

/** A short mark of a value: 53 bits, enough to tell one text from its next version (cyrb53). */
export function markOf(what: unknown): string {
  const text = JSON.stringify(what) ?? "";
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * A mark made on a page and compared in the file, which may be another build: it says by which `rule` it was made. Give a
 * rule another number whenever what goes into its marks changes. One that isn't `byRule` tells nothing: the file takes the
 * command as one from a page that sends no mark, or every change of a page opened before the release would be refused.
 */
export const ruleMark = (rule: number, what: unknown): string => `${rule}.${markOf(what)}`;
export const byRule = (rule: number, mark: unknown): mark is string => typeof mark === "string" && mark.startsWith(`${rule}.`);

/**
 * Whether an agent's change of a thing may go: nothing can be lost there (no `text`, nor `more` than that), or `rev` is the
 * one it has, so it was read as it is. Or its words are there already: its own call, sent again after its answer was lost.
 * `kept`: those words as the app would keep them, not as they were sent (it may trim them).
 */
export const mayGo = (there: { text: string; rev: string; more?: boolean }, rev: unknown, kept?: string): boolean => (!there.text && !there.more) || there.text === kept || there.rev === rev;

// A rev is a receipt for having read: it goes out only with all that it covers, in what a tool reads, in the answer to a
// change and in a refusal, and after it: what is cut short on the way has lost the rev first. An agent that has it may replace or delete the thing, whatever it was shown.

/** One thing an agent's call would have changed unread. */
export type Unread = {
  what: string;
  /** The rev the call named for it. */
  named: unknown;
  /** The one it has now: only where `text` is all that this covers. Left out, the agent is told to read. */
  now?: string | number;
  /** What the app calls it. */
  by?: "rev" | "version";
  /** What there is now, whole: here it is shown, or left out, but never cut. */
  text: string;
  /** Somebody has deleted it since: the call would bring it back. */
  gone?: boolean;
  /** Why, where the app knows more of it. */
  why?: string;
};
/** The rev of each of a thing's texts, by its key. */
export const revsOfParts = (parts: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(parts).map(([key, text]) => [key, markOf(text)]));
/**
 * Of a thing's texts (`there`, by key), those a call would write over (`to`; null takes one away) unread. `revs`: the rev of each as the
 * call names it. The call has to bring them: what the page remembers of its own answers is no receipt. A text has to have all that the call
 * writes over: where that is a thing's place, its place. And its answer has the new rev of all that it changed, also of what it didn't name.
 */
export function unreadParts(there: Readonly<Record<string, string>>, to: Readonly<Record<string, string | null>>, revs: unknown, what: (key: string) => string): Unread[] {
  const named = (typeof revs === "object" && revs ? revs : {}) as Record<string, unknown>;
  return Object.entries(to).flatMap(([key, now]): Unread[] => {
    const rev = Object.hasOwn(named, key) ? named[key] : undefined;
    // It was there as it was read: put there now, what somebody has deleted would be back.
    if (!Object.hasOwn(there, key)) return now !== null && rev !== undefined ? [{ what: what(key), named: rev, text: "", gone: true }] : [];
    const text = there[key]!;
    const is = markOf(text);
    return mayGo({ text, rev: is }, rev, now ?? undefined) ? [] : [{ what: what(key), named: rev, now: is, text }];
  });
}
/** The most characters of words one refusal shows, and the most things it shows with theirs. */
export const SHOWN = 8000;
const FEW = 5;
/** Names for an agent to read, and how many more there are: a call can be about thousands of things. */
export const nameFew = (names: readonly string[], most = 50): string => names.slice(0, most).join(", ") + (names.length > most ? ` and ${names.length - most} more` : "");
/**
 * Why an agent's call was refused: none of it is done. With what is there now, so it can go on without another read. Its
 * new rev goes only with all of its words: with that alone, or with half of them, the same call sent again would write over
 * what the agent never saw. The rest it is told to read.
 */
export function notDone(...all: readonly Unread[]): string {
  let room = SHOWN;
  const said = all.slice(0, FEW).map((one) => {
    const { what, named, now, by = "rev", text, gone } = one;
    if (gone) return `${what} isn't there any more: somebody has deleted it since you read it. If it is still wanted, put it there as a new one, without a ${by}.`;
    const why = one.why ?? (named === undefined ? `${what} may have changed since you read it, and this call has no ${by}.` : `${what} isn't as you read it: somebody has changed it since.`);
    if (!text) return `${why} Read it again first.`;
    if (text.length > room) return `${why} Read it again first: it is too long to show here.`;
    room -= text.length;
    return now === undefined ? `${why} Read it again first. It says now:\n\n${text}` : `${why} It says now:\n\n${text}\n\nThat is ${by} ${now}.`;
  });
  const rest = all.slice(FEW).map((one) => one.what);
  if (rest.length) said.push(`The same goes for ${nameFew(rest)}: read them again first.`);
  return `Nothing was done. ${said.join("\n\n")}`;
}
