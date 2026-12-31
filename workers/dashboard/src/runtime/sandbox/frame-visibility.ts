import type { BlankError } from "../../../../sandbox/src/blank";

/** Show the frame anyway if the app never reports back. */
const REVEAL_TIMEOUT_MS = 8000;
/** After its page's load, how long the frame waits for the page's first paint (alto:painted) before it shows anyway. */
const PAINT_WAIT_MS = 1500;
/** An app that threw and is empty may still draw what it asked the shell for: this long after the last answer. */
const BLANK_AFTER_ANSWER_MS = 3000;
/** After its page's load, how long holds the page took (alto.delayShow()) keep the frame from showing at most. */
const HOLD_MAX_MS = 5000;

type Post = (message: unknown, transfer?: Transferable[]) => void;

export function frameVisibility(paints: boolean, show: () => void, hide: () => void, onBlank?: (error: BlankError | null) => void) {
  let disposed = false;
  let revealed = false;
  let checking = false;
  let revealWhenChecked = false;
  const reveal = () => {
    if (revealed || disposed) return;
    if (checking) {
      revealWhenChecked = true;
      return;
    }
    revealed = true;
    clearTimeout(timer);
    clearTimeout(wait);
    show();
    tellBlank();
  };
  // The page's word that it threw and is empty (onBlank), held while the frame is covered or a request of the app's waits
  // for its answer; after the last answer the page has BLANK_AFTER_ANSWER_MS to show something.
  let blank: BlankError | undefined;
  let blankTimer: ReturnType<typeof setTimeout> | undefined;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let asked = new Set<string>();
  let answeredAt = -Infinity;
  const tellBlank = () => {
    clearTimeout(blankTimer);
    if (disposed || !revealed || !blank || asked.size) return;
    const grace = answeredAt + BLANK_AFTER_ANSWER_MS - performance.now();
    if (grace > 0) blankTimer = setTimeout(tellBlank, grace);
    else onBlank?.(blank);
  };
  const answered = (id: string) => {
    if (!asked.delete(id)) return;
    answeredAt = performance.now();
    tellBlank();
  };
  const notBlank = () => {
    clearTimeout(blankTimer);
    blank = undefined;
    onBlank?.(null);
  };
  let timer = setTimeout(reveal, REVEAL_TIMEOUT_MS);
  // With `paints`, the app's page shows once it says that it has painted (alto:painted, inject.ts) and every
  // hold it took (alto.delayShow()) is released, without waiting on slow subresources at window.load. A page with no
  // paint to report shows PAINT_WAIT_MS after its load; holds last HOLD_MAX_MS from it. A frame out of sight (an
  // inactive tab) doesn't paint, and shows by those waits.
  let appLoaded = false;
  let painted = false;
  let held = false;
  const holds = new Set<string>();
  let wait: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    if (!paints) {
      if (appLoaded) reveal();
      return;
    }
    if (!holds.size && (painted || (appLoaded && held))) reveal();
  };
  /** The build checked out: a reveal it held back happens now. */
  const checked = () => {
    checking = false;
    if (revealWhenChecked) {
      revealWhenChecked = false;
      reveal();
    } else settle();
  };
  /** The frame goes back to loading (a reboot): hidden again if it showed, and the next page's paint and holds count. */
  const reset = () => {
    if (disposed) return;
    checking = revealWhenChecked = false;
    appLoaded = painted = held = false;
    clearTimeout(startTimer);
    startTimer = undefined;
    holds.clear();
    asked = new Set();
    answeredAt = -Infinity;
    notBlank();
    clearTimeout(wait);
    clearTimeout(timer);
    timer = setTimeout(reveal, REVEAL_TIMEOUT_MS);
    if (!revealed) return;
    revealed = false;
    hide();
  };
  const onAppLoad = () => {
    appLoaded = true;
    settle();
    if (revealed || disposed) return;
    const at = performance.now();
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (!holds.size) return reveal();
      wait = setTimeout(reveal, HOLD_MAX_MS - (performance.now() - at));
    }, PAINT_WAIT_MS);
  };

  const documentLoaded = () => {
    if (!disposed && blank) notBlank();
  };

  return {
    reset,
    checked,
    checking() {
      checking = true;
    },
    failed() {
      checking = false;
      reveal();
    },
    loaded: onAppLoad,
    documentLoaded,
    /** Give the page time to draw its own answer. A picture goes back to its slot's usual fallback. */
    startRefused(picture: boolean, fail: () => void) {
      if (disposed || (!picture && painted)) return;
      startTimer ??= setTimeout(() => {
        if (!picture && painted) return;
        this.dispose();
        fail();
      }, picture ? 0 : BLANK_AFTER_ANSWER_MS);
    },
    painted(drawn?: (on: boolean) => void) {
      if (disposed) return;
      painted = true;
      asked.clear();
      documentLoaded();
      drawn?.(true);
      settle();
    },
    hold(id: unknown) {
      if (revealed || typeof id !== "string") return;
      holds.add(id);
      held = true;
    },
    release(id: unknown) {
      if (typeof id === "string" && holds.delete(id)) settle();
    },
    track(id: unknown, post: Post): Post {
      if (painted || typeof id !== "string" || !id || disposed) return post;
      const page = asked;
      page.add(id);
      return (message, transfer) => {
        post(message, transfer);
        if (page === asked && (message as { id?: unknown } | null)?.id === id) answered(id);
      };
    },
    report(error: unknown) {
      if (disposed) return;
      const { message, at } = (error ?? {}) as { message?: unknown; at?: unknown };
      if (typeof message !== "string") return notBlank();
      blank = { message: message.slice(0, 300), at: typeof at === "string" ? at.slice(0, 200) : "" };
      tellBlank();
    },
    dispose() {
      disposed = true;
      asked.clear();
      clearTimeout(timer);
      clearTimeout(wait);
      clearTimeout(blankTimer);
      clearTimeout(startTimer);
    },
  };
}
