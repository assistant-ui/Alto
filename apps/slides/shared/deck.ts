// A deck is Markdown: a line of `---` with a blank line before it starts the next slide, as in Marp and reveal.js. The
// blank line is what tells a slide break from a setext heading ("Title" over "---" is an h2, as in any Markdown), and a
// `---` inside a fenced code block is code. The LiveWorker and the page both read decks with these, whose lines
// end in \n: both make them so where a text comes in (lf).

import { markOf } from "alto-ui/as-seen";
import { isQuick, tooMuch } from "alto-ui/markdown-limits";
import { Lexer, type Token, type Tokens } from "marked";
import { cut } from "../../../packages/protocol/src/cut";
import { withoutBom } from "../../shared/bom";
import { cjkReading } from "../../shared/cjk-bold";
import { tabWidth } from "../../shared/columns";
import { headingWords } from "../../shared/heading-words";

interface Slide {
  /** The slide's Markdown, without the blank lines around it. */
  text: string;
  /** Offsets in the deck, excluding the separators and what comes before the first slide (startOf). */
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

const OPEN = /^ {0,3}(?:(?:[-*+]|\d{1,9}[.)]) {1,4})*(`{3,}|~{3,})/;
/** A list item's marker, up to where its text starts. */
const ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?: {1,4}(?=[^ ])| |$)/;
const RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
const CLOSE = /^( *)(`{3,}|~{3,})[ \t]*$/;
const BREAK = /^---[ \t]*$/;

/** `line` with its tabs as spaces: Markdown counts indentation in columns, including the space after a list marker. */
const expandTabs = (line: string) =>
  line.includes("\t")
    ? line.split("\t").reduce((left, right) => left + " ".repeat(tabWidth(left.length)) + right)
    : line;

/** The code fence open after `line`, given the one open before it (undefined: none). */
function fenceAfter(fence: Fence | undefined, line: string, item = 0): Fence | undefined {
  if (!line.includes("```") && !line.includes("~~~")) return fence;
  if (fence) {
    const close = CLOSE.exec(line);
    if (!close || !close[2].startsWith(fence.mark)) return fence;
    // A closing fence can be indented up to three spaces past the start of the list item's content. People also leave it at the margin.
    return close[1].length - fence.indent <= 3 ? undefined : fence;
  }
  // On a continuation line the fence can start up to three spaces past the item's text, just as it can end there.
  line = line.slice(item);
  const open = OPEN.exec(line);
  if (!open) return;
  const [start, mark] = open;
  // A backtick fence's info string has no backtick: ```sum``` on its own line is inline code, as Markdown renders it.
  if (mark[0] === "`" && line.includes("`", start.length)) return;
  return { mark, indent: item };
}

/**
 * Whether the fence open at a break closes in the same list item. A new item or fence to the left of the
 * outermost item's text ends the search. An indented fence with a language tag is still code.
 */
function closesIn(item: number, fence: Fence, lines: readonly string[], at: number): boolean {
  for (let i = at; i < lines.length; i++) {
    const text = expandTabs(lines[i]!);
    const start = text.search(/[^ ]/);
    if (start < item && (ITEM.test(text) || OPEN.test(text))) return false;
    if (!fenceAfter(fence, text)) return start >= item;
  }
  return false;
}

export const trimLeadingBlankLines = (text: string) => text.replace(/^(?:[ \t]*\n)+/, "");

/** Other whitespace, like a nonbreaking space, can keep a code fence open. */
export function trimTrailingBlanks(text: string): string {
  let end = text.length;
  while (end && /[ \t\n]/.test(text[end - 1]!)) end--;
  return text.slice(0, end);
}

/**
 * Settings at the top, as Marp and Slidev have them: `key: value` lines, and what is under a key, between two `---`. With a
 * blank line above the second it is a slide.
 */
