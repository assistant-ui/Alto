// A deck is Markdown: a line of `---` with a blank line before it starts the next slide, as in Marp and reveal.js. The
// blank line is what tells a slide break from a setext heading ("Title" over "---" is an h2, as in any Markdown), and a
// `---` inside a fenced code block is code. The LiveWorker (host.ts) and the page both read decks with these.

interface Slide {
  /** The slide's Markdown, without the blank lines around it. */
  text: string;
  /** Where the slide's part of the deck starts and ends (its separators not included), as offsets in the deck. */
  from: number;
  to: number;
}

/** What goes between two slides when a deck is written back. */
export const SEPARATOR = "\n\n---\n\n";

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const BREAK = /^---[ \t]*$/;

const tidy = (text: string) => text.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();

/** The deck's slides, in order. A deck with no text has none; a separator with nothing after it makes an empty slide. */
export function split(deck: string): Slide[] {
  if (!deck.trim()) return [];
  const slides: Slide[] = [];
  let from = 0;
  let fence: string | undefined;
  let blank = true;
  let at = 0;
  for (const line of deck.split("\n")) {
    const end = at + line.length;
    const bare = line.replace(/\r$/, "");
    const opened = FENCE.exec(bare)?.[1];
    if (fence) {
      if (opened && opened[0] === fence[0] && opened.length >= fence.length && !bare.trim().slice(opened.length).trim()) fence = undefined;
    } else if (opened) {
      fence = opened;
    } else if (blank && BREAK.test(bare)) {
      slides.push({ text: tidy(deck.slice(from, at)), from, to: at });
      from = Math.min(end + 1, deck.length);
    }
    blank = !bare.trim();
    at = end + 1;
  }
  slides.push({ text: tidy(deck.slice(from)), from, to: deck.length });
  return slides;
}

/** The deck the slides make, with one separator between each two. */
export const join = (slides: readonly string[]) => (slides.length ? `${slides.map(tidy).join(SEPARATOR)}\n` : "");

/** The index of the slide that the deck's character at `offset` (a caret) is in. */
export function slideAt(slides: readonly Slide[], offset: number): number {
  let index = 0;
  slides.forEach((slide, i) => {
    if (slide.from <= offset) index = i;
  });
  return index;
}

const ATX = /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
/** A line that starts a block other than a paragraph, so an underline under it isn't a heading's. */
const NOT_PARAGRAPH = /^ {0,3}(?:[-*+][ \t]|\d+[.)][ \t]|[>|#])/;

/** The slide's first heading (`# Title`, or `Title` over `===` or `---`), as plain text, or undefined. */
export function titleOf(slide: string): string | undefined {
  let fence = false;
  let paragraph: string[] = [];
  for (const raw of slide.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (FENCE.test(line)) {
      fence = !fence;
      paragraph = [];
      continue;
    }
    if (fence) continue;
    const heading = ATX.exec(line)?.[1] ?? (paragraph.length && UNDERLINE.test(line) ? paragraph.join(" ") : undefined);
    if (heading) return heading.replace(/[*_`~]|\[([^\]]*)\]\([^)]*\)/g, "$1").trim() || undefined;
    paragraph = line.trim() && !NOT_PARAGRAPH.test(line) ? [...paragraph, line.trim()] : [];
  }
  return undefined;
}

/**
 * A title slide: an h1, then at most two more lines of plain text (a subtitle, a name, a date), and nothing else. The
 * page centers it; every other slide reads from the top left.
 */
export function isTitle(slide: string): boolean {
  const lines = slide.split("\n").filter((l) => l.trim());
  if (!lines.length || !/^ {0,3}#[ \t]/.test(lines[0]!)) return false;
  return lines.length <= 3 && lines.slice(1).every((l) => !/^ {0,3}([-*+>|]|\d+[.)]|```|~~~|!\[)/.test(l));
}
