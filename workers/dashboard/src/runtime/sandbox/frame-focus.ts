// Which app's frame has the keyboard. Something the person opens gets it: they press, what had it lets go (opening), and
// the frame asks once it is there (focusFrame), which may be seconds later.
//
//   who asks                    when                                       what happens
//   an app in a tab             opened, or chosen again, or its newer      it gets it, once loaded
//                               page is there
//   the assistant's panel       opened by a press, first or again, or      the same
//                               its newer page is there since
//                               there from the start, or back by itself    it doesn't ask, but for the next row
//   either                      its newer page is there, and the one       it gets it, for up to 3 s: with a caret in a field by
//                               before went with the person's caret or     then it keeps it, else it lets go and a notice says why
//                               an open menu in it (place-gone-notice.tsx)
//   either                      while a dialog is open                     it waits for the last one to close
//                               the person went on to a field or another   nothing: it is theirs
//                               page they see
//                               hidden, or behind another page             nothing: what is typed is another's
//   an app to try in Explore,   its newer page is there, after such a one  it doesn't ask: the notice, at once
//   a page an app shows
//   a dialog that closes        nothing was opened from it                 what had it before has it again
//                               something was                              that gets it, as above

/** How often something was opened: a dialog that closes compares it (components/dialog.tsx). */
let opened = 0;
export const openings = () => opened;
/** A dialog that goes by failing gives the keyboard back to nobody: the rest of what the person types there would be the app's. */
export const keepsFocus = () => (opened++, void waiting?.stop());

/** The person opens something whose frame may take a while: what has the keyboard lets go, or it would hear what they type for the new one. */
export function opening(): void {
  opened++;
  if (!dialogOpen()) letGo();
}

/** Takes the keyboard from a frame or field, and from a frame it is still on its way to (another site's gets it a moment later): the shell's page has it then. */
export function letGo(): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  window.focus();
}

/**
 * Gives an app's frame the keyboard, by the rules above. Through its window, never the <iframe> element's focus(): in
 * Chrome, a frame the shell focused by its element keeps document.activeElement after a click in another frame (the side
 * window beside it), so the shell never saw that click (clickedIn in sandbox.ts) and the other app's sign-in was refused
 * as not the person's. Through its window, a click elsewhere moves the focus as the person's own click into the frame
 * does. Its blur first lets go of an element focus it may hold already (the browser's own return of focus to it).
 */
export function focusFrame(frame: HTMLIFrameElement): void {
  if (dialogOpen()) return wait(frame);
  if (document.activeElement === frame) frame.blur();
  if (theirs() || !inFront(frame)) return;
  waiting?.stop();
  frame.contentWindow?.focus();
  // Safari doesn't take that for a frame that has just loaded: there the element's focus does it.
  if (!CHROME) setTimeout(() => !dialogOpen() && !theirs() && inFront(frame) && frame.focus({ preventScroll: true }), 50);
}

/** Whether the person is in a field or another page they see. */
function theirs(): boolean {
  const at = document.activeElement;
  return at instanceof HTMLElement && inFront(at) && (at.matches("iframe, input, textarea, select") || at.isContentEditable);
}

const CHROME = "userAgentData" in navigator;
const dialogOpen = () => !!document.querySelector("dialog:modal");
const inFront = (el: Element) => el.isConnected && !el.closest("[inert]") && el.checkVisibility?.({ visibilityProperty: true }) !== false;

/** The frame that asked last while a dialog was open. */
let waiting: { stop(): void } | undefined;
function wait(frame: HTMLIFrameElement) {
  waiting?.stop();
  // A dialog closes (its `open` goes) or is taken out of the page as it is.
  const closes = new MutationObserver(() => {
    // Once the dialog gave the focus back to what had it.
    if (!dialogOpen()) setTimeout(() => waiting === now && !dialogOpen() && (now.stop(), focusFrame(frame)));
  });
  const now = { stop: () => (closes.disconnect(), (waiting = undefined)) };
  closes.observe(document.documentElement, { subtree: true, childList: true, attributeFilter: ["open"] });
  waiting = now;
}
