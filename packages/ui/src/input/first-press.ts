// Every page with a part of alto-ui has this: the second press of a double-click on a button that goes away (its row, file or
// question with it) is on what moved into its place or was under it, which nobody aimed at. It isn't heard there.
/** How long after a press, and how far from it, another is its second. A finger's have no `detail` of their own on an iPhone. */
const AGAIN_MS = 500;
const AGAIN_PX = 20;

if (typeof document !== "undefined") {
  let last: MouseEvent | undefined;
  /** What the first of these presses was on. */
  let first: Element | null = null;
  const near = (e: MouseEvent) => !!last && e.timeStamp - last.timeStamp < AGAIN_MS && Math.hypot(e.clientX - last.clientX, e.clientY - last.clientY) < AGAIN_PX;
  // A dialog or menu on its way out (`data-ending-style`) is still in the page, and presses pass through it.
  // `data-leaving`: gone already, and still drawn while it fades, as a closed toast is.
  // `data-many`: made to be pressed fast, one after the other, as the tabs' Close is.
  const gone = () => !!first && (!first.isConnected || !!first.closest("[data-ending-style], [data-leaving]")) && !first.matches("[data-many]");
  const drop = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  // Drawing and menus start as the pointer goes down, before there is a click.
  window.addEventListener("pointerdown", (e) => e.isTrusted && !e.button && near(e) && gone() && drop(e), true);
  window.addEventListener(
    "click",
    (e) => {
      // The keyboard's, or a script's.
      if (!e.isTrusted || !e.detail) return;
      const again = e.detail > 1 || near(e);
      last = e;
      if (!again) first = (e.target as Element).closest("button, a, [role=button], [role^=menuitem], [role=option]");
      else if (gone()) drop(e);
    },
    true,
  );
}

/** For a button that stays in the page and is the next one's after a press, as a question's in the same place: only the first press of a double-click counts. */
export const firstPress = (run: () => void) => (e: { detail: number }): void => {
  if (e.detail < 2) run();
};
