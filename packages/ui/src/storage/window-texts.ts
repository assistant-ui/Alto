// One draft that several windows write (a message in a channel, a prompt), as this browser keeps it (alto-ui/own-kept): each
// window's words under its own id, so whose they are is never told by what they say, which can be the same in two windows.
import { has } from "../text/lay";

/** Each window's words, by its id. "": from a build that kept them as one text. */
export type Texts = Readonly<Record<string, string>>;
/** This window, for as long as its page lives: one that starts again reads what the last one kept, as any window does. */
const WINDOW = `w${crypto.randomUUID().slice(0, 8)}`;

/** What a window that opens shows of them: all, those that stand there already once. Builds of Dec 31, 2026, put a line with \0 between two; none is left after January 31, 2027 (alto-ui/kept). */
export const shown = (texts: Texts): string => Object.values(texts).map((text) => text.replaceAll("\n\0\n", "\n")).reduce((all, text) => (!all ? text : !text || has(all, text) ? all : `${all}\n${text}`), "");
/** Whether a window that opens would show `text`. */
export const holds = (texts: Texts, text: string): boolean => has(shown(texts), text);
/** They, once this window's words are `now`. What it read as it opened (`read`) is in its words from then on, or was taken out there: it goes, but for what another window changed since. */
export function rewritten(texts: Texts, read: Texts, now: string): Texts {
  const others = Object.entries(texts).filter(([id, text]) => id !== WINDOW && text && text !== read[id]);
  return Object.fromEntries(now ? [[WINDOW, now], ...others] : others);
}
