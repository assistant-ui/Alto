/**
 * Gives an app's frame the keyboard through its window, never the <iframe> element's focus(). In Chrome, a frame the
 * shell focused by its element keeps document.activeElement after a click in another frame (the side window beside
 * it), so the shell never saw that click (clickedIn in sandbox.ts) and the other app's sign-in was refused as not the
 * person's. Through its window, a click elsewhere moves the focus as the person's own click into the frame does. Its
 * blur first lets go of an element focus it may hold already (the browser's own return of focus to it).
 */
export function focusFrame(frame: HTMLIFrameElement): void {
  if (document.activeElement === frame) frame.blur();
  frame.contentWindow?.focus();
}
