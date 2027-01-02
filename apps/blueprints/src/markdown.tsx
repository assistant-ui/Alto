// The page's Markdown: what a blueprint uses (headings, paragraphs, lists, code, quotes, rules and `Label: value`
// facts), built as React elements, never HTML strings, so nothing in a blueprint runs.
import { addressEnd } from "alto-ui/bare-address";
import type { ReactNode } from "react";
import { INLINE } from "../shared/inline";

/**
 * A line's inline Markdown: code, bold, italic, links (https only, opened outside). Drawn with alto-ui's inline-code
 * and inline-link, so it looks the same in a blueprint (alto-ui's prose) and anywhere else on the page.
 */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  const pattern = new RegExp(INLINE);
  for (let m; (m = pattern.exec(text)); pattern.lastIndex = last) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = m.index;
    const end = m.groups!.url ? addressEnd(m[0]) : m[0].length;
    if (end < m[0].length) {
      // Read the shorter address again in case it now ends in ASCII punctuation.
      const prefix = m[0].slice(0, end);
      pattern.lastIndex = 0;
      m = pattern.exec(prefix);
      if (!m) {
        out.push(prefix);
        last = k + end;
        continue;
      }
    }
    const { code, strong, em, slanted, label, href, url } = m.groups!;
    if (code) out.push(<code key={k} className="inline-code">{code.replace(/^ (.*) $/, "$1")}</code>);
    else if (strong) out.push(<strong key={k} className="font-semibold">{inline(strong)}</strong>);
    else if (em || slanted) out.push(<em key={k}>{inline((em || slanted)!)}</em>);
    else out.push(<a key={k} href={href ?? url} target="_blank" rel="noopener noreferrer" className="inline-link">{label ? inline(label) : url!.replace(/^https?:\/\//, "")}</a>);
    last = k + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const FENCE = /^\s*(`{3,}|~{3,})/;
/** A line that opens a code block: a fence whose words after it have no backtick (```npm run build``` is inline code). */
const opens = (line: string) => FENCE.test(line) && !/`/.test(/^\s*`*(.*)$/.exec(line)![1]!);
/** Whether `line` closes the block its opening fence `mark` began: the same character, at least as many, nothing after. */
const closes = (mark: string, line: string) => {
  const m = /^\s*(`{3,}|~{3,})\s*$/.exec(line);
  return !!m && m[1]![0] === mark[0] && m[1]!.length >= mark.length;
};
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+/;
const HEADING = /^#{1,6}\s/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FACT = /^([A-Z][\w /-]{0,30}):\s+(.+)$/;

/** A block's text and the lines of the source it spans (from 1), which a selection in it is quoted by (reportSelection). */
type Block = { text: string; first: number; last: number };

/**
 * A Markdown text's blocks: a heading, a paragraph, a list item (with the lines that continue it), a code block, a
 * quote, a rule. Blank lines only separate them.
 */
function blocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let cur: string[] = [];
  let from = 0;
  let kind: "para" | "item" | "quote" | undefined;
  const flush = () => {
    if (cur.length) out.push({ text: cur.join("\n"), first: from + 1, last: from + cur.length });
    cur = [];
    kind = undefined;
  };
  /** A block of its own: lines `at` to `to` (0-based). */
  const whole = (at: number, to: number) => out.push({ text: lines.slice(at, to + 1).join("\n"), first: at + 1, last: to + 1 });
  /** The line `i` goes into the block being built, which starts there if it's the first. */
  const add = (i: number) => {
    if (!cur.length) from = i;
    cur.push(lines[i]!);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (opens(line)) {
      flush();
      const mark = FENCE.exec(line)![1]!;
      const at = i;
      while (++i < lines.length) if (closes(mark, lines[i]!)) break;
      whole(at, Math.min(i, lines.length - 1));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (HEADING.test(line) || RULE.test(line)) {
      flush();
      whole(i, i);
      continue;
    }
    if (ITEM.test(line)) {
      flush();
      add(i);
      kind = "item";
      continue;
    }
    if (line.startsWith(">")) {
      if (kind !== "quote") flush();
      add(i);
      kind = "quote";
      continue;
    }
    if (kind === "quote") flush();
    if (!kind) kind = "para";
    add(i);
  }
  flush();
  return out;
}

/** What a block is: a heading's level, a list item (its indent), a quote, code, a rule, a paragraph. */
function blockKind(block: string): string {
  if (opens(block.split("\n", 1)[0]!)) return "code";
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
  return lines.every((l) => FACT.test(l)) ? lines.map((l) => FACT.exec(l)!.slice(1, 3) as [string, string]) : null;
};


const INDENT = ["", "ml-5", "ml-10", "ml-10", "ml-10"];

/** A block as an element, with the lines it spans (data-line, data-last); a list item says which list it goes in. */
function blockElement({ text: block, first, last }: Block, k: number): { list?: "ul" | "ol"; node: ReactNode } {
  const at = { "data-line": first, "data-last": last };
  const kind = blockKind(block);
  if (kind === "code") {
    const lines = block.split("\n");
    const closed = lines.length > 1 && closes(FENCE.exec(lines[0]!)![1]!, lines[lines.length - 1]!);
    const code = lines.slice(1, closed ? -1 : undefined).join("\n");
    return { node: <pre key={k} {...at}><code>{code}</code></pre> };
  }
  if (kind === "rule") return { node: <hr key={k} {...at} /> };
  if (kind.startsWith("h")) {
    const level = Math.min(4, Number(kind.slice(1)) + 1);
    const H = `h${level}` as "h2";
    return { node: <H key={k} {...at}>{inline(body(block))}</H> };
  }
  if (kind.startsWith("item")) {
    const m = ITEM.exec(block)!;
    const ordered = /\d/.test(m[2]!);
    const indent = Math.min(4, Math.floor(m[1]!.length / 2));
    return {
      list: ordered ? "ol" : "ul",
      node: (
        <li key={k} {...at} value={ordered ? parseInt(m[2]!, 10) : undefined} className={INDENT[indent] || undefined}>
          {inline(body(block))}
        </li>
      ),
    };
  }
  if (kind === "quote") return { node: <blockquote key={k} {...at}>{inline(body(block))}</blockquote> };
  const f = facts(block);
  if (f)
    return {
      node: (
        <dl key={k} {...at} className="grid grid-cols-[minmax(5.5rem,max-content)_1fr] gap-x-4 max-sm:grid-cols-1">
          {f.map(([label, value], i) => [
            <dt key={`t${i}`} className="text-meta leading-[inherit] text-muted-foreground">{label}</dt>,
            <dd key={`d${i}`} className="max-sm:mb-1.5">{inline(value)}</dd>,
          ])}
        </dl>
      ),
    };
  return { node: <p key={k} {...at}>{inline(body(block))}</p> };
}

/** A text as the page shows it. The title (the first `# ` line) is left out: the page shows it in its header. */
export function render(text: string): ReactNode {
  const out: ReactNode[] = [];
  let list: { type: "ul" | "ol"; items: ReactNode[] } | undefined;
  let titled = false;
  const close = () => {
    if (!list) return;
    const L = list.type;
    out.push(<L key={`l${out.length}`}>{list.items}</L>);
    list = undefined;
  };
  blocks(text).forEach((block, i) => {
    if (!titled && /^#\s/.test(block.text)) {
      titled = true;
      return;
    }
    const b = blockElement(block, i);
    if (b.list) {
      if (list?.type !== b.list) {
        close();
        list = { type: b.list, items: [] };
      }
      list.items.push(b.node);
      return;
    }
    close();
    out.push(b.node);
  });
  close();
  return <article className="prose">{out}</article>;
}
