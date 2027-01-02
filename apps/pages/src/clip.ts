// Blocks in and out as text: lines of Markdown pasted alone read as blocks, and blocks written as Markdown and as HTML,
// for a copy of whole blocks and for Copy as Markdown. What is pasted with its HTML is Lexical's to read (editor.ts).
import { TABLE } from "alto-ui/file-rules";
import { isOneLine } from "alto-ui/one-line";
import { withoutBom } from "../../shared/bom";
import { columns } from "../../shared/columns";
import { formatRows } from "../../shared/format-rows";
import { BREAK_TAG, CELL_BREAK, cellsOf, nextBar, toCell } from "../../shared/markdown-table";
import {
  pathProblem,
  SANDBOX as SANDBOX_LIMITS,
  type SandboxFile,
} from "../../shared/sandbox/files";
import { appPage, block, CODES, GRID, gridRows, gridText, inlineText, lineBreaks, linkEnd, LISTS, MAX, mediaOf, mediaText, numbered, sandboxFiles, sandboxText, SOLIDS, startOf, tableRows, tableText, type Block, type Cell, type Kind, type Media } from "../shared/doc";
import { BIT, definitionIn, ESCAPED_NUMBER, fromMarkdown, hasHtml, isTag, linkOf, OPENING_NUMBER, plain, slice, toMarkdown, toOutside, type Color, type Outside, type Run } from "../shared/inline";

/** A block with no id yet. */
export type Loose = Omit<Block, "id">;

const loose = (kind: Kind, runs: Run[], more: { checked?: boolean; indent?: number; start?: number } = {}): Loose => ({
  kind,
  text: kind === "divider" ? "" : CODES.includes(kind) || SOLIDS.includes(kind) ? plain(runs) : toMarkdown(runs),
  ...(kind === "todo" && more.checked && { checked: true as const }),
  ...(LISTS.includes(kind) && more.indent && { indent: Math.min(more.indent, MAX.indent) }),
  ...(kind === "number" && startOf(more.start) !== undefined && { start: more.start }),
});

/** Blocks that came in, with a number (`start`) on the first row of a list alone. */
export function firstNumbers(blocks: Loose[]): Loose[] {
  const rows = numbered(blocks);
  return blocks.map(({ start, ...b }, i) => (start === undefined || rows[i]?.n !== rows[i]?.from ? b : { ...b, start }));
}

