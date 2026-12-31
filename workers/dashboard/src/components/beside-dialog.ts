import type { KeyboardEvent } from "react";
import { escapes } from "alto-ui/keys";

/** Whether a click on an open modal dialog was beside it, on its backdrop: one on its own empty space or padding targets the dialog too. */
export function besideDialog({ target, currentTarget, clientX, clientY }: { target: EventTarget; currentTarget: HTMLDialogElement; clientX: number; clientY: number }): boolean {
  if (target !== currentTarget) return false;
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}

/** A native dialog's keydown: while something is being composed in one of its fields, Escape ends that and leaves the dialog. */
export function stayWhileComposing(e: KeyboardEvent) {
  if (e.key === "Escape" && !escapes(e)) e.preventDefault();
}
