// A block's words as they count on the page: the text in its element, and a hard line break as one character. Find,
// the comments' marks and other people's carets all read them here, so a place in a block is the same number to each.

/** A piece of a block's words: a text node, or a line break (one character long), and how far into the words it begins. */
export type Part = { node: Node; from: number; long: number };

/** The words of a block's element, a line break as "\n", and the pieces they are made of. `skip`: nodes that aren't the page's words. */
export function wordsOf(row: HTMLElement, skip?: (node: Node) => boolean): { text: string; parts: Part[] } {
  const parts: Part[] = [];
  let text = "";
  const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const words = node.nodeType === Node.TEXT_NODE;
    if ((!words && node.nodeName !== "BR") || skip?.(node)) continue;
    const piece = words ? node.textContent! : "\n";
    parts.push({ node, from: text.length, long: piece.length });
    text += piece;
  }
  return { text, parts };
}

/** The stretch of the words from `from` to `to`, as a range over their text: both ends in text, not at a line break. */
export function rangeOf(parts: Part[], from: number, to: number): Range {
  const start = lastText(parts, (at) => at <= from);
  const end = lastText(parts, (at) => at < to);
  const range = document.createRange();
  range.setStart(start.node, from - start.from);
  range.setEnd(end.node, to - end.from);
  return range;
}

/** The last text part that begins where `before` holds: parts are in order, so a block with many matches is searched, not walked, for each. */
function lastText(parts: Part[], before: (at: number) => boolean): Part {
  let [low, high] = [0, parts.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (before(parts[mid]!.from)) low = mid + 1;
    else high = mid;
  }
  let i = low - 1;
  while (parts[i]!.node.nodeType !== Node.TEXT_NODE) i--;
  return parts[i]!;
}

/** How many characters into a block's words a place in its element is. */
export function offsetOf(row: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.selectNodeContents(row);
  before.setEnd(node, offset);
  return before.toString().length + before.cloneContents().querySelectorAll("br").length;
}

/** The place in a block's element that many characters into its words: its end where the block has fewer. */
export function placeAt(row: HTMLElement, at: number): [Node, number] {
  for (const { node, from, long } of wordsOf(row).parts) {
    const left = at - from;
    if (node.nodeType === Node.TEXT_NODE && left <= long) return [node, left];
    if (node.nodeType !== Node.TEXT_NODE && left < 1) return [node.parentNode!, [...node.parentNode!.childNodes].indexOf(node as ChildNode)];
  }
  return [row, row.childNodes.length];
}

/** Where a caret stands on the screen, that many characters into a block's words. */
export function caretBox(row: HTMLElement, at: number): DOMRect {
  const [node, offset] = placeAt(row, at);
  const range = document.createRange();
  range.setStart(node, offset);
  let box = range.getClientRects()[0];
  // WebKit has no box for a caret after the last letter of words written right to left: it stands at that letter's left.
  if (!box && node instanceof Text && offset && node.data[offset - 1] !== "\n" && getComputedStyle(node.parentElement!).direction === "rtl") {
    range.setStart(node, offset - 1);
    range.setEnd(node, offset);
    box = [...range.getClientRects()].at(-1);
  }
  const { lineHeight, direction, paddingTop, paddingInlineStart } = getComputedStyle(row);
  const line = parseFloat(lineHeight) || 24;
  if (box) return new DOMRect(box.left, box.top, 0, box.height || line);
  // An empty line has no box of its own for a caret: it stands at the start of the block's first line.
  const rest = row.getBoundingClientRect();
  const pad = parseFloat(paddingInlineStart);
  return new DOMRect(direction === "rtl" ? rest.right - pad : rest.left + pad, rest.top + parseFloat(paddingTop), 0, line);
}
