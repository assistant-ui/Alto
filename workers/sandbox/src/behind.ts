/**
 * An app behind another of Alto's tabs is hidden, as a page behind another of the browser's tabs is. The browser still calls it
 * visible, as it knows only the browser's own tabs: so the shell says whether the app's pane is in front (alto:front), and
 * `document.visibilityState` and `hidden` go by both from then on, with a visibilitychange where that changes. The answer
 * is for what calls it. A page the shell says nothing to (an embed, a widget, an app by itself) keeps the browser's.
 * The browser's own word stays where it was, on Document.prototype: for what asks whether the browser slows the page down or
 * may end it, which it doesn't for Alto's tabs (Statewire's connection, the SDK's leaving.ts).
 *
 * In front again counts at once from the keyboard coming to the page, a key or a press in it: the shell's word may come after
 * those, and an app is to be awake for the first key.
 *
 * Runs inside the agent, before the app's own scripts. Kept free of imports, as the agent is: it is stringified.
 */
export function watchFront(): (front: boolean) => void {
  const own = Object.getOwnPropertyDescriptor(Document.prototype, "visibilityState")?.get;
  if (!own) return () => {};
  let front = true;
  let said = false;
  const state = (): DocumentVisibilityState => (front ? own.call(document) : "hidden");
  const set = (now: boolean) => {
    if (now === front) return;
    if (!said) {
      said = true;
      Object.defineProperties(document, {
        visibilityState: { configurable: true, enumerable: true, get: state },
        hidden: { configurable: true, enumerable: true, get: () => state() === "hidden" },
      });
    }
    front = now;
    // Hidden by the browser as well: nothing changed.
    if (own.call(document) === "visible") document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  };
  const here = (e: Event) => void (e.isTrusted && (e.type !== "focus" || (e.target === window && document.hasFocus())) && set(true));
  for (const type of ["focus", "keydown", "pointerdown"]) window.addEventListener(type, here, { capture: true, passive: true });
  return set;
}
