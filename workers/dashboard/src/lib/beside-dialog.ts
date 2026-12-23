/** Whether a click on an open modal dialog was beside it, on its backdrop: one on its own empty space or padding targets the dialog too. */
export function besideDialog({ target, currentTarget, clientX, clientY }: { target: EventTarget; currentTarget: HTMLDialogElement; clientX: number; clientY: number }): boolean {
  if (target !== currentTarget) return false;
  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();
  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}