/** The line that opens code, of "`" or of "~". Four or more "~" alone are a line somebody drew, as under a heading in plain text. */
const FENCE = /^(\s*)(`{3,}(?=[^`]*$)|(?!~{4,}\s*$)~{3,}(?=[^~]*$))([\s\S]*)/;
/** A sandbox fence can name a language, one word, before the word sandbox and a file path after it. Any other title is plain code's. */
const SANDBOX = /^(?:[\w+#.-]+\s+)?sandbox(?:\s+(\S+))?$/;
/** Whether a fence is a sandbox's, another app's page, an example or plain code. */
const fenceKind = (title: string): Kind => (SANDBOX.test(title) ? "sandbox" : title === "app" ? "app" : /^[jt]sx\s+example$/.test(title) ? "example" : "code");
/** The language a fence says for a sandbox's file, by how its path ends. */
const fenceWord = (path: string) => ({ html: "html", css: "css", js: "js", mjs: "js", jsx: "jsx", ts: "ts", tsx: "tsx", json: "json", svg: "svg", md: "md" })[path.split(".").pop()!.toLowerCase()] ?? "";

/** The title of a fence that is one of a grid's boxes: "html grid", and its name. */
const CELL = /^html\s+grid(?:\s+(.*))?$/;
/** A grid's rows of boxes, or none where its text can't be read. */
export function gridIn(text: string): Cell[][] {
  try {
    return gridRows(text);
  } catch {
    return [];
  }
}

/** A sandbox's files, or one empty page where its text can't be read. */
export function filesOf(text: string): SandboxFile[] {
  try {
    return sandboxFiles(text);
  } catch {
    return [{ path: "index.html", text: "" }];
  }
}

/**
 * The fence that starts at line `i` as a block, and the line it closes on: plain code, or a sandbox. A sandbox of
 * several files is a fence a file, one right after another, each naming its file's path after the word sandbox; one
 * with no path is a page. Undefined where the fence never closes. Throws if a grid box's name is too
 * long or the named files can't all be kept in one sandbox.
 */
function fenceAt(lines: string[], i: number): { block: Loose; end: number } | undefined {
  const shut = (from: number) => {
    const open = FENCE.exec(lines[from]!);
    if (!open) return -1;
    const indent = columns(open[1]!);
    for (let j = from + 1; j < lines.length; j++) {
      const close = /^(\s*)(`+|~+)[ \t]*$/.exec(lines[j]!);
      if (!close || !close[2]!.startsWith(open[2]!)) continue;
      if (columns(close[1]!) < indent + 4) return j;
    }
    return -1;
  };
  let close = shut(i);
  if (close < 0) return undefined;
  /** Its lines, each without as much of its indentation as the opening line has: in a list's item, that is the list's. */
  const held = (from: number, to: number) => {
    const most = columns(FENCE.exec(lines[from]!)![1]!);
    const words = (line: string) => {
      let at = 0;
      while (/[ \t]/.test(line.charAt(at)) && columns(line.slice(0, at + 1)) <= most) at++;
      return line.slice(at);
    };
    return lines.slice(from + 1, to).map(words).join("\n");
  };
  const titleAt = (at: number) => FENCE.exec(lines[at] ?? "")?.[3]?.trim() ?? "";
  const title = titleAt(i);
  const path = SANDBOX.exec(title)?.[1];
  // Adjacent fences share a row. One blank line starts a new row and two start a new grid.
  if (CELL.test(title)) {
    const rows: Cell[][] = [[]];
    let end = close;
    for (let at = i; at < lines.length && rows.flat().length < GRID.cells; ) {
      const match = CELL.exec(titleAt(at));
      if (!match) break;
      const shuts = shut(at);
      if (shuts < 0) break;
      const name = match[1] ?? "";
      if (name.length > GRID.name) {
        throw new Error(
          `Shorten the grid box name on line ${at + 1} to ${GRID.name} characters or fewer. An emoji can count as more than one.`,
        );
      }
      if (rows.at(-1)!.length === GRID.across) rows.push([]);
      rows.at(-1)!.push({ name, html: held(at, shuts) });
      end = shuts;
      at = end + 1;
      if (at < lines.length && !lines[at]!.trim()) {
        at++;
        rows.push([]);
      }
    }
    return { block: { kind: "grid", text: gridText(rows) }, end };
  }
  if (!path) {
    const kind = fenceKind(title);
    const text = held(i, close);
    if (kind === "app" && !appPage(text)) return { block: { kind: "code", text }, end: close };
    return { block: { kind, text: kind === "sandbox" ? sandboxText([{ path: "index.html", text }]) : text }, end: close };
  }
  const files: SandboxFile[] = [];
  for (let at = i, next: string | undefined = path; next; ) {
    if (files.length === SANDBOX_LIMITS.files) {
      throw new Error(
        `Split the sandbox starting on line ${i + 1}. Each sandbox can have up to ${SANDBOX_LIMITS.files} files.`,
      );
    }
    const problem = pathProblem(next);
    if (problem) throw new Error(`Rename the sandbox file on line ${at + 1}. ${problem}`);
    if (files.some((f) => f.path === next)) {
      const name = next.length > 20 ? `…${next.slice(-20)}` : next;
      throw new Error(
        `Rename ${name} on line ${at + 1}. This sandbox already has a file at that path.`,
      );
    }
    files.push({ path: next, text: held(at, close) });
    at = close + 1;
    next = SANDBOX.exec(titleAt(at))?.[1];
    const then = next ? shut(at) : -1;
    if (then < 0) break;
    close = then;
  }
  return { block: { kind: "sandbox", text: sandboxText(files) }, end: close };
}

/** A fence longer than any run of backticks in the text, so the text can't close it. */
function fenced(text: string, info = ""): string {
  let width = 3;
  for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  const ticks = "`".repeat(width);
  return `${ticks}${info}\n${text}\n${ticks}`;
}

const sandboxFences = (files: SandboxFile[]) =>
  files
    .map(({ path, text }) => {
      const name = files.length === 1 && path === "index.html" ? "" : path;
      return fenced(text, [fenceWord(path), "sandbox", name].filter(Boolean).join(" "));
    })
    .join("\n");

/** GitHub's kinds of note that are a callout of a color: a callout of another color, or of none, is a plain NOTE there. */
const NOTES: [string, Color][] = [["TIP", "green"], ["IMPORTANT", "purple"], ["WARNING", "yellow"], ["CAUTION", "red"]];

/** A label followed immediately by "(" belongs to an inline link, even at the start of a quote. */
function noteAt(text: string) {
  const mark = /^\[!(\w+)\]/.exec(text);
  if (!mark) return;
  const label = mark[1]!.toUpperCase();
  const color = NOTES.find(([kind]) => kind === label)?.[1];
  if (label !== "NOTE" && !color) return;
  const rest = text.slice(mark[0].length);
  if (rest.startsWith("(")) return { kind: "link" as const };
  return { kind: "callout" as const, color, body: rest.trimStart() };
}

const QUOTE = /^ {0,3}>(\s?)/;

/** A single line can be a comparison like ">50%" even when copied with its final newline. */
export function isMarkdownPaste(text: string) {
  const newline = text.indexOf("\n");
  const quote = QUOTE.exec(text);
  if (quote && (newline === -1 || newline === text.length - 1)) return quote[1] === " " || quote[1] === "\t";
  return newline !== -1;
}

/** A table's rows, or one empty cell where its text can't be read. */
export function rowsOf(text: string): string[][] {
  try {
    return tableRows(text);
  } catch {
    return [[""]];
  }
}
/** What its text says a media block's file is; undefined where it can't be read. */
export function mediaIn(text: string): Media | undefined {
  try {
    return mediaOf(text);
  } catch {
    return undefined;
  }
}
/** Whether a line is the one under a Markdown table's headings: |---|:--:|. */
const ruled = (line: string) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(line) && line.includes("-") && line.includes("|");

// A Unicode line or paragraph separator belongs to the words, even just after the space following a marker.
const ROW = /^([^\S\u2028\u2029]*)(?:([-*+])|(\d{1,9})[.)])[^\S\u2028\u2029]+(?:\[([\p{Zs}\txX])\](?:[^\S\u2028\u2029]+|$))?([^\r\n]*)$/u;
/** Older exports escaped longer numbers too, after the digits in a paragraph and before them inside a list item. */
const LONG_NUMBER = /^[^\S\u2028\u2029]*\d{10,}[.)][^\S\u2028\u2029]/;
const FULL_DATE = /^(?:\d{4}\.\s+\d+\.\s+\d+|\d{1,2}\.\s+\d{1,2}\.\s+\d{4})\b/;
/**
 * A dotted date would lose its first number as a list item, also with words or a time after it ("2026. 12. 29. 14:00").
 * A whole date after the marker belongs to the item ("1. 2026. 12. 29.", "1. 29. 12. 2026"): it has its year in full,
 * and the marker isn't one.
 */
const dated = (row: RegExpExecArray) =>
  /^\s*\d+\.\s+\d+\.(\s|$)/.test(row[0]) && (row[3]!.length === 4 || !FULL_DATE.test(row[5]!));
const DIVIDER = /^\s*([-*_])(?:[ \t]*\1){2,}\s*$/;
const HEAD = /^ {0,3}(#{1,6})[^\S\u2028\u2029]+/;
/** One equation, whole on its line: "$$a$$ | $$b$$" is two, in words or in a table's row. An escaped dollar belongs to its math. */
const EQUATION = /^\s*\$\$((?:\\.|\\(?=\$\$\s*$)|(?!\$\$)[^\\\r\n\u2028\u2029])+)\$\$\s*$/;
/** What an export from before Dec 30, 2026 put a backslash before, taking it for one equation. */
const EQUATIONS = /^\s*\$\$.+\$\$\s*$/;
const MATH_FENCE = /^\s*\$\$\s*$/;

/** Headings and ordinary paragraphs each take one Markdown line. A break tag in code or a link's address is already literal. */
function headingText(text: string, direction: "read" | "write"): string {
  if (!text.includes("\\#") && (direction === "read" || (!BREAK_TAG.test(text) && !text.includes("\n")))) return text;
  const marks = new RegExp(/\\[\\`<\]#]|`(?:[^`\\]|\\[\s\S])*`|\]\(|\\?\n/.source + "|" + BREAK_TAG.source, "gi");
  let out = "";
  let start = 0;
  for (let match; (match = marks.exec(text)); ) {
    const part = match[0];
    if (part === "](") {
      const end = linkEnd(text, marks.lastIndex);
      if (end >= 0 && linkOf(text.slice(marks.lastIndex, end))) marks.lastIndex = end + 1;
      continue;
    }
    out += text.slice(start, match.index);
    if (part.startsWith("<") && direction === "write") out += "\\" + part;
    else if (part === "\\#") out += direction === "write" ? "\\\\#" : "#";
    else if (part.startsWith("`") && part.includes("\n")) {
      // Keep the breaks outside the code spans so the tags don't become code.
      out += part.slice(1, -1).split("\n").map((line) => line && "`" + line + "`").join("<br>");
    } else if (part.endsWith("\n")) out += part === "\n" ? "<br>" : "\\\\<br>";
    else out += part;
    start = marks.lastIndex;
  }
  return out + text.slice(start);
}

/** Escape a closing $$ inside math, including a literal backslash already before it. */
function mathText(text: string, direction: "read" | "write"): string {
  return text.replace(/[^\r\n]+/g, (line) => {
    if (!/^\\*\$\$$/.test(line.trim())) return line;
    return direction === "read" ? line.replace("\\", "") : line.replace(/^\s*/, "$&\\");
  });
}
const spaces = (indent: string) => indent.replace(/\t/g, "  ");
/** The bullet's own dash can turn the first line of its text into a divider. */
function bulletText(text: string, direction: "read" | "write"): string {
  const words = text.replace(/^([ \t]*)\\(?=-)/, "$1");
  if (direction === "read" && words === text) return text;
  if (!DIVIDER.test(PREFIX.bullet + words.split("\n", 1)[0])) return text;
  return direction === "read" ? words : text.replace(/^[ \t]*/, "$&\\");
}
/** Lines inside a list's item that get a backslash, so that a blank line or a nested list can still end it. */
const endsItem = (line: string, escaped = false) =>
  !line.trim() ||
  ROW.test(line) ||
  (escaped && LONG_NUMBER.test(line)) ||
  DIVIDER.test(line) ||
  FENCE.test(line) ||
  /^\s*\$\$/.test(line) ||
  (line.includes("|") && ruled(line));
/** A backslash before a star, a backtick or a "~" already belongs to inline Markdown. */
function escapeItemLine(line: string) {
  const marker = line.replace(/^\\(?![*`~])/, "");
  return endsItem(marker, marker !== line) ? "\\" + line : line;
}

/** Lines as one block, or as several where one can't hold them all: `rest` is what the others are. */
function held(kind: Kind, lines: string[], rest: Kind, links: Outside["links"], more?: { checked?: boolean; indent?: number; start?: number }): Loose[] {
  const numbers = kind === "quote" ? "each" : LISTS.includes(kind) ? "first" : undefined;
  const whole = loose(kind, fromMarkdown(lines.join("\n"), { numbers, links }), more);
  if (whole.text.length <= MAX.text || lines.length === 1) return [whole];
  const half = lines.length >> 1;
  return [...held(kind, lines.slice(0, half), rest, links, more), ...held(rest, lines.slice(half), rest, links)];
}

/** A picture, or another file on the page, as a line of Markdown: an image whose address is the page's own, with what a media block says of it. */
export const MEDIA_LINE = /(?:^|[\r\n])!\[((?:[^\]\\\r\n]|\\[^\r\n])*)\]\(media:([A-Za-z0-9-]+)\?([^)\s]*)\)[^\S\r\n]*(?=$|[\r\n])/;
function mediaMarkdown(text: string): string {
  const m = mediaIn(text);
  if (!m) return "";
  const { id, name, ...rest } = m;
  return `![${name.replace(/[\\\]]/g, "\\$&")}](media:${id}?${new URLSearchParams(Object.entries(rest).map(([k, v]) => [k, String(v)]))})`;
}
function mediaLine(line: string): string | undefined {
  const [, name, id, rest] = MEDIA_LINE.exec(line) ?? [];
  if (!id) return undefined;
  const q = new URLSearchParams(rest);
  const side = (k: string) => (q.has(k) ? Number(q.get(k)) : undefined);
  const text = mediaText({ id, name: name!.replace(/\\(.)/g, "$1"), type: q.get("type") ?? "", size: Number(q.get("size")), w: side("w"), h: side("h") });
  return mediaIn(text) && text;
}

/** Whether a line looks like the start of a block, so a paragraph that begins with it needs a backslash. A date is none. */
function startsBlock(line: string): boolean {
  const row = ROW.exec(line);
  if (row) return !dated(row);
  return [HEAD, QUOTE, DIVIDER, FENCE, MATH_FENCE, EQUATION, MEDIA_LINE].some((start) => start.test(line)) || !!definitionIn(line);
}

/** Pages reads a dotted date as words, other Markdown readers as a list item in a list item: they get "2027\. 1. 2.". */
function keptDate(line: string): string {
  const row = ROW.exec(line);
  return row && dated(row) ? line.replace(OPENING_NUMBER, "$1\\.") : line;
}

/** Escape the marker in "1. FC Köln", or a literal backslash already before it. Inline Markdown handles stars and backticks. */
function paragraph(line: string, direction: "read" | "write"): string {
  const words = line.replace(/^(\s*\d*)\\(?=[.)#>+_!$|:-])/, "$1");
  if (direction === "read" && words === line) return line;
  const marker = startsBlock(words) || ruled(words) || (words !== line && (ROW.test(words) || LONG_NUMBER.test(words) || EQUATIONS.test(words)));
  if (!marker) return line;
  return direction === "read" ? words : line.replace(/^(\s*\d*)/, "$1\\");
}

/** After the document's leading mark is gone, any remaining U+FEFF belongs to the words. */
function trimParagraph(text: string) {
  if (!text.includes("\uFEFF")) return text.trim();
  let start = 0;
  let end = text.length;
  while (start < end && /[^\S\uFEFF]/.test(text[start]!)) start++;
  while (start < end && /[^\S\uFEFF]/.test(text[end - 1]!)) end--;
  return text.slice(start, end);
}

/** A SKILL.md, as a skill's page downloads: its name, what it is for, and the Markdown under them. Undefined where its top says more, so it stays as words. */
export function skillIn(text: string): { name: string; skill: string; under: string } | undefined {
  const all = lineBreaks(text);
  const [top, name, said] = /^---\nname: (.+)\ndescription: ("(?:[^"\\\x00-\x1f]|\\["\\t])*"|[\p{L}\p{N}].*)\n---\n\s*(?=\S)/u.exec(all) ?? [];
  if (!top) return undefined;
  const skill: string = said!.startsWith('"') ? JSON.parse(said!) : said!.trim();
  return skill.length > MAX.skill || !isOneLine(skill) ? undefined : { name: name!.trim(), skill, under: all.slice(top.length) };
}

/** Read pasted, imported or template Markdown as blocks. Report the source line if a block cannot be saved; with `inLines`, a table too big for a page is put in as its lines. */
export function fromText(text: string, inLines = false): Loose[] {
  const sources = new Map<string, string>();
  const blocks = read(text, inLines, sources);
  // Where "[Reuters][1]" leads is often said at the end: where it is, all is read again.
  return sources.size ? read(text, inLines, sources) : blocks;
}

/** Reads for fromText. Puts where reference links lead into `sources`, by label. A line that says so is left out once a link has its address. */
function read(text: string, inLines: boolean, sources: Map<string, string>): Loose[] {
  const out: Loose[] = [];
  const definitions = new Map<Loose, string>();
  const linked = new Set<string>();
  const inCells = new Set<string>();
  const links = (label: string) => {
    const href = sources.get(label);
    if (href) linked.add(label);
    return href;
  };
  const add = (made: Loose, line: number) => {
    try {
      block({ id: "new", ...made });
    } catch (e) {
      throw new Error(`Pages can't keep the block starting on line ${line + 1}. ${(e as Error).message}`);
    }
    out.push(made);
  };
  const lines = lineBreaks(withoutBom(text)).split("\n");
  const startsTable = (i: number) => nextBar(lines[i]!) !== -1 && ruled(lines[i + 1] ?? "");
  /** The line that closes the math opened at line `i`; -1 where none does. */
  const mathEnd = (i: number) => lines.findIndex((l, j) => j > i && MATH_FENCE.test(l));
  /** Whether a block starts at line `i`: a fence or math that never closes, or a picture that can't be read, is only words. */
  const opens = (i: number) => {
    const line = lines[i]!;
    if (FENCE.test(line)) return !!fenceAt(lines, i);
    if (MATH_FENCE.test(line)) return mathEnd(i) > 0;
    return MEDIA_LINE.test(line) ? !!mediaLine(line) : startsBlock(line);
  };
  /** Whether line `i`, set in as `line`, ends the list item above it. A heading, quote or picture there is the item's words. */
  const leavesItem = (i: number, line: string) =>
    startsTable(i) || (/^\s*(?:```|~~~|\$\$)/.test(line) ? opens(i) : endsItem(line) && !FULL_DATE.test(line.trimStart()));
  /** The rows that are open since one with a long marker (WIDE), each with the column its text is in. toText sets those under them in with a tab and spaces. */
  const wide: { depth: number; text: number }[] = [];
  /** A block can end a list, but only another list row changes how we measure its indentation. */
  const above: { depth: number; from: number; marker: number }[] = [];
  let previous: { row: RegExpExecArray; end: number } | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = trimParagraph(line);
    if (!trimmed) continue;
    const row = ROW.exec(line);
    const leading = row?.[1] ?? /^\s*/.exec(line)![0];
    const at = columns(leading);
    while (wide.length && at < wide.at(-1)!.text) wide.pop();
    const file = mediaLine(line);
    if (file) {
      add({ kind: "media", text: file }, i);
      continue;
    }
    const inItem = !!row && !row[4] && FENCE.test(row[5]!);
    if (inItem || FENCE.test(line)) {
      // On a list item's own line ("1. ```bash") it is read as one of its own, set in as far as the item's text, or its first line of code where that is less.
      const far = (l: string) => columns(/^\s*/.exec(l)![0]);
      const text = inItem ? columns(line.slice(0, -row[5]!.length)) : 0;
      const least = lines[i + 1]?.trim() ? Math.min(text, far(lines[i + 1]!)) : text;
      const fence = fenceAt(inItem ? lines.with(i, " ".repeat(least) + row[5]!) : lines, i);
      // The item ends at its list's next number, or at a line less far in that starts a block or comes after a blank one. A fence that closes only then isn't its own.
      const ends = (l: string, k: number) =>
        (l.trim() && far(l) < least && (!lines[i + k]!.trim() || (i + 1 + k < fence!.end && startsBlock(l)))) ||
        (row![3] && far(l) < text && Number(ROW.exec(l)?.[3]) === Number(row![3]) + 1);
      if (fence && !(inItem && lines.slice(i + 1, fence.end + 1).some(ends))) {
        add(fence.block, i);
        i = fence.end;
        continue;
      }
    }
    // Math: the lines between two lines of two dollar signs, or one line between them.
    const equation = EQUATION.exec(line);
    if (equation) {
      add({ kind: "math", text: equation[1]!.trim() }, i);
      continue;
    }
    if (MATH_FENCE.test(line)) {
      const close = mathEnd(i);
      if (close > 0) {
        add({ kind: "math", text: mathText(lines.slice(i + 1, close).join("\n"), "read") }, i);
        i = close;
        continue;
      }
    }
    const quote = QUOTE.test(line);
    const note = quote ? noteAt(line.replace(QUOTE, "")) : undefined;
    if (note?.kind === "callout") {
      const { body, color } = note;
      const said = body ? [body] : [];
      let j = i + 1;
      for (; j < lines.length && QUOTE.test(lines[j]!); j++) said.push(lines[j]!.replace(QUOTE, ""));
      add({ ...loose("callout", fromMarkdown(said.join("\n"), { numbers: "each", links })), ...(color && { color }) }, i);
      i = j - 1;
      continue;
    }
    // A table: a line of headings between bars, the line of dashes under it, and a line a row after.
    if (startsTable(i)) {
      const rows = [cellsOf(line)];
      let j = i + 2;
      // Wait for a row with an unescaped bar so trailing prose like "just a\|b" stays outside the table.
      for (let at = j; at < lines.length && lines[at]!.includes("|") && !opens(at); at++) {
        if (nextBar(lines[at]!) === -1) continue;
        if (at > j && startsTable(at)) break;
        while (j <= at) rows.push(cellsOf(lines[j++]!));
      }
      const big = rows.length > TABLE.rows || rows.some((row) => row.length > TABLE.columns);
      if (big && !inLines) {
        throw new Error(
          `Split the table starting on line ${i + 1}. Each table can have up to ${TABLE.rows} rows and ${TABLE.columns} columns.`,
        );
      }
      const text = tableText(rows);
      if (!inLines || (!big && text.length <= MAX.text)) {
        // A cell holds plain words: "[Reuters][1]" stays in it, and so does the line that says where it leads.
        if (sources.size) for (const cell of rows.flat()) fromMarkdown(cell, { links: (label) => void inCells.add(label) });
        add({ kind: "table", text }, i);
        i = j - 1;
        continue;
      }
    }
    const head = HEAD.exec(line);
    if (DIVIDER.test(line)) add({ kind: "divider", text: "" }, i);
    else if (head) {
      // In an empty heading, the space after the opening hashes also precedes the closing ones.
      const title = line.replace(/([^ \t])[ \t]+#+[ \t]*$/, "$1").slice(head[0].length);
      add(loose((["h1", "h2", "h3"] as const)[Math.min(head[1]!.length, 3) - 1]!, fromMarkdown(headingText(title, "read"), { heading: true, numbers: "first", links })), i);
    } else if (row) {
      const kind = row[4] ? "todo" : row[3] ? "number" : "bullet";
      const indent = spaces(leading);
      // Its other lines stand under its text: two spaces in after "- ", three after "1. ", or a tab.
      const width = row[3] ? row[3].length + 2 : 2;
      const prefix = indent + " ".repeat(width);
      const words = [kind === "bullet" ? bulletText(row[5]!, "read") : row[5]!];
      // Some write up to four spaces after the marker, and the other lines as far in.
      const gap = /^\s*(?:[-*+]|\d+[.)])( {2,4})(?! )/.exec(line)?.[1]!.length ?? 1;
      let j = i + 1;
      for (; j < lines.length; j++) {
        const raw = lines[j]!;
        const next = raw.startsWith(row[1]! + "\t") ? prefix + raw.slice(row[1]!.length + 1) : raw.startsWith(prefix) ? raw : raw.replace(/^[ \t]+/, spaces);
        if (!next.startsWith(prefix) || leavesItem(j, next)) break;
        const more = next.slice(prefix.length).replace(new RegExp(`^ {0,${gap - 1}}`), "");
        words.push(more.startsWith("\\") && endsItem(more.slice(1), true) ? more.slice(1) : more);
      }
      // A repeated or consecutive marker beside another numbered item disambiguates "2. 10. Draft".
      if (dated(row)) {
        const sibling = (other: RegExpExecArray, step: number) =>
          other[3] && !other[4] && other[1] === row[1] && (other[3] === row[3] || Number(other[3]) === Number(row[3]) + step);
        const before = previous?.end === i && sibling(previous.row, -1);
        const next = ROW.exec(lines[j] ?? "");
        const after = next && !dated(next) && sibling(next, 1);
        if (!before && !after) {
          add(loose("text", fromMarkdown(trimmed, { links })), i);
          continue;
        }
      }
      previous = { row, end: j };
      const over = row[1]!.startsWith("\t ") ? wide.at(-1) : undefined;
      while (above.length && above.at(-1)!.from >= indent.length) above.pop();
      const parent = above.at(-1);
      const far = indent.length - (parent?.from ?? 0);
      // Two to four spaces count as one level even on the first row. A wider parent marker also counts as one.
      const levels = far > 1 && far <= Math.max(4, parent?.marker ?? 0) ? 1 : Math.floor(far / 2);
      const depth = over ? over.depth + 1 + Math.ceil((at - over.text) / 2) : (parent?.depth ?? 0) + levels;
      above.push({ depth, from: indent.length, marker: width + gap - 1 });
      if (over || width > WIDE) wide.push({ depth, text: at + width });
      const more = { checked: row[4]?.toLowerCase() === "x", indent: depth, start: Number(row[3]) };
      for (const made of held(kind, words, "text", links, more)) add(made, i);
      i = j - 1;
    } else if (quote) {
      const said: string[] = [];
      let j = i;
      for (; j < lines.length && QUOTE.test(lines[j]!); j++) said.push(lines[j]!.replace(QUOTE, ""));
      for (const made of held("quote", said, "quote", links)) add(made, i);
      i = j - 1;
    } else {
      const source = definitionIn(line);
      const made = loose("text", fromMarkdown(trimParagraph(paragraph(line, "read")), source ? {} : { links }));
      if (source) {
        // The first one counts. Another address for the same label stays as words.
        if (!sources.has(source.label)) sources.set(source.label, source.href);
        if (sources.get(source.label) === source.href) definitions.set(made, source.label);
      }
      add(made, i);
    }
  }
  return firstNumbers(out.filter((b) => !linked.has(definitions.get(b)!) || inCells.has(definitions.get(b)!)));
}

const PREFIX: Record<Kind, string> = { text: "", h1: "# ", h2: "## ", h3: "### ", bullet: "- ", number: "1. ", todo: "- [ ] ", quote: "> ", callout: "", code: "", math: "", sandbox: "", app: "", grid: "", example: "", media: "", table: "", divider: "---" };

/** A table as Markdown: its headings between bars, a line of dashes, and a line a row. */
const tableMarkdown = (rows: string[][]) => [rows[0]!, rows[0]!.map(() => "---"), ...rows.slice(1)].map((row, i) => `| ${row.map((cell) => (i === 1 ? cell : toCell(cell))).join(" | ")} |`).join("\n");

/** The longest marker a tab reaches past ("99. "). Under a longer one, rows are set in to its text with a tab and spaces, and read back by that. */
const WIDE = 4;

/** A single backslash already in the file must survive the block's number escape on import. */
const protectNumber = (text: string) => text.replace(ESCAPED_NUMBER, "$1\\\\.");

/** A selection can omit parents. Measure each row from its nearest remaining parent, so siblings stay level. */
function listIndents(blocks: Loose[], markers: string[]): string[] {
  const open: { depth: number; indent: string; numbered: boolean; width: number; wide: boolean }[] = [];
  let base = 0;
  return blocks.map((b, i) => {
    if (!LISTS.includes(b.kind)) {
      open.length = 0;
      return "";
    }
    const depth = b.indent ?? 0;
    if (!open.length) {
      base = depth;
      for (let j = i + 1; base && j < blocks.length && LISTS.includes(blocks[j]!.kind); j++) {
        base = Math.min(base, blocks[j]!.indent ?? 0);
      }
    }
    while (open.length && open.at(-1)!.depth >= depth) open.pop();
    const parent = open.at(-1);
    // Four spaces past the left edge or the parent's text can start code.
    let indent = depth === base ? "" : "  ";
    if (parent) {
      const gap = Math.min(depth - parent.depth, parent.numbered ? 3 : 2);
      // Two spaces fall short of "1. ". A leading tab spans four columns but counts as one level on import, as four spaces do: two levels are five.
      indent =
        parent.wide ? "\t" + " ".repeat(columns(parent.indent) + parent.width - 4 + [0, 2, 3][gap - 1]!) : parent.numbered && gap === 1 ? "\t" + parent.indent : parent.indent + " ".repeat([2, 5, 6][gap - 1]!);
    }
    open.push({ depth, indent, numbered: b.kind === "number", width: b.kind === "number" ? markers[i]!.length : 2, wide: !!parent?.wide || (b.kind === "number" && markers[i]!.length > WIDE) });
    return indent;
  });
}

/** Beside other HTML, <br> is literal, and in what a plain copy puts into a chat or a terminal nobody wants to see one. Keep separate Markdown lines and repeat their marks and links. */
function lineByLine(text: string): string {
  const runs = fromMarkdown(text);
  let at = 0;
  return plain(runs).split("\n").map((words) => toMarkdown(slice(runs, at, (at += words.length + 1) - 1))).join("\n");
}

/** Blocks as Markdown, with one blank line between blocks, two between grids and none between list items, but before a list inside or after them that starts at another number than 1. */
export function toText(blocks: Loose[], copied = false): string {
  // A list that starts at 1 is a "1. " a row, which Markdown counts on from.
  const rows = numbered(blocks);
  const markers = rows.map((row, i) => (row && row.from !== 1 ? `${Math.min(row.n, 999_999_999)}. ` : PREFIX[blocks[i]!.kind]));
  const indents = listIndents(blocks, markers);
  /** Only a list that starts at 1 can follow a line of words: before another's first row goes a blank line. */
  const starts = (row: (typeof rows)[number]) => !!row && row.n === row.from && row.n !== 1;
  return blocks
    .map((b, i) => {
      const indent = indents[i]!;
      let text = inlineText(b.kind, b.text);
      // A plain copy goes into chats and terminals, which would show the backslash.
      const date = copied ? (line: string) => line : keptDate;
      if (b.kind === "quote" || b.kind === "callout") {
        text = toOutside(text);
        if (b.kind === "quote" && noteAt(text)?.kind === "callout") text = "\\" + text;
        text = text.split("\n").map((line) => date(protectNumber(line))).join("\n> ");
      } else if (LISTS.includes(b.kind)) {
        text = protectNumber(toOutside(text)).replace(
          /\n([^\n]*)/g,
          (_, line: string) => `\n${indent}${b.kind === "number" ? " ".repeat(markers[i]!.length) : "  "}${escapeItemLine(line)}`,
        );
        if (b.kind !== "todo") text = text.replace(/^([^\S\n]*)(\[[\p{Zs}\txX]\])(?=\s|$)/u, "$1\\$2");
        if (b.kind === "bullet") text = bulletText(text, "write").replace(/^[^\n]*/, date);
        if (b.kind === "number") text = text.replace(OPENING_NUMBER, "$1\\.");
      } else if (b.kind === "h1" || b.kind === "h2" || b.kind === "h3") {
        text = headingText(protectNumber(toOutside(text)), "write").replace(/(^|[ \t])(#+[ \t]*)$/, "$1\\$2");
      } else if (b.kind === "text") {
        if (!text.includes("\n")) text = paragraph(toOutside(text), "write");
        else if (copied || hasHtml(text)) text = lineByLine(text).replace(/[^\r\n]+/g, (line) => paragraph(toOutside(line), "write"));
        else text = paragraph(headingText(toOutside(text), "write"), "write");
        text = text.replace(/[^\r\n]+/g, date);
      }
      // A sandbox is fences that say so (sandboxFences), which this app reads back as one and any other reads as code.
      // A callout is GitHub's note: a quote whose first line says so. Math is its LaTeX between lines of two dollar signs.
      const line = b.kind === "callout" ? `> [!${NOTES.find(([, color]) => color === b.color)?.[0] ?? "NOTE"}]\n> ${text}` : b.kind === "math" ? `$$\n${mathText(b.text, "write")}\n$$` : b.kind === "table" ? tableMarkdown(rowsOf(b.text)) : b.kind === "sandbox" ? sandboxFences(filesOf(b.text)) : b.kind === "media" ? mediaMarkdown(b.text) : b.kind === "app" ? fenced(b.text, "app") : b.kind === "example" ? fenced(b.text, "tsx example") : b.kind === "grid" ? gridIn(b.text).map((row) => row.map((c) => fenced(c.html, `html grid ${c.name}`.trim())).join("\n")).join("\n\n") : CODES.includes(b.kind) ? fenced(b.text) : indent + (b.checked ? "- [x] " : markers[i]) + text;
      const next = blocks[i + 1];
      if (b.kind === "grid" && next?.kind === "grid") return line + "\n\n\n";
      return line + (!next ? "" : LISTS.includes(b.kind) && LISTS.includes(next.kind) && !starts(rows[i + 1]) ? "\n" : "\n\n");
    })
    .join("");
}

/** Each color as a light page draws it (styles.css's --tx and --bg): to write in, and to stand on. */
const HUES: Record<Color, [string, string]> = {
  gray: ["#787774", "#e3e2e0"],
  brown: ["#976d57", "#eee0da"],
  orange: ["#cc772f", "#fadec9"],
  yellow: ["#b8860b", "#fdecc8"],
  green: ["#448361", "#dbeddb"],
  blue: ["#337ea9", "#d3e5ef"],
  purple: ["#9065b0", "#e8deee"],
  pink: ["#c14c8a", "#f5e0e9"],
  red: ["#d44c47", "#ffe2dd"],
};
const TAG: Record<number, string> = { [BIT.bold]: "strong", [BIT.italic]: "em", [BIT.underline]: "u", [BIT.strike]: "s", [BIT.code]: "code", [BIT.highlight]: "mark" };
const safe = (text: string) => text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

function inlineHtml(b: Loose): string {
  return fromMarkdown(b.text)
    .map((run) => {
      let html = safe(run.text).replace(/\n/g, "<br>");
      for (const [bit, tag] of Object.entries(TAG)) if (run.marks & Number(bit)) html = `<${tag}>${html}</${tag}>`;
      // A color goes out as the one a light page draws: what reads the HTML has none of the page's own.
      if (run.color || run.bg) html = `<span style="${[run.color && `color:${HUES[run.color][0]}`, run.bg && `background-color:${HUES[run.bg][1]}`].filter(Boolean).join(";")}">${html}</span>`;
      // A person is their name, and a day its words: nothing but Pages knows what those links are.
      return run.href && !isTag(run.href) ? `<a href="${safe(run.href)}">${html}</a>` : html;
    })
    .join("");
}

/**
 * Blocks as HTML: rows of a list in their `ul` or `ol`, one inside another where set in. `dir="auto"` is where the
 * editor has it, so words written right to left read in the same order. Code has one direction for all its lines there,
 * where a `pre` with `dir="auto"` gives each line its own. `pictures`: the addresses of those to show, by their files' ids;
 * any other file is its name.
 */
export function toHtml(blocks: Loose[], pictures?: ReadonlyMap<string, string>): string {
  let out = "";
  /** One list per level, each with its last item open for nested lists. */
  const open: string[] = [];
  const shut = (depth: number) => {
    while (open.length > depth) out += `</li></${open.pop()}>`;
  };
  const rows = numbered(blocks);
  for (const [i, b] of blocks.entries()) {
    if (LISTS.includes(b.kind)) {
      const tag = b.kind === "number" ? "ol" : "ul";
      const indent = b.indent ?? 0;
      if (open[indent] === tag) {
        shut(indent + 1);
        out += "</li>";
      } else {
        shut(indent);
        // A selection can start nested or skip a level. Its missing parents need no bullet or number.
        while (open.length < indent) {
          open.push("ul");
          out += `<ul><li style="list-style:none">`;
        }
        open.push(tag);
        out += rows[i] && rows[i].n !== 1 ? `<ol start="${rows[i].n}">` : `<${tag}>`;
      }
      out += `<li dir="auto">${b.kind === "todo" ? `<input type="checkbox"${b.checked ? " checked" : ""} disabled> ` : ""}${inlineHtml(b)}`;
      continue;
    }
    shut(0);
    if (b.kind === "divider") out += "<hr>";
    else if (b.kind === "table") out += `<table>${rowsOf(b.text).map((row, i) => `<tr>${row.map((cell) => `<t${i ? "d" : "h"}>${safe(cell).replace(CELL_BREAK, "<br>")}</t${i ? "d" : "h"}>`).join("")}</tr>`).join("")}</table>`;
    else if (b.kind === "sandbox") out += filesOf(b.text).map((f, _, all) => `${all.length > 1 ? `<p><code>${safe(f.path)}</code></p>` : ""}<pre><code>${safe(f.text)}</code></pre>`).join("");
    else if (b.kind === "grid") out += gridIn(b.text).flat().map((c) => `<p>${safe(c.name)}</p><pre><code>${safe(c.html)}</code></pre>`).join("");
    else if (b.kind === "media") {
      const { id, name = "", w, h } = mediaIn(b.text) ?? {};
      const src = id && pictures?.get(id);
      out += src ? `<p><img src="${safe(src)}" alt="${safe(name)}"${w ? ` width="${w}" height="${h}"` : ""}></p>` : `<p>${safe(name)}</p>`;
    }
    else if (CODES.includes(b.kind) || b.kind === "app" || b.kind === "example") out += `<pre${b.kind === "code" ? ' dir="auto" style="unicode-bidi:isolate"' : ""}><code>${safe(b.text)}</code></pre>`;
    else if (b.kind === "quote") out += `<blockquote dir="auto">${inlineHtml(b)}</blockquote>`;
    else if (b.kind === "callout") out += `<aside dir="auto"${b.color || b.ink ? ` style="${[b.color && `background-color:${HUES[b.color][1]}`, b.ink && `color:${HUES[b.ink][0]}`].filter(Boolean).join(";")}"` : ""}>${inlineHtml(b)}</aside>`;
    else out += `<${b.kind === "text" ? "p" : b.kind} dir="auto">${inlineHtml(b)}</${b.kind === "text" ? "p" : b.kind}>`;
  }
  shut(0);
  return out;
}

/** The words Settings counts. */
export const blockWords = (blocks: Loose[]) => plainBlocks(blocks, (rows) => rows.map((row) => row.join("\t")).join("\n"));

/** A .txt download uses the same tab-separated format as the Sheets clipboard. */
export const toPlain = (blocks: Loose[]) => plainBlocks(blocks, (rows) => formatRows(rows, "\t"));

/** Blocks as plain text, a line each: no marks on the words, a list's rows with a dot, their number or a box, set in as they are. */
function plainBlocks(blocks: Loose[], writeTable: (rows: string[][]) => string): string {
  const rows = numbered(blocks);
  return blocks
    .map((b, i) => {
      const depth = b.indent ?? 0;
      const mark = b.kind === "bullet" ? "\u2022 " : b.kind === "number" ? `${rows[i]!.n}. ` : b.kind === "todo" ? (b.checked ? "[x] " : "[ ] ") : "";
      if (b.kind === "table") return writeTable(rowsOf(b.text));
      // A sandbox's files are their text, one after another, each under its path where there are several.
      if (b.kind === "sandbox") return filesOf(b.text).map((f, _, all) => (all.length > 1 ? `${f.path}\n${f.text}` : f.text)).join("\n\n");
      if (b.kind === "grid") return gridIn(b.text).flat().map((c) => `${c.name}\n${c.html}`).join("\n\n");
      if (b.kind === "media") return mediaIn(b.text)?.name ?? "";
      return b.kind === "divider" ? "\u2014\u2014\u2014" : "  ".repeat(depth) + mark + (CODES.includes(b.kind) || b.kind === "app" || b.kind === "example" ? b.text : plain(fromMarkdown(b.text)));
    })
    .join("\n");
}

/** A page as an HTML document that reads well opened by itself: its title, then its blocks (toHtml), with `pictures` in it. */
export function toDocument(title: string, blocks: Loose[], pictures: ReadonlyMap<string, string>): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe(title)}</title>
<style>
  body { max-width: 720px; margin: 48px auto; padding: 0 24px; font: 16px/1.6 system-ui, sans-serif; color: #171717; }
  blockquote { margin: 0; padding-inline-start: 14px; border-inline-start: 2px solid currentColor; }
  pre { padding: 12px 16px; border-radius: 12px; background: #f3f3f3; overflow-x: auto; }
  /* The room for a row's mark is the row's own, on the side its words start on. */
  ul, ol { padding: 0; }
  li { margin-inline-start: 2.5em; text-align: start; }
  li:has(> input) { list-style: none; margin-inline-start: 1.1em; }
  img { display: block; max-width: 100%; height: auto; border-radius: 12px; }
</style>
<h1>${safe(title)}</h1>
${toHtml(blocks, pictures)}
</html>
`;
}
