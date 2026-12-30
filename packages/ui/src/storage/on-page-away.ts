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

/** How long an app waits for a save already on its way as Alto asks (alto.onRestart): a tab closing has a second for the whole answer. */
const SETTLE_MS = 500;

/** Waits until the save on its way is over, for SETTLE_MS at most. What is saved by then, the app knows. */
export const settled = (saving: Promise<unknown> | undefined) => Promise.race([saving, new Promise((late) => setTimeout(late, SETTLE_MS))]);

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
