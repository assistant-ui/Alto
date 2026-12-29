// A deck is Markdown: a line of `---` with a blank line before it starts the next slide, as in Marp and reveal.js. The
// blank line is what tells a slide break from a setext heading ("Title" over "---" is an h2, as in any Markdown), and a
// `---` inside a fenced code block is code. The LiveWorker (host.ts) and the page both read decks with these, whose lines
// end in \n: both make them so where a text comes in (lf).

import { markOf } from "alto-ui/as-seen";
import { tooMuch } from "alto-ui/markdown-limits";
import { Lexer, Parser, TextRenderer, type Token, type Tokens } from "marked";

interface Slide {
  /** The slide's Markdown, without the blank lines around it. */
  text: string;
  /** Where the slide's part of the deck starts and ends (its separators not included), as offsets in the deck. */
  from: number;
  to: number;
}

/** What goes between two slides when a slide is added. */
export const SEPARATOR = "\n\n---\n\n";

/** `text` with each of its lines ended by \n, as a textarea has them. */
export const lf = (text: string) => text.replace(/\r\n?/g, "\n");

interface Fence {
  mark: string;
  indent: number;
}

const OPEN = /^( {0,3}(?:(?:[-*+]|\d{1,9}[.)]) {1,4})*)(`{3,}|~{3,})/;
/** A list item's marker, up to where its text starts. */
const ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?: {1,4}(?=[^ ])| |$)/;
const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const CLOSE = /^( *)(`{3,}|~{3,})\s*$/;
const BREAK = /^---[ \t]*$/;

/** `line` with its tabs as spaces: Markdown counts indentation in columns, including the space after a list marker. */
const columns = (line: string) => (line.includes("\t") ? line.split("\t").reduce((left, right) => left + " ".repeat(4 - (left.length % 4)) + right) : line);

/** The code fence open after `line`, given the one open before it (undefined: none). */
function fenceAfter(fence: Fence | undefined, line: string): Fence | undefined {
  if (!line.includes("```") && !line.includes("~~~")) return fence;
  line = columns(line);
  if (fence) {
    const close = CLOSE.exec(line);
    if (!close || !close[2].startsWith(fence.mark)) return fence;
    // A closing fence can be indented up to three spaces past the start of the list item's content. People also leave it at the margin.
    return close[1].length - fence.indent <= 3 ? undefined : fence;
  }
  const open = OPEN.exec(line);
  if (!open) return;
  const [start, prefix, mark] = open;
  // A backtick fence's info string has no backtick: ```sum``` on its own line is inline code, as Markdown renders it.
  if (mark[0] === "`" && line.includes("`", start.length)) return;
  return { mark, indent: prefix.trim() ? prefix.length : 0 };
}

/**
 * Whether `mark`'s code block, open at a break in a list item whose text starts at `item`, is closed after it (from line
 * `at`): its next fence is a bare one, indented as the item's text is. Another list's start left of that text says that
 * the item, and so the block, is over.
 */
function closesIn(item: number, mark: string, lines: readonly string[], at: number): boolean {
  for (let i = at; i < lines.length; i++) {
    const text = columns(lines[i]!);
    const start = text.search(/[^ ]/);
    if (start < item && ITEM.test(text)) return false;
    if (text.startsWith(mark, start)) return start >= item && CLOSE.test(text);
  }
  return false;
}

export const trimLeadingBlankLines = (text: string) => text.replace(/^(?:[ \t]*\n)+/, "");
const tidy = (text: string) => trimLeadingBlankLines(text).trimEnd();

/** The deck's slides (split), and whether a code block is open at its end. */
function read(deck: string): { slides: Slide[]; open: boolean } {
  const slides: Slide[] = [];
  let from = 0;
  let fence: Fence | undefined;
  /** Where the text of the list item we are in starts (the outermost), or 0. While a fence is open, the item it opened in. */
  let item = 0;
  /** Whether the open fence is closed in its item, once a break asked. */
  let closes: boolean | undefined;
  let blank = true;
  let at = 0;
  const all = deck.split("\n");
  for (const [i, line] of all.entries()) {
    const next = Math.min(at + line.length + 1, deck.length);
    if (line.trim()) {
      const text = columns(line);
      if (text.search(/[^ ]/) < item) {
        // In an open fence, only one that can't close it tells that the item is over: people don't always indent the code in one.
        const other = fence && OPEN.test(text) && fenceAfter(fence, line);
        if (other) fence = undefined;
        if (!fence) item = 0;
      }
      if (!fence) {
        closes = undefined;
        if (!item && !RULE.test(text)) item = ITEM.exec(text)?.[0].length ?? 0;
      }
    }
    fence = fenceAfter(fence, line);
    // A break ends a list, and with it the code block somebody left open in its item.
    if (blank && BREAK.test(line) && (!fence || (item && !(closes ??= closesIn(item, fence.mark, all, i + 1))))) {
      fence = undefined;
      item = 0;
      slides.push({ text: tidy(deck.slice(from, at)), from, to: at });
      from = next;
    }
    blank = !line.trim();
    at = next;
  }
  slides.push({ text: tidy(deck.slice(from)), from, to: deck.length });
  return { slides, open: !!fence };
}

