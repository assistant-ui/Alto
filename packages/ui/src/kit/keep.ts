import type { MouseEvent } from "react";

/**
 * For a button's `onMouseDown`: the press leaves the focus, and the text that is selected, where they are. What is typed in
 * a field is taken when that is left, so it is, for an instant: the press may close the field, or be about what is in it.
 */
export function keep(e: MouseEvent) {
  if (e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement) || e.currentTarget.contains(field)) return;
  field.blur();
  field.focus({ preventScroll: true });
}
