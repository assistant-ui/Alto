/**
 * Gives an app's frame the keyboard through its window, never the <iframe> element's focus(). In Chrome, a frame the
 * shell focused by its element keeps document.activeElement after a click in another frame (the side window beside
 * it), so the shell never saw that click (clickedIn in sandbox.ts) and the other app's sign-in was refused as not the
 * person's. Through its window, a click elsewhere moves the focus as the person's own click into the frame does. Its
 * blur first lets go of an element focus it may hold already (the browser's own return of focus to it).
 *
 * Behind an open dialog it waits: what is typed is the dialog's, whatever loads under it meanwhile. When the last one
 * closes the frame gets the keyboard, unless it isn't in front any more or the person is somewhere of their own by then.
 */
export function focusFrame(frame: HTMLIFrameElement): void {
  if (dialogOpen()) return wait(frame);
  if (document.activeElement === frame) frame.blur();
  // One that went behind another page meanwhile would hear what is typed there.
  if (!inFront(frame)) return;
  waiting?.stop();
  frame.contentWindow?.focus();
}

const dialogOpen = () => !!document.querySelector("dialog:modal");
const inFront = (el: Element) => el.isConnected && !el.closest("[inert]") && el.checkVisibility?.({ visibilityProperty: true }) !== false;

/** The frame that asked last while a dialog was open. */
let waiting: { frame: HTMLIFrameElement; stop(): void } | undefined;
function wait(frame: HTMLIFrameElement) {
  waiting?.stop();
  // A dialog closes (its `open` goes) or is taken out of the page as it is.
  const closes = new MutationObserver(() => {
    // Once the dialog gave the focus back to what had it (components/Dialog.tsx).
    if (!dialogOpen()) setTimeout(() => waiting === now && !dialogOpen() && end());
  });
  const now = { frame, stop: () => (closes.disconnect(), (waiting = undefined)) };
  const end = () => {
    now.stop();
    const at = document.activeElement;
    const theirs = at instanceof HTMLElement && at !== frame && inFront(at) && (at.matches("iframe, input, textarea, select") || at.isContentEditable);
    if (!theirs && inFront(frame)) focusFrame(frame);
  };
  closes.observe(document.documentElement, { subtree: true, childList: true, attributeFilter: ["open"] });
  waiting = now;
}
