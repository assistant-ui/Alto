// How much Markdown a page draws of one text. Past it the text is shown as it was written.
import { fromTable } from "../text/from-table";

/**
 * More than Markdown's documents have (900 KB; Preview reads files up to 300 KB as Markdown): most of a long one may be a
 * picture in it. Forge shows files up to 2 MB: a Markdown file between the two is shown as its text.
 */
const SOURCE_MAX = 1024 * 1024;
const CELLS_MAX = 100_000;
const ELEMENTS_MAX = 40_000;
const DEPTH_MAX = 250;

/** How many cells its tables come to at most: each line that could be the one under a header, times the lines up to a blank one. */
function cellsIn(source: string): number {
  let cells = 0;
  let columns = 0;
  // A lone \r ends a line too, and only spaces make a blank one.
  for (const line of source.split(/\r\n?|\n/)) {
    if (/^[ \t]*$/.test(line)) columns = 0;
    else if (line.includes("|") && line.includes("-") && /^[\s>*+\d.)|:-]+$/.test(line)) columns = Math.max(columns, line.split("|").length);
    cells += columns;
  }
  return cells;
}

/** This many quotes and lists begun in each other. */
const DEEP = /(?:(?:>|[-+*][ \t]|\d{1,9}[.)][ \t])[ \t]*){100}/;

/**
 * Whether `source` is more than a page draws. Its rows are filled up to the header's columns, so a table can ask for far
 * more cells than it has characters: one that somebody wrote never does.
 */
export const tooMuch = (source: string): boolean => source.length > SOURCE_MAX || cellsIn(source) > Math.min(CELLS_MAX, Math.max(2000, source.length)) || DEEP.test(source);

const SHORT = 10_000;
const SIGNS_MAX = 400;
/** What may be an address is read to its end again and again, however few signs it has. */
const addressLike = (word: string) => word.length > 500 && /www\.|https?:|@/i.test(word);
/**
 * Whether the page may parse `source` itself. Any other goes to a worker (within), which is stopped when it takes too
 * long: how long a text takes can't be foretold, but what takes long is many signs or lines (each may be held against all
 * the others), so one with few of them is quick whatever it says. Only a cell may ask for much in few. A page may show many texts.
 */
export const isQuick = (source: string): boolean => source.length <= SHORT && !/(?:row|col)span/i.test(source) && (source.length <= SIGNS_MAX || (source.match(/[^\p{L}\p{M}\p{N} \t]/gu)?.length ?? 0) <= SIGNS_MAX) && !source.split(/\s+/).some(addressLike);

/**
 * The class for what shows `text`, where a word in it is so long that it is no word (letters pasted, a key): Chromium takes
 * seconds to put Geist's kerning into one, as a page or as it was written.
 */
export const unkerned = (text: string): string | undefined => (text.split(/\s+/).some((word) => word.length > 5000) ? "unkerned" : undefined);

/** What a step reads of a node of either tree. */
type Node = { type: string; tagName?: string; children?: unknown[]; identifier?: string; url?: string; title?: string | null; position?: { start: { offset?: number }; end: { offset?: number } } };
const TOO_MUCH = "Too much Markdown to draw.";

/** How long the addresses may be together: one written once ([a]: …) may be used any number of times, and is copied for each. */
const ADDRESSES_MAX = 8 * 1024 * 1024;
/** A remark step that throws past it, wherever and however the addresses are written. */
export const addressed = () => (tree: Node) => {
  const long = new Map<string, number>();
  const used: string[] = [];
  const left = [tree];
  for (let n = left.pop(); n; n = left.pop()) {
    if (n.type === "definition") long.set(n.identifier!, Math.max(long.get(n.identifier!) ?? 0, (n.url?.length ?? 0) + (n.title?.length ?? 0)));
    else if (n.type === "linkReference" || n.type === "imageReference") used.push(n.identifier!);
    for (const c of n.children ?? []) left.push(c as Node);
  }
  let sum = 0;
  for (const id of used) if ((sum += long.get(id) ?? 0) > ADDRESSES_MAX) throw new Error(TOO_MUCH);
};

/**
 * A remark step for a message: "[PR]: https://…" defines a link to Markdown and "[^1]: …" a footnote, and one that nothing drawn
 * points to draws nothing, so its words would be missing. It is drawn where it stands, as written, but for a hidden comment
 * ("[//]: # (…)"). In a file it stays hidden.
 */
