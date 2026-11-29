// The page's Markdown: what a blueprint uses (headings, paragraphs, lists, code, quotes, rules, `Label: value` facts and
// `Constraint: … Source: …` lines), built as React elements, never HTML strings, so nothing in a blueprint runs.
import type { ReactNode } from "react";

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(\b_[^_\s][^_\n]*_\b)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))|(https?:\/\/[^\s)<>]+[^\s)<>.,;:!?'"])/g;

/** Inline code, as the Board's Markdown draws it. */
export const CODE = "rounded bg-foreground/[0.07] px-1 py-px font-mono text-[0.9em]";
export const LINK = "underline decoration-foreground/30 underline-offset-2";

/** A line's inline Markdown: code, bold, italic, links (https only, opened outside). */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const s = m[0];
    const k = m.index;
    if (m[1]) out.push(<code key={k} className={CODE}>{s.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k} className="font-semibold">{inline(s.slice(2, -2))}</strong>);
    else if (m[3] || m[4]) out.push(<em key={k}>{inline(s.slice(1, -1))}</em>);
    else if (m[5]) {
      const [, label, href] = /^\[([^\]]+)\]\((.+)\)$/.exec(s)!;
      out.push(<a key={k} href={href} target="_blank" rel="noopener noreferrer" className={LINK}>{inline(label!)}</a>);
    } else out.push(<a key={k} href={s} target="_blank" rel="noopener noreferrer" className={LINK}>{s.replace(/^https?:\/\//, "")}</a>);
    last = m.index + s.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const FENCE = /^\s*(```|~~~)/;
const ITEM = /^(\s*)([-*+]|\d{1,3}[.)])\s+/;
const HEADING = /^#{1,6}\s/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FACT = /^([A-Z][\w /-]{0,30}):\s+(.+)$/;
const CONSTRAINT = /^Constraint:\s+(.*?)\s*(?:\bSource:\s*(.*))?$/;

/** A block's text and the lines of the source it spans (from 1), which a selection in it is quoted by (page.tsx reportSelection). */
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
    if (FENCE.test(line)) {
      flush();
      const mark = FENCE.exec(line)![1]!;
      const at = i;
      while (++i < lines.length) if (lines[i]!.trim().startsWith(mark)) break;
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
    if (kind === "quote" || /^Constraint:\s/.test(line)) flush();
    if (!kind) kind = "para";
    add(i);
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
function constraint(text: string): ReactNode | null {
  const m = CONSTRAINT.exec(text);
  if (!m) return null;
  return (
    <>
      <span className="mr-1.5 rounded bg-brand/10 px-1.5 py-px align-[1px] text-caption font-medium text-brand">Constraint</span>
      {inline(m[1]!)}
      {m[2] && <span className="text-muted-foreground"> Source: {inline(m[2])}</span>}
    </>
  );
}

const CONSTRAINT_LINE = "border-l-2 border-brand/60 pl-3";
const INDENT = ["", "ml-5", "ml-10", "ml-10", "ml-10"];

/** A block as an element, with the lines it spans (data-line, data-last); a list item says which list it goes in. */
function blockElement({ text: block, first, last }: Block, k: number): { list?: "ul" | "ol"; node: ReactNode } {
  const at = { "data-line": first, "data-last": last };
  const kind = blockKind(block);
  if (kind === "code") {
    const lines = block.split("\n");
    const code = lines.slice(1, lines[lines.length - 1]!.trim().match(/^(```|~~~)/) ? -1 : undefined).join("\n");
    return { node: <pre key={k} {...at} className="overflow-x-auto rounded-surface bg-muted px-3 py-2.5 font-mono text-meta"><code>{code}</code></pre> };
  }
  if (kind === "rule") return { node: <hr key={k} {...at} className="my-6 h-px border-0 bg-foreground/[0.08]" /> };
  if (kind.startsWith("h")) {
    const level = Math.min(4, Number(kind.slice(1)) + 1);
    const H = `h${level}` as "h2";
    return { node: <H key={k} {...at} className={level === 2 ? "pt-4 text-title" : "pt-2 font-semibold"}>{inline(body(block))}</H> };
  }
  const rule = constraint(body(block));
  if (kind.startsWith("item")) {
    const m = ITEM.exec(block)!;
    const ordered = /\d/.test(m[2]!);
    const indent = Math.min(4, Math.floor(m[1]!.length / 2));
    return {
      list: ordered ? "ol" : "ul",
      node: (
        <li key={k} {...at} value={ordered ? parseInt(m[2]!, 10) : undefined} className={[INDENT[indent], rule && `-ml-5 list-none ${CONSTRAINT_LINE}`].filter(Boolean).join(" ")}>
          {rule ?? inline(body(block))}
        </li>
      ),
    };
  }
  if (kind === "quote") return { node: <blockquote key={k} {...at} className="rounded-xl bg-muted/60 px-3.5 py-2 text-foreground/80">{inline(body(block))}</blockquote> };
  if (rule) return { node: <p key={k} {...at} className={CONSTRAINT_LINE}>{rule}</p> };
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
    out.push(<L key={`l${out.length}`} className={`${L === "ol" ? "list-decimal" : "list-disc"} space-y-1 pl-5`}>{list.items}</L>);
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
  return <article className="space-y-3 text-message break-words">{out}</article>;
}
