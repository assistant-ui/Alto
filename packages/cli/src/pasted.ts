// assistant-ui/inbox packages/inbox-engine/src/nomos/packages/domain/src/pasted.ts at af5119734f728801c18cbb6025bdb669cc60c380: change it there, then pnpm -C packages/cli sync:pasted.
/**
 * The pasted parts of a person's message as an agent reads them: each between PASTED_OPEN and PASTED_CLOSE, what they
 * typed outside. The page keeps the parts as runs of the text (`pasted`, as it keeps dictated ones: inbox-ui's
 * shared/transcribed.ts); this is their one written form, in the protocol's `text` and in what the person's device signs
 * (signing.ts), so the marks are signed with the words and an agent on any CLI, or over MCP, reads them. That marked
 * text is the one a person's words are passed on as, everywhere: only where people read them do the page
 * (apps/inbox/src/ui/adapter/words.ts) and a notice (engine.ts) take the marks out, so a place that forgets shows a tag, and never
 * hands an agent pasted words as the person's own. Text is cut with clipPasted (or clip, clipLine: they use it).
 *
 * In a marked text every other `<pasted>` or `</pasted>` has its `<` written `&lt;`, so what was pasted can neither end
 * its mark nor open another: in any case, with spaces in it, or with characters nobody sees (a zero-width space). A text
 * with nothing pasted is left exactly as it is.
 *
 * Pure, with no imports: the page, the board and the CLI all use it, and must write the same bytes. The one file is
 * packages/inbox-engine/src/nomos/packages/domain/src/pasted.ts; packages/cli/src/pasted.ts is it again, for
 * the CLI, which stands alone: inbox-engine's build writes that one (scripts/build.mjs). Change the engine's.
 */
export const PASTED_OPEN = "<pasted>";
export const PASTED_CLOSE = "</pasted>";

type Run = { start: number; end: number };

/** The rest of either tag after its `<`, whatever spaces or invisible characters stand between its letters. */
const GAP = "[\\s\\p{Cf}\\p{Default_Ignorable_Code_Point}]*";
const REST = `(?=${GAP}(?:/${GAP})?${[..."pasted"].join(GAP)}\\b)`;
const TAG = new RegExp(`<${REST}`, "giu");
const ESCAPED = new RegExp(`&lt;${REST}`, "giu");
const escaped = (text: string) => text.replace(TAG, "&lt;");
const unescaped = (text: string) => text.replace(ESCAPED, "<");

/** The runs as they are marked: whitespace at their edges left outside, and runs only whitespace apart as one. */
function readable(text: string, runs: readonly Run[]): Run[] {
  const out: Run[] = [];
  for (const r of [...runs].sort((a, b) => a.start - b.start)) {
    let start = Math.max(0, r.start);
    let end = Math.min(text.length, r.end);
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    if (end <= start) continue;
    const last = out.at(-1);
    if (last && (start <= last.end || !text.slice(last.end, start).trim())) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

/** The text with each pasted run marked; with none, the text as it is. */
export function markPasted(text: string, pasted: readonly Run[] | undefined): string {
  const runs = pasted?.length ? readable(text, pasted) : [];
  if (!runs.length) return text;
  let out = "";
  let at = 0;
  for (const r of runs) {
    out += escaped(text.slice(at, r.start)) + PASTED_OPEN + escaped(text.slice(r.start, r.end)) + PASTED_CLOSE;
    at = r.end;
  }
  return out + escaped(text.slice(at));
}

/** A marked text read back: the words and their pasted runs. Anything markPasted wouldn't have written is only words. */
export function readPasted(marked: string): { text: string; pasted?: Run[] } {
  if (!marked.includes(PASTED_OPEN)) return { text: marked };
  let text = "";
  const pasted: Run[] = [];
  marked.split(PASTED_OPEN).forEach((part, i) => {
    const close = i ? part.indexOf(PASTED_CLOSE) : -1;
    if (close >= 0) {
      const start = text.length;
      text += unescaped(part.slice(0, close));
      pasted.push({ start, end: text.length });
      part = part.slice(close + PASTED_CLOSE.length);
    }
    text += unescaped(part);
  });
  return markPasted(text, pasted) === marked ? { text, pasted } : { text: marked };
}

/**
 * The words of a marked text, without the marks: for people, and to compare what was said. Also of one with a marked text
 * in it (an outcome's note, "Rejected: …"; two answers, a line each).
 */
export const plainPasted = (marked: string): string => {
  const words = marked.includes(PASTED_OPEN) ? marked.replace(/<pasted>([\s\S]*?)<\/pasted>/g, "$1") : marked;
  return words === marked ? marked : unescaped(words);
};

/**
 * A marked text cut to at most `max` characters, "…" at its end: never inside a tag, and a mark the cut leaves open is
 * closed after it (within `max` too: what checks a length counts the marks).
 */
export function clipPasted(marked: string, max: number): string {
  if (marked.length <= max) return marked;
  const at = (n: number) => {
    const cut = marked.slice(0, Math.max(0, n));
    return marked.includes(PASTED_OPEN) ? cut.replace(/<\/?[a-z]{0,6}$/, "").trimEnd() : cut.trimEnd();
  };
  const whole = closed(at(max - 1));
  return whole.length <= max ? whole : closed(at(max - 1 - PASTED_CLOSE.length));
}
/** A cut text with its "…", its last mark closed when the cut left it open. */
export const closed = (cut: string): string => `${cut}…${cut.lastIndexOf(PASTED_OPEN) > cut.lastIndexOf(PASTED_CLOSE) ? PASTED_CLOSE : ""}`;

/**
 * A text cut at 4,000 characters with no care for its marks, its last one left open: closed. So the board cuts the note
 * of an answer (task-ops.ts decided: installed CLIs check it word for word; a message of it loses the spaces at its
 * end), and a description in a list, with "…" after it. Any other text is as it stands: a person may have typed such a tag.
 */
export const mended = (text: string): string =>
  ((text.length >= 3990 && text.length <= 4000) || (text.length > 4000 && text.endsWith("…"))) && text.lastIndexOf(PASTED_OPEN) > text.lastIndexOf(PASTED_CLOSE) ? closed(text.replace(/(?:<\/?[a-z]{0,6}|…)$/, "").trimEnd()) : text;
