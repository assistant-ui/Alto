// The words of a field that is a contentEditable of plain text (TagField, PromptBox, an item on Canvas's board, a block or a
// table's cell in Docs), and where the selection is in them, as a textarea has them. innerText isn't that: it adds a line for
// some of the elements a browser puts there, and no places go with it.

/** What an element that stands for a name is in the text (AppName, as TagField draws it). */
export const nameOf = (node: Node) => (node instanceof HTMLElement ? node.dataset.tag : undefined);
/**
 * What is in `node`, in turn: each text, tag and break, with the text it is. Lines that come as if they were typed (from a
 * phone's keyboard, dictation or an extension) a browser puts in a `div` each: there is a break before one and after it.
 */
export function partsIn(node: Node, parts: [ChildNode, string][] = []): [ChildNode, string][] {
  for (const n of node.childNodes) {
    if ((n.nodeName === "DIV" || n.previousSibling?.nodeName === "DIV") && parts.length && !parts.at(-1)![1].endsWith("\n")) parts.push([n, "\n"]);
    const text = n.nodeName === "BR" ? "\n" : (nameOf(n) ?? n.nodeValue);
    if (text === null) partsIn(n, parts);
    else if (text) parts.push([n, text]);
  }
  return parts;
}
const textIn = (node: Node) => partsIn(node).map(([, text]) => text).join("");
/** The field's text. A line that is empty at the end is drawn by one more break, which isn't text. */
export const wordsIn = (field: HTMLElement) => textIn(field).replace(/\n$/, "");

/** How much of the field's text is before a place in it. */
export function textBefore(field: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.setStart(field, 0);
  before.setEnd(node, offset);
  return textIn(before.cloneContents()).length;
}
/** Where the selection begins and ends in the field's text. Undefined: it isn't in it. */
export function selectionIn(field: HTMLElement): [start: number, end: number] | undefined {
  const at = getSelection();
  if (!at?.rangeCount || !field.contains(at.anchorNode) || !field.contains(at.focusNode)) return undefined;
  const { startContainer, startOffset, endContainer, endOffset } = at.getRangeAt(0);
  return [textBefore(field, startContainer, startOffset), textBefore(field, endContainer, endOffset)];
}

/** Where a place in the field's text is in the field: after a tag, for one within it. */
function placeOf(field: HTMLElement, to: number): [Node, number] {
  let left = to;
  for (const [n, text] of partsIn(field)) {
    if (n.nodeValue === text && left <= text.length) return [n, left];
    if (!left) return [n.parentNode!, [...n.parentNode!.childNodes].indexOf(n)];
    left = Math.max(0, left - text.length);
  }
  return [field, field.childNodes.length];
}
/** Puts the selection there in the field's text. */
export const selectIn = (field: HTMLElement, from: number, to = from) => getSelection()!.setBaseAndExtent(...placeOf(field, from), ...placeOf(field, to));
