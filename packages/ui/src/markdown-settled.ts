// HTML from a long text, made harmless to a page's time (not safe: it is cleaned on the page). Its tags may be left open or
// closed in any order, and what a browser makes of that can take it minutes. So a parser that does as a browser does reads
// it here, in the worker, and it goes to the page as what came of it: each tag closed, and no more than a page draws.
import { defaultTreeAdapter, type DefaultTreeAdapterTypes, parseFragment, serialize } from "parse5";
import { counting, HTML_MAX, shaped } from "./markdown-limits";

type Attrs = Parameters<typeof defaultTreeAdapter.createElement>[2];
/** How many places a cell takes one way, as a browser reads it: `most` it is, and a row's "0" is all there are. */
const places = (attrs: Attrs, name: "rowspan" | "colspan", most: number) => {
  const n = Number.parseInt(attrs.find((a) => a.name === name)?.value ?? "", 10);
  if (n === 0 && name === "rowspan") return most;
  return n > 0 ? Math.min(most, n) : 1;
};

/** For one text: its parts, if it has several, count together. Throws where they are too much. */
export function settling(): (html: string) => string {
  const count = counting();
  let length = 0;
  const treeAdapter: typeof defaultTreeAdapter = {
    ...defaultTreeAdapter,
    createElement(tag, namespace, attrs) {
      const floats = (tag === "img" || tag === "table") && attrs.some((a) => a.name === "align");
      count(tag, attrs.length ? places(attrs, "rowspan", 65_534) * places(attrs, "colspan", 1000) : 1, floats);
      // A tag left open is made again further on, with its attributes.
      for (const a of attrs) length += a.value.length;
      if (length > HTML_MAX) throw new Error("Too much Markdown to draw.");
      return defaultTreeAdapter.createElement(tag, namespace, attrs);
    },
    // Comments go: nobody sees them, and each would part the words round it.
    appendChild: (parent, node) => void (defaultTreeAdapter.isCommentNode(node) || defaultTreeAdapter.appendChild(parent, node)),
    insertBefore: (parent, node, before) => void (defaultTreeAdapter.isCommentNode(node) || defaultTreeAdapter.insertBefore(parent, node, before)),
  };
  return (html) => {
    // As a page's template reads it: no script runs there, so what is in <noscript> counts.
    const options = { treeAdapter, scriptingEnabled: false };
    const root = parseFragment(html, options);
    shaped<DefaultTreeAdapterTypes.Node>(root, (n) => ("content" in n ? n.content.childNodes : "childNodes" in n ? n.childNodes : []).flatMap((node) => ("tagName" in node ? { tag: node.tagName, node } : [])));
    return serialize(root, options);
  };
}
