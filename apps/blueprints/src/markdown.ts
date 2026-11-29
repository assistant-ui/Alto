// The page's Markdown: what a blueprint uses (headings, paragraphs, lists, code, quotes, rules, `Label: value` facts and
// `Constraint: … Source: …` lines), built as DOM nodes, never HTML strings, so nothing in a blueprint runs.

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

const FENCE = /^\s*(```|~~~)/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+/;
const HEADING = /^#{1,6}\s/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FACT = /^([A-Z][\w /-]{0,30}):\s+(.+)$/;
const CONSTRAINT = /^Constraint:\s+(.*?)\s*(?:\bSource:\s*(.*))?$/;

/**
 * A Markdown text's blocks: a heading, a paragraph, a list item (with the lines that continue it), a code block, a
 * quote, a rule. Blank lines only separate them.
 */
function blocks(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let cur: string[] = [];
  let kind: "para" | "item" | "quote" | undefined;
  const flush = () => {
    if (cur.length) out.push(cur.join("\n"));
    cur = [];
    kind = undefined;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      flush();
      const mark = FENCE.exec(line)![1]!;
      const code = [line];
      while (++i < lines.length) {
        code.push(lines[i]!);
        if (lines[i]!.trim().startsWith(mark)) break;
      }
      out.push(code.join("\n"));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) {
      flush();
      out.push(line);
      continue;
    }
    if (ITEM.test(line)) {
      flush();
      cur = [line];
      kind = "item";
      continue;
    }
    if (line.startsWith(">")) {
      if (kind !== "quote") flush();
      cur.push(line);
      kind = "quote";
      continue;
    }
    if (kind === "quote" || /^Constraint:\s/.test(line)) flush();
    if (!kind) kind = "para";
    cur.push(line);
  }
  flush();
  return out;
}

/** What a block is: a heading's level, a list item (its indent), a quote, code, a rule, a paragraph. */
function blockKind(block: string): string {
  if (FENCE.test(block)) return "code";
  const h = /^(#{1,6})\s/.exec(block);
  if (h) return `h${h[1]!.length}`;
  if (RULE.test(block)) return "rule";
  const item = ITEM.exec(block);
  if (item) return `item${item[1]!.length}`;
  if (block.startsWith(">")) return "quote";
  return "para";
}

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
  return lines.every((l) => FACT.test(l) && !CONSTRAINT.test(l)) ? lines.map((l) => FACT.exec(l)!.slice(1, 3) as [string, string]) : null;
};

/** A constraint's line: marked as one, its rule, and where it comes from. */
function constraint(text: string): Node[] | null {
  const m = CONSTRAINT.exec(text);
  if (!m) return null;
  const space = () => document.createTextNode(" ");
  return [el("span", { className: "constraint-label" }, "Constraint"), space(), ...inline(m[1]!), ...(m[2] ? [space(), el("span", { className: "constraint-source" }, "Source: ", ...inline(m[2]))] : [])];
}

function blockElement(block: string): HTMLElement {
  const kind = blockKind(block);
  if (kind === "code") {
    const lines = block.split("\n");
    return el("pre", {}, el("code", {}, lines.slice(1, lines[lines.length - 1]!.trim().match(/^(```|~~~)/) ? -1 : undefined).join("\n")));
  }
  if (kind === "rule") return el("hr");
  if (kind.startsWith("h")) return el(`h${Math.min(4, Number(kind.slice(1)) + 1)}` as "h2", {}, ...inline(body(block)));
  const rule = constraint(body(block));
  if (kind.startsWith("item")) {
    const m = ITEM.exec(block)!;
    const ordered = /\d/.test(m[2]!);
    const li = el("li", { "data-indent": Math.min(4, Math.floor(m[1]!.length / 2)) || undefined, ...(ordered && { value: parseInt(m[2]!, 10) }), ...(rule && { className: "constraint" }) }, ...(rule ?? inline(body(block))));
    li.dataset.list = ordered ? "ol" : "ul";
    return li;
  }
  if (kind === "quote") return el("blockquote", {}, el("p", {}, ...inline(body(block))));
  if (rule) return el("p", { className: "constraint" }, ...rule);
  const f = facts(block);
  if (f) return el("dl", { className: "facts" }, ...f.flatMap(([label, value]) => [el("dt", {}, label), el("dd", {}, ...inline(value))]));
  return el("p", {}, ...inline(body(block)));
}

/** A text as the page shows it. The title (the first `# ` line) is left out: the page shows it in its header. */
export function render(text: string): HTMLElement {
  const article = el("article", { className: "doc" });
  let list: HTMLElement | undefined;
  let titled = false;
  for (const block of blocks(text)) {
    if (!titled && /^#\s/.test(block)) {
      titled = true;
      continue;
    }
    const node = blockElement(block);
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
  return article;
}