const FRONT_MATTER = /^---[ \t]*\n(?=[\w-]+:)(?:(?:[\w-]+:(?!\S)|#|- |(?:[ \t]*\n)*[ \t]+\S).*\n)+---[ \t]*(?:\n|$)(?:[ \t]*\n)*/;

/** Where the deck's first slide starts: after a byte order mark, and settings for Marp or the like. */
export function startOf(deck: string): number {
  const markdown = withoutBom(deck);
  return deck.length - markdown.length + (FRONT_MATTER.exec(markdown)?.[0].length ?? 0);
}

const tidy = (text: string) => trimTrailingBlanks(trimLeadingBlankLines(text));

/** The deck's slides (split), and whether a code block is open at its end. */
function read(deck: string): { slides: Slide[]; open: boolean } {
  const slides: Slide[] = [];
  let from = startOf(deck);
  const slide = (to: number): Slide => ({ text: tidy(deck.slice(from, to)), from, to });
  let fence: Fence | undefined;
  /** The outermost item governs slide breaks. A fence's indentation goes by the innermost item's text. */
  const items: number[] = [];
  /** Whether the open fence is closed in its item, once a break asked. */
  let closes: boolean | undefined;
  let blank = true;
  let at = from;
  const all = deck.slice(from).split("\n");
  for (const [i, line] of all.entries()) {
    const next = Math.min(at + line.length + 1, deck.length);
    if (line.trim()) {
      const text = expandTabs(line);
      const start = text.search(/[^ ]/);
      // In an open fence, only one that can't close it tells that the item is over: people don't always indent the code in one.
      if (fence && start < (items[0] ?? 0) && OPEN.test(text) && fenceAfter(fence, text)) fence = undefined;
      if (!fence) {
        closes = undefined;
        while (start < (items.at(-1) ?? 0)) items.pop();
        let indent = items.at(-1) ?? 0;
        if (!RULE.test(text.slice(indent))) {
          for (let marker; (marker = ITEM.exec(text.slice(indent))); ) {
            // A marker alone on its line still counts one space before the item's text.
            indent += marker[0].length + (marker[0].endsWith(" ") ? 0 : 1);
            items.push(indent);
          }
        }
      }
      fence = fenceAfter(fence, text, items.at(-1));
    }
    // A break ends a list, and with it the code block somebody left open in its item.
    const item = items[0];
    if (blank && BREAK.test(line) && (!fence || (item && !(closes ??= closesIn(item, fence, all, i + 1))))) {
      fence = undefined;
      items.length = 0;
      slides.push(slide(at));
      from = next;
    }
    blank = !line.trim();
    at = next;
  }
  slides.push(slide(deck.length));
  return { slides, open: !!fence };
}

/**
 * The deck's slides, in order. A deck with no text has none; a separator with nothing after it makes an empty slide. Read
 * by the line, not by a Markdown parser: the page draws each slide on its own, and a parser given the whole deck takes
 * every slide after an unclosed `<!--`, or after a closing fence that isn't indented as its list is, into one.
 */
export const split = (deck: string): Slide[] => (deck.slice(startOf(deck)).trim() ? read(deck).slides : []);

/** A slide's blocks as Markdown has them, and the reader, which knows the addresses named under the text. None for more than the page draws. */
function blocksOf(source: string): { reader: Lexer; blocks: Token[] } {
  const slide = withoutBom(source);
  const reader = new Lexer(cjkReading);
  return { reader, blocks: tooMuch(slide) ? [] : reader.blockTokens(slide) };
}

/** Whether a code block that a fence starts has the fence that ends it. */
function closed({ raw }: Token): boolean {
  const mark = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
  // Without a fence it is code by its indentation.
  if (!mark) return true;
  const [, ...rest] = trimTrailingBlanks(raw).split("\n");
  // Marked has already removed the quote markers and the list item's indentation.
  return !fenceAfter({ mark, indent: 0 }, rest.at(-1) ?? "");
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

/** The slide's first heading, as plain text, or undefined. */
export function titleOf(slide: string): string | undefined {
  const { reader, blocks } = blocksOf(slide);
  const heading = blocks.find((block): block is Tokens.Heading => block.type === "heading" && !!block.text);
  if (!heading) return undefined;
  const title = headingWords(reader, heading.text);
  return cut(title, 500) || undefined;
}

/**
 * A title slide: an h1, then at most two more lines of plain text (a subtitle, a name, a date), and nothing else. The
 * page centers it; every other slide reads from the top left.
 */
export function isTitle(slide: string): boolean {
  if (/^ {0,3}\[\^[^\s[\]]+\]:/m.test(slide)) return false;
  const { reader, blocks } = blocksOf(slide);
  const [heading, ...body] = blocks.filter((block) => block.type !== "space" && block.type !== "def");
  if (heading?.type !== "heading" || heading.depth !== 1 || !heading.text) return false;
  const hasImage = (token: Token): boolean => token.type === "image" || ("tokens" in token && !!token.tokens?.some(hasImage));
  const hasInlineImage = (text: string) => text.includes("![") && (!isQuick(text) || reader.inlineTokens(text).some(hasImage));
  if (hasInlineImage(heading.text)) return false;
  let lines = 0;
  for (const block of body) {
    if (block.type !== "paragraph") return false;
    lines += block.raw.trimEnd().split("\n").length;
    if (lines > 2 || hasInlineImage(block.text)) return false;
  }
  return true;
}