/**
 * The deck's slides, in order. A deck with no text has none; a separator with nothing after it makes an empty slide. Read
 * by the line, not by a Markdown parser: the page draws each slide on its own, and a parser given the whole deck takes
 * every slide after an unclosed `<!--`, or after a closing fence that isn't indented as its list is, into one.
 */
export const split = (deck: string): Slide[] => (deck.trim() ? read(deck).slides : []);

/** A slide's blocks as Markdown has them, and the reader, which knows the addresses named under the text. None for more than the page draws. */
function blocksOf(slide: string): { reader: Lexer; blocks: Token[] } {
  const reader = new Lexer({ gfm: true });
  return { reader, blocks: tooMuch(slide) ? [] : reader.blockTokens(slide) };
}

/** Whether a code block that a fence starts has the fence that ends it. */
function closed({ raw }: Token): boolean {
  const mark = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
  // Without a fence it is code by its indentation.
  if (!mark) return true;
  const [, ...rest] = raw.trimEnd().split("\n");
  return CLOSE.exec(rest.at(-1) ?? "")?.[2]!.startsWith(mark) ?? false;
}

/**
 * Whether a code block in a slide isn't closed, as split reads it or as Markdown does. Split takes a closing fence that
 * isn't indented as its list is; in Markdown the block ends with the list's item, and that fence opens another.
 */
export function leftOpen(slide: string): boolean {
  const open = (block: Token): boolean =>
    block.type === "code" ? !closed(block) : block.type === "list" ? (block as Tokens.List).items.some(open) : block.type === "blockquote" || block.type === "list_item" ? !!block.tokens?.some(open) : false;
  return read(slide).open || blocksOf(slide).blocks.some(open);
}

/**
 * A `rev` for each slide, for an agent that changes or removes one by its number: the number alone may be another slide's
 * by then. It is its text's (all there is of a slide: its look and its pictures are in there), so it stays as others
 * change. Slides with the same text are told apart by nothing but where they are, so theirs goes with the deck's revision.
 */
export function slideRevs(slides: readonly Slide[], deck: number): string[] {
  const often = new Map<string, number>();
  for (const { text } of slides) often.set(text, (often.get(text) ?? 0) + 1);
  return slides.map(({ text }) => (often.get(text)! > 1 ? markOf([text, deck]) : markOf(text)));
}

/** The index of the slide that the deck's character at `offset` (a caret) is in. */
export function slideAt(slides: readonly Slide[], offset: number): number {
  let index = 0;
  slides.forEach((slide, i) => {
    if (slide.from <= offset) index = i;
  });
  return index;
}

const parser = new Parser();
/** The characters written by name that a heading is likely to have. marked leaves them as they are written. */
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®", trade: "™" };
const named = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (as, ten?: string, hex?: string, name?: string) => {
    if (name) return Object.hasOwn(NAMED, name) ? NAMED[name]! : as;
    const code = ten ? Number(ten) : parseInt(hex!, 16);
    return code && code <= 0x10ffff ? String.fromCodePoint(code) : as;
  });
/** A heading's words, without its marks. In code a character's name stays as it is written. */
class Words extends TextRenderer {
  text({ text }: { text: string }) {
    return named(text);
  }
  br() {
    return " ";
  }
}
const words = new Words();

/** The slide's first heading, as plain text, or undefined. */
export function titleOf(slide: string): string | undefined {
  const { reader, blocks } = blocksOf(slide);
  const heading = blocks.find((block): block is Tokens.Heading => block.type === "heading" && !!block.text);
  if (!heading) return undefined;
  return parser.parseInline(reader.inlineTokens(heading.text.slice(0, 500)), words).replace(/\s+/g, " ").trim() || undefined;
}

/**
 * A title slide: an h1, then at most two more lines of plain text (a subtitle, a name, a date), and nothing else. The
 * page centers it; every other slide reads from the top left.
 */
export function isTitle(slide: string): boolean {
  const [heading, ...body] = blocksOf(slide).blocks.filter((block) => block.type !== "space");
  if (heading?.type !== "heading" || heading.depth !== 1 || !heading.text) return false;
  if (body.some((block) => block.type !== "paragraph")) return false;
  const lines = body.flatMap((block) => block.raw.trimEnd().split("\n"));
  return lines.length <= 2 && lines.every((line) => !/^ {0,3}(?:\||!\[)/.test(line));
}
