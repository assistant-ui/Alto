import { shortcutKey } from "../input/keys";

/** A phone may end a hidden page without pagehide. Some editors have a separate last write when the page actually leaves. `first`: before what sends or keeps the page's changes hears it, as a field gives its words to that. */
export function onPageAway(save: () => void, leave = save, first = false): () => void {
  const hidden = () => {
    if (document.visibilityState === "hidden") save();
  };
  const pagehide = () => leave();
  document.addEventListener("visibilitychange", hidden, first);
  window.addEventListener("pagehide", pagehide, first);
  return () => {
    document.removeEventListener("visibilitychange", hidden, first);
    window.removeEventListener("pagehide", pagehide, first);
  };
}

/**
 * As the page goes: `text`, what was typed since the write on its way (`on`), right behind that one, as no answer comes in
 * time. The file takes it over what `on` leaves (alto-ui/last-words-host). `send` gets the number of `on`. Answers
 * what the file says to it, undefined where there is no such write, or nothing new. Brought back whole (the browser's
 * Back), the page hears that after the answer to `on` and before it writes again: else it takes its own words, which the
 * file has by then, for somebody else's.
 */
export function behind<T>(on: { text: string; n: number } | undefined, text: string | undefined, send: (after: number) => Promise<T>): Promise<T> | undefined {
  if (!on || text === undefined || text === on.text) return undefined;
  // Refused or lost, the words are still in the page, which saves them again if it is ever back.
  const answer = send(on.n);
  answer.catch(() => {});
  return answer;
}

/** How long an app waits for a save already on its way as Alto asks (alto.onRestart): a tab closing has a second for the whole answer. */
const SETTLE_MS = 500;

/** Waits until the save on its way is over, for SETTLE_MS at most. What is saved by then, the app knows. */
export const settled = (saving: Promise<unknown> | undefined) => Promise.race([saving, new Promise((late) => setTimeout(late, SETTLE_MS))]);

/** The edits a page has sent its file and has no answer to yet. */
export class Sending {
  readonly #edits = new Set<Promise<unknown>>();
  #refused = 0;
  get size(): number {
    return this.#edits.size;
  }
  add<T>(edit: Promise<T>): Promise<T> {
    this.#edits.add(edit);
    const over = () => void this.#edits.delete(edit);
    edit.then(over, () => (this.#refused++, over()));
    return edit;
  }
  /** Whether all of them got into the file, waited for as `settled` does. False too when one is refused meanwhile: the page has yet to say so. */
  async settled(): Promise<boolean> {
    const before = this.#refused;
    await settled(Promise.allSettled(this.#edits));
    return !this.size && this.#refused === before;
  }
}

/** Coming back to the page (from another tab, or from Alto beside or over it): runs once when both events fire together. */
export function onPageBack(back: () => void): () => void {
  let hidden = document.visibilityState !== "visible";
  let shownAt = -Infinity;
  const onVis = () => {
    if (document.visibilityState !== "visible") {
      hidden = true;
      return;
    }
    if (!hidden) return;
    hidden = false;
    shownAt = performance.now();
    back();
  };
  const onFocus = () => {
    if (document.visibilityState !== "visible") return;
    hidden = false;
    if (performance.now() - shownAt >= 50) back();
  };
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("focus", onFocus);
  return () => {
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("focus", onFocus);
  };
}

/** The person chose to sign out. An expired sign-in leaves their work in place. */
export function onSigningOut(drop: () => void): () => void {
  const heard = (e: MessageEvent<{ type?: unknown } | null>) => void (e.source === window.parent && e.data?.type === "alto:signing-out" && drop());
  window.addEventListener("message", heard);
  return () => window.removeEventListener("message", heard);
}

let person: AbortController | undefined;
/** For work that can finish after its page component has gone. */
export function untilSignOut(): AbortSignal {
  if (!person) {
    person = new AbortController();
    onSigningOut(() => {
      const before = person!;
      person = new AbortController();
      before.abort();
    });
  }
  return person.signal;
}

/** The person is signed in, once more maybe, from another tab too (Alto's alto:signed-in): what the file refused without them may go now. */
export function onSignedIn(back: () => void): () => void {
  const heard = (e: MessageEvent<{ type?: unknown } | null>) => void (e.source === window.parent && e.data?.type === "alto:signed-in" && back());
  window.addEventListener("message", heard);
  return () => window.removeEventListener("message", heard);
}

/**
 * The Save shortcut is Alto's, which saves a draft to a folder and says Saved. While `waiting()` says text here still
 * needs saving, the key waits for `flush()` and goes on to Alto only once that went through.
 */
export function onSaveKey(waiting: () => boolean, flush: () => Promise<boolean>): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || shortcutKey(e) !== "s" || !waiting()) return;
    e.preventDefault();
    const { key, code, keyCode, metaKey, ctrlKey } = e;
    void flush().then((ok) => ok && document.dispatchEvent(new KeyboardEvent("keydown", { key, code, keyCode, metaKey, ctrlKey, bubbles: true, cancelable: true })));
  };
  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}
