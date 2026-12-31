// Pasted words longer than one item holds: in pieces, each for a text of its own, or refused whole.
import { MAX_CHARS } from "../shared/board";

/** The most characters one paste puts on a board: 25 full texts side by side, which still go to the file in one command. */
const MAX_PASTE = 100_000;

export const count = (n: number) => n.toLocaleString("en-US");

/** Why `text` isn't pasted at all, in words for its person; undefined when it is. */
export const tooLong = (text: string): string | undefined => (text.length > MAX_PASTE ? `That's ${count(text.length)} characters, and a board takes ${count(MAX_PASTE)} at a time, so nothing was pasted. Paste it in parts.` : undefined);

/** `text` in pieces that each fit one item, in order: cut at line ends, and a line longer than that after a word. Only the line break at a cut is left out, and pieces with no words. */
export function pieces(text: string): string[] {
  const all: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHARS) {
    const line = rest.lastIndexOf("\n", MAX_CHARS);
    const end = line > 0 ? line : wordEnd(rest);
    all.push(rest.slice(0, end));
    rest = rest.slice(line > 0 ? end + 1 : end);
  }
  return [...all, rest].filter((piece) => piece.trim());
}

let graphemes: Intl.Segmenter | undefined;

/** Where a line that fills an item is cut: after its last space in the second half, else (a long address, or a script without spaces) between two characters. */
function wordEnd(line: string): number {
  for (let at = MAX_CHARS; at > MAX_CHARS / 2; at--) if (/\s/.test(line[at - 1]!)) return at;
  const from = MAX_CHARS - 50;
  graphemes ??= new Intl.Segmenter();
  return from + (graphemes.segment(line.slice(from, from + 100)).containing(50)!.index || 50);
}
