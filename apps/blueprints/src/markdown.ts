// The page's Markdown: what a blueprint uses (headings, paragraphs, lists, code, quotes, rules, and `Label: value`
// facts), built as DOM nodes, never HTML strings, so nothing in a blueprint runs. A block carries how a proposal
// changes it (backend/src/diff.ts blockDiff): come, gone, or changed word by word.
import { blockKind, wordDiff, type BlockChange, type WordRun } from "../backend/src/diff";

type Child = Node | string | false | undefined;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v as EventListener);
    else if (k === "className" || k === "textContent" || k === "title" || k === "disabled" || k === "type" || k === "value") (node as unknown as Record<string, unknown>)[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== undefined && c !== false) node.append(c);
  return node;
}

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(\b_[^_\s][^_\n]*_\b)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))|(https?:\/\/[^\s)<>]+[^\s)<>.,;:!?'"])/g;

/** A line's inline Markdown: code, bold, italic, links (https only, opened outside). */
export function inline(text: string): Node[] {
  const out: Node[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(document.createTextNode(text.slice(last, m.index)));
    const s = m[0];
    if (m[1]) out.push(el("code", {}, s.slice(1, -1)));
    else if (m[2]) out.push(el("strong", {}, ...inline(s.slice(2, -2))));
    else if (m[3] || m[4]) out.push(el("em", {}, ...inline(s.slice(1, -1))));
    else if (m[5]) {
      const [, label, href] = /^\[([^\]]+)\]\((.+)\)$/.exec(s)!;
      out.push(el("a", { href, target: "_blank", rel: "noopener noreferrer" }, ...inline(label!)));
    } else out.push(el("a", { href: s, target: "_blank", rel: "noopener noreferrer" }, s.replace(/^https?:\/\//, "")));
    last = m.index! + s.length;
  }
  if (last < text.length) out.push(document.createTextNode(text.slice(last)));
  return out;
}

/** A word diff's runs, each run's inline Markdown inside its mark. */
function runs(list: WordRun[]): Node[] {
  return list.map((r) => (r.op === "same" ? el("span", {}, ...inline(r.text)) : el(r.op, {}, ...inline(r.text))));
}

const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+/;
const FACT = /^([A-Z][\w /-]{0,30}):\s+(.+)$/;

/** A block's text without its Markdown prefix (a heading's #s, a list item's marker), on one line. */
function body(block: string): string {
  const kind = blockKind(block);
  if (kind.startsWith("h")) return block.replace(/^#{1,6}\s+/, "").replace(/\s*#+\s*$/, "");
  if (kind.startsWith("item")) return block.replace(ITEM, "").replace(/\n\s*/g, " ");
  if (kind === "quote") return block.replace(/^>\s?/gm, "").replace(/\n/g, " ");
  return block.replace(/\n/g, " ");
}

/** Lines that are all `Label: value` facts. */
const facts = (block: string) => {
  const lines = block.split("\n");
  return lines.every((l) => FACT.test(l)) ? lines.map((l) => FACT.exec(l)!.slice(1, 3) as [string, string]) : null;
};

/** One block as an element, its content `content` (its own inline Markdown, or a word diff's runs). */
function blockElement(block: string, content?: Node[]): HTMLElement {
  const kind = blockKind(block);
  const text = () => content ?? inline(body(block));
  if (kind === "code") {
    const lines = block.split("\n");
    const code = lines.slice(1, lines[lines.length - 1]!.trim().match(/^(```|~~~)/) ? -1 : undefined).join("\n");
    return el("pre", {}, el("code", {}, content ? el("span", {}, ...content) : code));
  }
  if (kind === "rule") return el("hr");
  if (kind.startsWith("h")) {
    const level = Math.min(4, Number(kind.slice(1)) + 1);
    return el(`h${level}` as "h2", {}, ...text());
  }
  if (kind.startsWith("item")) {
    const m = ITEM.exec(block)!;
    const ordered = /\d/.test(m[2]!);
    const li = el("li", { "data-indent": Math.min(4, Math.floor(m[1]!.length / 2)) || undefined, ...(ordered && { value: parseInt(m[2]!, 10) }) }, ...text());
    li.dataset.list = ordered ? "ol" : "ul";
    return li;
  }
  if (kind === "quote") return el("blockquote", {}, el("p", {}, ...text()));
  const f = !content && facts(block);
  if (f) return el("dl", { className: "facts" }, ...f.flatMap(([label, value]) => [el("dt", {}, label), el("dd", {}, ...inline(value))]));
  return el("p", {}, ...text());
}

/**
 * A text's blocks as the page shows them, each with how it changes: `same`, `ins` (it comes), `del` (it goes), or
 * `change` (its words). The title (the first `# ` line) is left out: the page shows it in its header. Adjacent list
 * items go into one list.
 */
export function render(changes: BlockChange[], { skipTitle = true }: { skipTitle?: boolean } = {}): { article: HTMLElement; marks: HTMLElement[] } {
  const article = el("article", { className: "doc" });
  const marks: HTMLElement[] = [];
  let list: HTMLElement | undefined;
  let titled = !skipTitle;
  let prevChanged = false;
  for (const c of changes) {
    const block = c.op === "change" ? c.to : c.text;
    if (!titled && c.op !== "del" && /^#\s/.test(block)) {
      titled = true;
      if (c.op === "same") continue;
    }
    let node: HTMLElement;
    if (c.op === "change") {
      const kind = blockKind(c.to);
      node = blockElement(c.to, runs(wordDiff(kind === "code" ? c.from : body(c.from), kind === "code" ? c.to : body(c.to))));
      node.classList.add("changed");
    } else {
      node = blockElement(block);
      if (c.op !== "same") node.classList.add(c.op === "ins" ? "came" : "went");
    }
    const changed = c.op !== "same";
    // The first block of each run of changes is where "next change" goes.
    if (changed && !prevChanged) marks.push(node);
    prevChanged = changed;
    if (node.tagName === "LI") {
      const type = node.dataset.list!;
      if (!list || list.tagName.toLowerCase() !== type) {
        list = el(type as "ul");
        article.append(list);
      }
      list.append(node);
      continue;
    }
    list = undefined;
    article.append(node);
  }
  return { article, marks };
}
