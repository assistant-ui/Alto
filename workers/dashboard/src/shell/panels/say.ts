import { isStaleChunk } from "../../platform/browser/chunk-retry";
import { offerCurrent } from "../../platform/browser/stale-chunks";

/** The shell's own words about something just done, or what went wrong with it: the shell's toasts show them for a moment. */
export const SAY = "alto:say";

type Word = { text: string; problem: boolean };
/**
 * What nobody heard yet, said before the page's toasts are there (said.tsx): the last word, and what is going on. The one place
 * that holds it, for an app by itself too (mini/wanted.ts).
 */
let word: Word | undefined;
let goings: Going[] = [];
/** Tells `type` to who listens (hearSaid). False: nobody does yet. */
const heard = (type: string, detail: Word | Going): boolean => !window.dispatchEvent(new CustomEvent(type, { detail, cancelable: true }));

/** How work that can outlast its page ended is said here, never in the page's own state: that shows in what is open by then, or nowhere. */
export function say(text: string, problem = false): void {
  const it: Word = { text, problem };
  if (!heard(SAY, it)) word = it;
}

/** The toasts hear each word from here on, and each thing that goes on until it is over (`onGoing` answers how its toast goes), with what waited for them. Answers how to stop. */
export function hearSaid(onWord: (it: Word) => void, onGoing: (it: Going) => () => void): () => void {
  const begin = (it: Going) => {
    // Over before anybody saw it.
    if (it.signal.aborted) return;
    it.signal.addEventListener("abort", onGoing(it));
  };
  const said = (e: Event) => (e.preventDefault(), onWord((e as CustomEvent<Word>).detail));
  const goes = (e: Event) => (e.preventDefault(), begin((e as CustomEvent<Going>).detail));
  window.addEventListener(SAY, said);
  window.addEventListener(SAY_WHILE, goes);
  if (word) onWord(word);
  goings.forEach(begin);
  word = undefined;
  goings = [];
  return () => {
    window.removeEventListener(SAY, said);
    window.removeEventListener(SAY_WHILE, goes);
  };
}

/** Says what went wrong. A part of Alto that didn't load has a notice of its own, which offers what helps. */
export const failed = (e: unknown): void => (isStaleChunk(e) ? void offerCurrent(e) : say(e instanceof Error ? e.message : String(e), true));

/** Says what is going on until the returned function is called, with a Cancel where it can be stopped. */
export const SAY_WHILE = "alto:say-while";
export interface Going {
  text: string;
  cancel?: () => void;
  signal: AbortSignal;
}

export function sayWhile(text: string, cancel?: () => void): () => void {
  const over = new AbortController();
  const it: Going = { text, cancel, signal: over.signal };
  if (!heard(SAY_WHILE, it)) goings.push(it);
  return () => over.abort();
}
