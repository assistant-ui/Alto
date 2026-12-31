/** Where the caret is drawn in `el`, which is contenteditable: its line, where the browser has no box for the caret itself. */
export function caretBox(el: Element): DOMRect | undefined {
  const { focusNode: node, focusOffset: at } = getSelection()!;
  if (!node || !el.contains(node)) return;
  const caret = document.createRange();
  caret.setStart(node, at);
  const drawn = caret.getBoundingClientRect();
  const next = node instanceof Text ? (at < node.length ? node : node.nextSibling) : node.childNodes[at];
  // Right after a line break WebKit and Firefox draw it on the line above: what comes next is on its own line.
  const broke = !!next && node instanceof Text && node.data[at - 1] === "\n";
  if (drawn.height && !broke) return drawn;
  // A blank line within a text: the line break after the caret ends it, and has a box.
  if (next instanceof Text) {
    const from = next === node ? at : 0;
    caret.setStart(next, from);
    caret.setEnd(next, Math.min(from + 1, next.length));
    const after = caret.getBoundingClientRect();
    if (after.height) return after;
  }
  // On an empty line the caret has no box of its own: the line has, and Docs' last one goes on to the page's foot.
  for (const on of drawn.height ? [next] : [next, node, node.parentElement]) {
    if (!(on instanceof Element)) continue;
    const { left, top, width, height } = on.getBoundingClientRect();
    const { paddingTop, lineHeight } = getComputedStyle(on);
    if (height) return new DOMRect(left, top + parseFloat(paddingTop), width, parseFloat(lineHeight) || 24);
  }
  return drawn.height ? drawn : undefined;
}
