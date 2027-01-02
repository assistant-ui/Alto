/**
 * After a look at another of Alto's tabs the person types on where they were. Chrome and Firefox take the focus from a field
 * as its frame is hidden, and when the shell gives the page the keyboard again, no field has it: what is typed first would go
 * nowhere. So what had the focus as the page lost the keyboard gets it back, with the selection as it was. Safari leaves it there.
 *
 * Only as the keyboard comes to this page, never to fetch it; not with a press in the page, which says itself where the
 * person goes on; not where something in the page has the focus by then; and not on a phone, where a field with the focus
 * brings up the keyboard.
 *
 * Runs inside the agent, before the app's own scripts. Kept free of imports, as the agent is: it is stringified.
 */
export function keepCaret() {
  const { focus } = HTMLElement.prototype;
  type Place = { el: HTMLElement; field?: [number, number, "forward" | "backward" | "none" | undefined]; text?: [Node, number, Node, number] };
  const placeOf = (el: HTMLElement): Place => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      // Null: a kind of field with no caret.
      const { selectionStart, selectionEnd, selectionDirection } = el;
      return selectionStart === null || selectionEnd === null ? { el } : { el, field: [selectionStart, selectionEnd, selectionDirection ?? undefined] };
    }
    const at = el.isContentEditable ? getSelection() : null;
    return at?.anchorNode && at.focusNode && el.contains(at.anchorNode) && el.contains(at.focusNode) ? { el, text: [at.anchorNode, at.anchorOffset, at.focusNode, at.focusOffset] } : { el };
  };
  let had: Place | undefined;
  /** What the focus just went from: with the keyboard, when the page loses that right after. */
  let just: Place | undefined;
  const listen = (type: string, fn: (e: Event) => void) => window.addEventListener(type, (e) => e.isTrusted && fn(e), { capture: true, passive: true });
  listen("blur", (e) => {
    if (e.target !== window) {
      if (!(e.target instanceof HTMLElement)) return;
      const place = (just = placeOf(e.target));
      // Firefox says no more than this.
      if (!document.hasFocus()) had = place;
      setTimeout(() => just === place && (just = undefined));
      return;
    }
    const at = document.activeElement;
    had = at instanceof HTMLElement && at !== document.body ? placeOf(at) : just;
  });
  listen("pointerdown", () => (had = undefined));
  listen("focus", (e) => {
    if (e.target !== window) return;
    const place = had;
    had = undefined;
    const at = document.activeElement;
    if (!place?.el.isConnected || (at && at !== document.body) || !document.hasFocus() || matchMedia("(pointer: coarse)").matches) return;
    const { el, field, text } = place;
    focus.call(el, { preventScroll: true });
    if (document.activeElement !== el) return;
    if (field) (el as HTMLInputElement).setSelectionRange(...field);
    else if (text && text[0].isConnected && text[2].isConnected) {
      const most = (n: Node, to: number) => Math.min(to, n.nodeValue?.length ?? n.childNodes.length);
      getSelection()?.setBaseAndExtent(text[0], most(text[0], text[1]), text[2], most(text[2], text[3]));
    }
  });
}
