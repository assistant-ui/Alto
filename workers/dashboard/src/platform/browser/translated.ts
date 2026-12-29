// Alto while the browser translates it. Chrome takes each text off the page and puts its own there, in a <font>, and React
// goes on with the text it made: it throws when it takes that out or puts something before it, and a change to it (Pin,
// then Unpin) is seen by nobody. So a text React comes back to goes back in its place first, with the rest of its sentence.
// That then says the right thing in English: Chrome translates no text twice.
//
// Nothing here runs on a page that isn't translated: Chrome marks <html> a moment before it changes the first text.
// Apps need none of it: their frames are of another origin, which Chrome leaves as they are.

/** What Chrome put in a text's place, by the text. */
const inPlaceOf = new WeakMap<Node, HTMLElement>();
/** And the other way round. */
const textOf = new WeakMap<Node, Node>();

/** Chrome puts its <font> right before a text, then takes the text out. */
function note(changes: MutationRecord[]) {
  for (const { removedNodes, previousSibling } of changes)
    for (const text of removedNodes)
      // One that has its text already stands beside a text that React took out.
      if (text.nodeType === Node.TEXT_NODE && previousSibling?.nodeName === "FONT" && !textOf.has(previousSibling)) {
        inPlaceOf.set(text, previousSibling as HTMLElement);
        textOf.set(previousSibling, text);
      }
}

/** What a sentence is in: the nearest element that isn't part of a line. */
function blockOf(node: Node) {
  let at = node.parentElement;
  while (at?.parentElement && /^(inline|contents)$/.test(getComputedStyle(at).display)) at = at.parentElement;
  return at;
}

function follow() {
  const seen = new MutationObserver(note);
  seen.observe(document.documentElement, { childList: true, subtree: true });
  const { insertBefore, appendChild, removeChild, replaceChild } = Node.prototype;
  const nodeValue = Object.getOwnPropertyDescriptor(Node.prototype, "nodeValue")!;
  /** A text that Chrome took out, back where it was. Any other node is left alone. */
  const back = (node: Node | null) => {
    if (node?.nodeType !== Node.TEXT_NODE || node.parentNode) return;
    note(seen.takeRecords());
    const theirs = inPlaceOf.get(node);
    if (!theirs?.parentNode) return;
    // A sentence's words are anywhere in its texts by now, and some of them empty: all of its texts go back together.
    const block = blockOf(theirs);
    for (const font of [theirs, ...(block?.querySelectorAll("font") ?? [])]) {
      const text = textOf.get(font);
      if (text && !text.parentNode && font.parentNode && (font === theirs || blockOf(font) === block)) replaceChild.call(font.parentNode, text, font);
    }
  };
  Object.assign(Node.prototype, {
    insertBefore(this: Node, node: Node, before: Node | null) {
      back(node);
      back(before);
      return insertBefore.call(this, node, before);
    },
    appendChild(this: Node, node: Node) {
      back(node);
      return appendChild.call(this, node);
    },
    removeChild(this: Node, node: Node) {
      back(node);
      return removeChild.call(this, node);
    },
  });
  Object.defineProperty(Node.prototype, "nodeValue", {
    ...nodeValue,
    set(this: Node, value: string | null) {
      back(this);
      nodeValue.set!.call(this, value);
    },
  });
}

/** Called once, before React draws. */
export function watchTranslation() {
  const page = document.documentElement;
  const translated = () => /\btranslated-(ltr|rtl)\b/.test(page.className);
  if (translated()) return follow();
  const marked = new MutationObserver(() => {
    if (!translated()) return;
    marked.disconnect();
    follow();
  });
  marked.observe(page, { attributes: true, attributeFilter: ["class"] });
}
