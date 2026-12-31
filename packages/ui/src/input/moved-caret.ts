// The caret of words written in place, in a list whose order somebody else may change.
import { Component } from "react";

const placed = () => {
  const s = getSelection();
  return s?.anchorNode && s.focusNode && ([s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] as const);
};
type Held = { el: Element; was: NonNullable<ReturnType<typeof placed>> } | null;

/**
 * Puts the caret, or what is selected, back where it was before a draw, if the same element still has the focus and holds
 * the nodes the selection ended in. A draw that moves that element loses it: React gives the element the focus back, and
 * the selection only where `contentEditable` is "true", so in a "plaintext-only" one the caret would be at the start. It
 * stands before the editor, drawn with it, so a caret the editor's own layout effects place in the same draw stays there.
 */
export class MovedCaret extends Component<object, object, Held> {
  override getSnapshotBeforeUpdate(): Held {
    const el = document.activeElement;
    const was = el instanceof HTMLElement && el.isContentEditable && placed();
    return was ? { el: el!, was } : null;
  }
  override componentDidUpdate(_props: object, _state: object, held: Held) {
    if (!held || document.activeElement !== held.el || !held.el.contains(held.was[0]) || !held.el.contains(held.was[2])) return;
    // The same draw may have made the words shorter, and an offset past a node's end throws.
    const within = (node: Node, at: number) => Math.min(at, node instanceof Text ? node.length : node.childNodes.length);
    const [anchor, from, focus, to] = held.was;
    const was = [anchor, within(anchor, from), focus, within(focus, to)] as const;
    if (placed()?.some((at, i) => at !== was[i])) getSelection()!.setBaseAndExtent(...was);
  }
  override render() {
    return null;
  }
}