export function defined(this: { parse: (text: string) => unknown }) {
  const defines = (n: Node) => n.type === "definition" || n.type === "footnoteDefinition";
  /** [1] and [^1] may both be there. */
  const nameOf = (n: Node) => `${n.type.startsWith("footnote") ? "^" : ""}${n.identifier}`;
  const inside = (n: Node) => (n.children ?? []) as Node[];
  return (tree: Node, file: { value: unknown }) => {
    const written = (n: Node) => String(file.value).slice(n.position!.start.offset, n.position!.end.offset);
    /** What each name stands for: the first that defines it, as Markdown has it. */
    const named = new Map<string, Node>();
    const notes: Node[] = [];
    const over: Node[] = [];
    const left = [tree];
    for (let n = left.pop(); n; n = left.pop()) {
      if (defines(n) && !named.has(nameOf(n))) named.set(nameOf(n), n);
      if (n.type === "footnoteDefinition") notes.push(n);
      const children = inside(n);
      if (children.some(defines)) over.push(n);
      // The last one first on the pile, so they come off as they stand in the text.
      for (let i = children.length; i--; ) left.push(children[i]!);
    }
    /** Those that something drawn points to. */
    const used = new Set<Node>();
    /** The footnotes drawn where they stand. */
    const placed = new Set<Node>();
    const draw = (from: Node) => {
      const left = [from];
      for (let n = left.pop(); n; n = left.pop()) {
        const to = n.type === "linkReference" || n.type === "imageReference" || n.type === "footnoteReference" ? named.get(nameOf(n)) : undefined;
        // It has no footnote to lead to at the end.
        if (to && placed.has(to)) Object.assign(n, { type: "text", value: written(n) });
        else if (to && !used.has(to)) (used.add(to), left.push(to));
        for (const c of inside(n)) if (!defines(c)) left.push(c);
      }
    };
    draw(tree);
    for (const note of notes) if (!used.has(note)) (placed.add(note), draw(note));
    const put = (n: Node, out: Node[]) => {
      if (!defines(n) || used.has(n) || (n.type === "definition" && (n.url === "#" || !n.url))) return void out.push(n);
      if (n.type === "definition") return void out.push(...inside(this.parse(`\\${written(n)}`) as Node));
      const [first, ...rest] = inside(n);
      const begins = { type: "text", value: `${/^\[\^(?:\\.|[^\\\]])*\]:/.exec(written(n))![0]} ` };
      const paragraph = first?.type === "paragraph";
      out.push({ type: "paragraph", children: [begins, ...(paragraph ? inside(first) : [])] });
      for (const c of paragraph || !first ? rest : [first, ...rest]) put(c, out);
    };
    for (const n of over) {
      if (placed.has(n)) continue;
      const out: Node[] = [];
      for (const c of inside(n)) put(c, out);
      n.children = out;
    }
  };
}

/** How much of what is slow to lay out: each is held against the others of its kind, and time goes by the square. Code is a part of its own, with its button and its colors. */
const SLOW: Record<string, number> = { li: 1, q: 4, pre: 5 };
/** One that the words go round: each is held against all before it. */
const FLOATS = 4;
const SLOW_MAX = 10_000;
/** How many places its cells take that reach over more than one. */
const SPANS_MAX = 10_000;

/** Counts a page's elements as they are made, and throws where a browser would take too long with them. `spans`: the places a cell takes. `floats`: words go round it. */
export function counting(): (tag: string, spans?: number, floats?: boolean) => void {
  let elements = 0;
  let slow = 0;
  let places = 0;
  return (tag, spans = 1, floats = false) => {
    slow += (fromTable(SLOW, tag) ?? 0) + (floats ? FLOATS : 0);
    if (spans > 1) places += spans;
    if (++elements > ELEMENTS_MAX || slow > SLOW_MAX || places > SPANS_MAX) throw new Error(TOO_MUCH);
  };
}

/** What begins rows of its own; everything else stands in the rows of what it is in. */
const BLOCKS = new Set("blockquote caption dd details div dl dt figcaption figure h1 h2 h3 h4 h5 h6 hr li ol p pre summary table tbody td tfoot th thead tr ul".split(" "));
/** The most that stands in the rows of one block: laying them out takes time by the square, too. */
const ROWS_MAX = 4000;

/** Throws where a tree goes deeper than a page's may, or one block has too much in its rows. `elements`: a node's, each with its tag. */
export function shaped<N>(root: N, elements: (node: N) => { tag: string; node: N }[]): void {
  let level = [{ node: root, rows: { has: 0 } }];
  for (let depth = 0; level.length; depth++) {
    if (depth > DEPTH_MAX) throw new Error(TOO_MUCH);
    level = level.flatMap(({ node, rows }) =>
      elements(node).map((e) => {
        if (BLOCKS.has(e.tag)) return { node: e.node, rows: { has: 0 } };
        if (++rows.has > ROWS_MAX) throw new Error(TOO_MUCH);
        return { node: e.node, rows };
      }),
    );
  }
}

/** A rehype step that throws where the page would get too many elements, or too deep in each other. */
export const bounded = () => (tree: Node) => {
  const count = counting();
  shaped(tree, (n) =>
    ((n.children ?? []) as Node[]).flatMap((node) => {
      // HTML ("raw") is shown as text there, a piece for each tag.
      if (node.type !== "element" && node.type !== "raw") return [];
      const tag = node.tagName ?? "";
      count(tag);
      return { tag, node };
    }),
  );
};

// For an app whose parser makes HTML, not elements (marked: Forge, Markdown, PR Summary).

export const HTML_MAX = 4 * 1024 * 1024;
const LISTS_MAX = 100;

/** How deep its quotes and lists are in each other. A browser stops at 512, and shows nothing of what is further in. */
function depthOf(html: string): number {
  let depth = 0;
  let most = 0;
  for (const [, end] of html.matchAll(/<(\/?)(?:blockquote|[uo]l)\b/g)) {
    depth = Math.max(0, depth + (end ? -1 : 1));
    most = Math.max(most, depth);
  }
  return most;
}
/** Whether `html`, made of a text that wasn't too much, is itself more than a page draws. */
export const htmlTooMuch = (html: string): boolean => html.length > HTML_MAX || depthOf(html) > LISTS_MAX;

/**
 * HTML somebody wrote, its tags that style words without their attributes: one never closed begins again in every block
 * after it, once for each of its kind with other attributes, and without them a browser keeps three of a kind. It cuts at
 * the first `>`, one inside a value too, so a value can become HTML here: a sanitizer has to come after it.
 */
export const plainTags = (html: string): string => html.replace(/<(b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u)\b[^>]*(?:>|$)/gi, "<$1>");
