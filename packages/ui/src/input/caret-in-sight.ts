// Imported by an app where people write down a long page: the line they write in stays in sight when the page gets lower.
// On a phone the shell ends the page above the keyboard, and the browser doesn't scroll what is in it after that.
import { atCaret } from "./own-undo";

/** How far down the page the caret's line ends, or the one-line field it is in. */
function caretFoot(el: Element | null): number | undefined {
  if (el instanceof HTMLInputElement) return el.getBoundingClientRect().bottom;
  if (el instanceof HTMLTextAreaElement) {
    let foot: number | undefined;
    atCaret(el, el.selectionDirection === "backward" ? el.selectionStart : el.selectionEnd, (end, copy) => {
      copy.style.top = `${el.offsetTop - el.scrollTop}px`;
      foot = end.getBoundingClientRect().bottom;
    });
    return foot;
  }
  const { focusNode: node, focusOffset: at } = getSelection()!;
  if (!node || !(el as HTMLElement | null)?.isContentEditable) return;
  const caret = document.createRange();
  caret.setStart(node, at);
  const drawn = caret.getBoundingClientRect();
  if (drawn.height) return drawn.bottom;
  const lineOf = (on: Element) => parseFloat(getComputedStyle(on).lineHeight) || 24;
  // A blank line within a text, which not every browser has a box for: the line break after the caret ends it, and has one.
  const next = node instanceof Text ? (at < node.length ? node : node.nextSibling) : node.childNodes[at];
  if (next instanceof Text) {
    const from = next === node ? at : 0;
    caret.setStart(next, from);
    caret.setEnd(next, Math.min(from + 1, next.length));
    const after = caret.getBoundingClientRect();
    if (after.height) return after.bottom;
  }
  // On an empty line the caret has no box of its own: the line has, and Docs' last one goes on to the page's foot.
  for (const on of [next, node, node.parentElement]) {
    if (!(on instanceof Element) || !on.getBoundingClientRect().height) continue;
    return on.getBoundingClientRect().top + parseFloat(getComputedStyle(on).paddingTop) + lineOf(on);
  }
}

let high = innerHeight;
// Scrolls up a line that was in sight and isn't since the page got lower, just into sight again.
addEventListener("resize", () => {
  const fell = high - innerHeight;
  high = innerHeight;
  if (fell <= 0) return;
  let foot = caretFoot(document.activeElement) ?? 0;
  for (let box = document.activeElement; box; box = box.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
    const under = foot - Math.min(high, box.getBoundingClientRect().bottom);
    // Under by a line more than the page fell, it was out of sight before: the person is reading elsewhere.
    if (under <= 0 || under > fell + 16) continue;
    const top = box.scrollTop;
    box.scrollTop += Math.ceil(under);
    foot -= box.scrollTop - top;
  }
});
