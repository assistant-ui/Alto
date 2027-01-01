// Keys the way Alto's apps read them (alto-ui/keys: no components come with it).

/** Whether this browser reports a Mac or iOS keyboard (⌘ rather than Ctrl). A server has no navigator. */
export const MAC = /Mac|iP(hone|ad|od)/.test(globalThis.navigator?.platform);

/** A keydown's input-method fields, on the native event or a React one (whose `nativeEvent` is read when it has one). */
export type ImeKey = { key?: string; keyCode?: number; isComposing?: boolean; nativeEvent?: { key?: string; keyCode?: number; isComposing?: boolean } };

/**
 * Whether a key press belongs to an input method that is composing text (Japanese, Chinese, Korean…): its Enter picks a
 * conversion and its Esc cancels one, so a field leaves them alone.
 *
 * `isComposing` alone says too much: macOS marks text as composing for inline predictions and autocorrect too, and
 * there an Enter (keyCode 13) or an arrow is still the person's (commitFirst). A key the input method takes reports
 * keyCode 229 ("Process"): Chromium with isComposing true, Safari with it already false (compositionend fires first), so
 * 229 decides either way.
 */
export function composing(e: ImeKey): boolean {
  const n = e.nativeEvent ?? e;
  return n.keyCode === 229 || n.key === "Process";
}

/**
 * Whether a key press is an Esc that is the page's: not one that ends what is being composed, an input method's or the
 * system's (macOS inline predictions and autocorrect). That one leaves the field and its words as they are; the next is
 * the page's.
 */
export function escapes(e: ImeKey): boolean {
  const n = e.nativeEvent ?? e;
  return n.key === "Escape" && !n.isComposing && !composing(e);
}

/**
 * Whether an input event (React's onChange) comes from a word still being composed, by an input method or as macOS
 * finishes it. A new value for the field would break that word, or double it.
 */
export const midWord = (e: { nativeEvent: Event }): boolean => (e.nativeEvent as InputEvent).isComposing;

/**
 * The key a shortcut goes by, in lowercase: `key`, or, for one letter of another script (Korean, Russian, Greek…), the
 * letter in its place on a US keyboard. Latin letters (AZERTY, Dvorak), what Alt types (⌥P is π) and a key an input
 * method takes (composing) stay as they are. "" for a keydown with no key, such as the ones a browser sends as it fills
 * in a form.
 */
export const shortcutKey = (e: Pick<KeyboardEvent, "key" | "code" | "keyCode" | "altKey">): string =>
  ((!e.altKey && !composing(e) && /^(?!\p{Script=Latin})\p{L}$/u.test(e.key) && /^Key([A-Z])$/.exec(e.code)?.[1]) || e.key || "").toLowerCase();

type CommitTarget = { addEventListener(type: "compositionend", fn: () => void, opts?: { once?: boolean }): void; removeEventListener(type: "compositionend", fn: () => void): void };

/**
 * Runs `then` once the composition in `box` has ended (or after 120 ms, whichever comes first) and what it commits has
 * reached the page: that input event comes after compositionend in some engines, so one more turn.
 */
function afterCommit(box: CommitTarget, then: () => void) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    box.removeEventListener("compositionend", go);
    setTimeout(then, 0);
  };
  box.addEventListener("compositionend", go, { once: true });
  setTimeout(go, 120);
}

/** The keydown's box as commitFirst presses its key again on it. */
type KeyTarget = CommitTarget & { isConnected: boolean; dispatchEvent(e: Event): boolean };
const waiting = new WeakSet<object>();

/**
 * For a key that saves or sends a box's words, or leaves the box (an arrow to the next row): true when the system is still composing in it (macOS inline prediction
 * or autocorrect, not an IME). The key is then held, and pressed again once what the system commits is in the box and
 * drawn, so whatever handles it reads the words as they are then, and no box has to remember to read late. False: go on.
 * The browser does nothing of its own for a key pressed again: an Enter submits no form, so its handler does that.
 */
export function commitFirst(e: ImeKey & { target?: unknown; preventDefault?(): void; stopPropagation?(): void }): boolean {
  const n = (e.nativeEvent ?? e) as Partial<KeyboardEvent>;
  const box = (n.target ?? e.target) as KeyTarget | null | undefined;
  if (!n.isComposing || composing(e) || !box?.dispatchEvent) return false;
  e.preventDefault?.();
  e.stopPropagation?.();
  if (waiting.has(box)) return true;
  waiting.add(box);
  const { key, code, keyCode, metaKey, ctrlKey, shiftKey, altKey } = n;
  afterCommit(box, () => {
    waiting.delete(box);
    if (box.isConnected) box.dispatchEvent(new KeyboardEvent("keydown", { key, code, keyCode, metaKey, ctrlKey, shiftKey, altKey, bubbles: true, cancelable: true }));
  });
  return true;
}

/**
 * The arrow keys of a role="radiogroup" of role="radio" buttons (its onKeyDown): the next or previous one, round the
 * ends, takes focus and is chosen, by its index. The picked one is the group's one stop for Tab (tabIndex 0, the others -1).
 */
export function radioKeys(e: Pick<KeyboardEvent, "key" | "target" | "preventDefault"> & { currentTarget: HTMLElement }, choose: (index: number) => void): void {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!by) return;
  e.preventDefault();
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[role='radio']")];
  const next = (all.indexOf(e.target as HTMLElement) + by + all.length) % all.length;
  all[next]!.focus();
  choose(next);
}
