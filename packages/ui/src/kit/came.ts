// A browser says that the pointer entered something also when it stands still and the page moves under it: a list that
// folds, a tab that takes the place of one just closed, a panel that comes in. What opens at a rest would open then
// though nobody pointed at it. An entry of its own, as Alto's shell has its tabs' previews by it too.

/** Where the pointer was last seen to move or press. */
let at: { x: number; y: number } | undefined;
const seen = (e: PointerEvent) => void (at = { x: e.clientX, y: e.clientY });
if (typeof document !== "undefined") for (const type of ["pointermove", "pointerdown", "pointerup"] as const) document.addEventListener(type, seen, { capture: true, passive: true });

/** For a pointerenter `e`: runs `fn` once the pointer moved there itself, now or while it is still on it. */
export function whenCame(e: { currentTarget: Element; clientX: number; clientY: number }, fn: () => void): void {
  const { x, y } = at ?? {};
  // It enters before it says it moved: at the place it was last seen, it is the page that moved.
  if (e.clientX !== x || e.clientY !== y) return fn();
  const on = e.currentTarget;
  const moved = (m: PointerEvent) => {
    if (m.clientX === x && m.clientY === y) return;
    document.removeEventListener("pointermove", moved);
    if (m.target instanceof Node && on.contains(m.target)) fn();
  };
  document.addEventListener("pointermove", moved);
}
