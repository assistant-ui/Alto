// Blocks in and out as text: lines of Markdown pasted alone read as blocks, and blocks written as Markdown and as HTML,
// for a copy of whole blocks and for Copy as Markdown. What is pasted with its HTML is Lexical's to read (editor.ts).
import { TABLE } from "alto-ui/file-rules";
import {
  pathProblem,
  SANDBOX as SANDBOX_LIMITS,
  type SandboxFile,
} from "../../shared/sandbox/files";
import { appPage, block, CODES, GRID, gridRows, gridText, LISTS, MAX, mediaOf, mediaText, sandboxFiles, sandboxText, SOLIDS, tableRows, tableText, type Block, type Cell, type Kind, type Media } from "../shared/doc";
import { BIT, fromMarkdown, isTag, plain, toMarkdown, type Color, type Run } from "./inline";

/** A block with no id yet. */
export type Loose = Omit<Block, "id">;

const loose = (kind: Kind, runs: Run[], more: { checked?: boolean; indent?: number } = {}): Loose => ({
  kind,
  text: kind === "divider" ? "" : CODES.includes(kind) || SOLIDS.includes(kind) ? plain(runs) : toMarkdown(runs),
  ...(kind === "todo" && more.checked && { checked: true as const }),
  ...(LISTS.includes(kind) && more.indent && { indent: Math.min(more.indent, MAX.indent) }),
});

const FENCE = /^\s*(`{3,})/;
/** A sandbox fence can name a language, one word, before the word sandbox and a file path after it. Any other title is plain code's. */
const SANDBOX = /^\s*`{3,}\s*(?:[\w+#.-]+\s+)?sandbox(?:\s+(\S+))?\s*$/;
/** Whether a fence is a sandbox's, another app's page, an example or plain code. */
export const fenceKind = (line: string): Kind => (SANDBOX.test(line) ? "sandbox" : /^\s*```+\s*app\s*$/.test(line) ? "app" : /^\s*```+\s*[jt]sx\s+example\s*$/.test(line) ? "example" : "code");
/** The language a fence says for a sandbox's file, by how its path ends. */
const fenceWord = (path: string) => ({ html: "html", css: "css", js: "js", mjs: "js", jsx: "jsx", ts: "ts", tsx: "tsx", json: "json", svg: "svg", md: "md" })[path.split(".").pop()!.toLowerCase()] ?? "";

/** The first line of a fence that is one of a grid's boxes: "html grid", and its name. */
const CELL = /^\s*`{3,}\s*html\s+grid(?:\s+(.*?))?\s*$/;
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
export function fenceAt(lines: string[], i: number): { block: Loose; end: number } | undefined {
  const shut = (from: number) => {
    const open = FENCE.exec(lines[from]!)?.[1];
    if (!open) return -1;
    for (let j = from + 1; j < lines.length; j++) {
      const close = /^\s*(`+)\s*$/.exec(lines[j]!)?.[1];
      if (close && close.length >= open.length) return j;
    }
    return -1;
  };
  let close = shut(i);
  if (close < 0) return undefined;
  const held = (from: number, to: number) => lines.slice(from + 1, to).join("\n");
  const path = SANDBOX.exec(lines[i]!)?.[1];
  // A grid is a fence a box: one right after another are a row, and an empty line starts the next row.
  if (CELL.test(lines[i]!)) {
    const rows: Cell[][] = [[]];
    let end = close;
    for (let at = i; at < lines.length && rows.flat().length < GRID.cells; ) {
      const match = CELL.exec(lines[at]!);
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
      while (at < lines.length && !lines[at]!.trim()) at++;
      if (at > end + 1) rows.push([]);
    }
    return { block: { kind: "grid", text: gridText(rows) }, end };
  }
  // One whose words aren't an app's page is code.
  if (fenceKind(lines[i]!) === "app" && !appPage(held(i, close))) return { block: { kind: "code", text: held(i, close) }, end: close };
  if (!path) {
    const kind = fenceKind(lines[i]!);
    const text = held(i, close);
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
    next = SANDBOX.exec(lines[at] ?? "")?.[1];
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
/** Escape literal break tags before writing newlines as <br>. Read escapes and breaks in one pass so escaped tags stay text. */
const toCell = (words: string) =>
  words.replace(/[\\|]|<br[^\S\n]*\/?>/gi, "\\$&").replace(/\n/g, "<br>");
const fromCell = (cell: string) =>
  cell
    .trim()
    .replace(/\\[\\|]|\\?<br\s*\/?>/gi, (part) => (part.startsWith("\\") ? part.slice(1) : "\n"));
/** A line of a Markdown table as its cells: split at the bars that aren't escaped, without the bars at its ends. */
function cellsOf(line: string): string[] {
  const row = line.trim();
  const cells: string[] = [];
  let start = row.startsWith("|") ? 1 : 0;
  for (let i = start; i < row.length; i++) {
    if (row[i] === "\\") i++;
    else if (row[i] === "|") {
      cells.push(fromCell(row.slice(start, i)));
      start = i + 1;
    }
  }
  if (start < row.length) cells.push(fromCell(row.slice(start)));
  return cells;
}
/** Whether a line is the one under a Markdown table's headings: |---|:--:|. */
const ruled = (line: string) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(line) && line.includes("-") && line.includes("|");

const ROW = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
/**
 * A dotted date would lose its first number as a list item, also with words or a time after it ("2026. 12. 29. 14:00").
 * A whole date after the marker belongs to the item ("1. 2026. 12. 29.", "1. 29. 12. 2026"): it has its year in full,
 * and the marker isn't one.
 */
const dated = (row: RegExpExecArray) =>
  /^\s*\d+\.\s+\d+\.(\s|$)/.test(row[0]) && (row[3]!.length === 4 || !/^(?:\d{4}\.\s+\d+\.\s+\d+|\d{1,2}\.\s+\d{1,2}\.\s+\d{4})\b/.test(row[5]!));
const DIVIDER = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const spaces = (indent: string) => indent.replace(/\t/g, "  ");
/** Escape these lines inside a list's item so a blank line or a nested list can still end it. */
const endsItem = (line: string) =>
  !line.trim() ||
  ROW.test(line) ||
  DIVIDER.test(line) ||
  FENCE.test(line) ||
  /^\s*\$\$/.test(line) ||
  (line.includes("|") && ruled(line));

/** Lines as one block, or as several where one can't hold them all: `rest` is what the others are. */
function held(kind: Kind, lines: string[], rest: Kind, more?: { checked?: boolean; indent?: number }): Loose[] {
  const whole = loose(kind, fromMarkdown(lines.join("\n")), more);
  if (whole.text.length <= MAX.text || lines.length === 1) return [whole];
  const half = lines.length >> 1;
  return [...held(kind, lines.slice(0, half), rest, more), ...held(rest, lines.slice(half), rest)];
}

/** A picture, or another file on the page, as a line of Markdown: an image whose address is the page's own, with what a media block says of it. */
export const MEDIA_LINE = /^!\[((?:[^\]\\]|\\.)*)\]\(media:([A-Za-z0-9-]+)\?([^)\s]*)\)\s*$/m;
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

/** Copied text as blocks, read as Markdown: "# ", "- ", "1. ", "- [ ] ", "> ", a fence of at least three backticks, "---", and a table's lines of cells between bars. Throws, with the line, at a block the file wouldn't keep. */
export function fromText(text: string): Loose[] {
  const out: Loose[] = [];
  const add = (made: Loose, line: number) => {
    try {
      block({ id: "new", ...made });
    } catch (e) {
      throw new Error(`Pages can't keep the block starting on line ${line + 1}. ${(e as Error).message}`);
    }
    out.push(made);
  };
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const startsTable = (i: number) => lines[i]!.includes("|") && ruled(lines[i + 1] ?? "");
  let previous: { row: RegExpExecArray; end: number } | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const file = mediaLine(line);
    if (file) {
      add({ kind: "media", text: file }, i);
      continue;
    }
    if (FENCE.test(line)) {
      const fence = fenceAt(lines, i);
      if (fence) {
        add(fence.block, i);
        i = fence.end;
        continue;
      }
    }
    // Math: the lines between two lines of two dollar signs, or one line between them.
    const equation = /^\s*\$\$(.+)\$\$\s*$/.exec(line);
    if (equation) {
      add({ kind: "math", text: equation[1]!.trim() }, i);
      continue;
    }
    if (/^\s*\$\$\s*$/.test(line)) {
      const close = lines.findIndex((l, j) => j > i && /^\s*\$\$\s*$/.test(l));
      if (close > 0) {
        add({ kind: "math", text: lines.slice(i + 1, close).join("\n") }, i);
        i = close;
        continue;
      }
    }
    if (!line.trim()) continue;
    // A callout: a quote whose first line is a note's mark, [!NOTE], with the quote's lines after it.
    const note = /^>\s?\[!(\w+)\]\s*(.*)$/.exec(line);
    const label = note?.[1]?.toUpperCase();
    const color = label && NOTES.find(([kind]) => kind === label)?.[1];
    if (note && (label === "NOTE" || color)) {
      const said = note[2] ? [note[2]] : [];
      let j = i + 1;
      for (; j < lines.length && /^>/.test(lines[j]!); j++) said.push(lines[j]!.replace(/^>\s?/, ""));
      add({ ...loose("callout", fromMarkdown(said.join("\n"))), ...(color && { color }) }, i);
      i = j - 1;
      continue;
    }
    // A table: a line of headings between bars, the line of dashes under it, and a line a row after.
    if (startsTable(i)) {
      const rows = [cellsOf(line)];
      let j = i + 2;
      for (; j < lines.length && lines[j]!.includes("|") && lines[j]!.trim(); j++) rows.push(cellsOf(lines[j]!));
      if (rows.length > TABLE.rows || rows.some((row) => row.length > TABLE.columns)) {
        throw new Error(
          `Split the table starting on line ${i + 1}. Each table can have up to ${TABLE.rows} rows and ${TABLE.columns} columns.`,
        );
      }
      add({ kind: "table", text: tableText(rows) }, i);
      i = j - 1;
      continue;
    }
    const row = ROW.exec(line);
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    if (DIVIDER.test(line)) add({ kind: "divider", text: "" }, i);
    else if (head) add(loose((["h1", "h2", "h3"] as const)[Math.min(head[1]!.length, 3) - 1]!, fromMarkdown(head[2]!)), i);
    else if (row) {
      const kind = row[4] ? "todo" : row[3] ? "number" : "bullet";
      const indent = spaces(row[1]!);
      const words = [kind === "number" ? row[5]!.replace(/^(\d+)\\\.(?=\s|$)/, "$1.") : row[5]!];
      // Its other lines stand under its text: two spaces in after "- ", three after "1. ", or a tab.
      const prefix = indent + " ".repeat(row[3] ? row[3].length + 2 : 2);
      // Some write up to four spaces after the marker, and the other lines as far in.
      const gap = /^\s*(?:[-*+]|\d+[.)])( {2,4})(?! )/.exec(line)?.[1]!.length ?? 1;
      let j = i + 1;
      for (; j < lines.length; j++) {
        const raw = lines[j]!;
        const next = raw.startsWith(row[1]! + "\t") ? prefix + raw.slice(row[1]!.length + 1) : raw.startsWith(prefix) ? raw : raw.replace(/^[ \t]+/, spaces);
        if (!next.startsWith(prefix) || endsItem(next) || startsTable(j)) break;
        const more = next.slice(prefix.length).replace(new RegExp(`^ {0,${gap - 1}}`), "");
        words.push(more.startsWith("\\") && endsItem(more.slice(1)) ? more.slice(1) : more);
      }
      // A repeated or consecutive marker beside another numbered item disambiguates "2. 10. Draft".
      if (dated(row)) {
        const sibling = (other: RegExpExecArray, step: number) =>
          other[3] && !other[4] && other[1] === row[1] && (other[3] === row[3] || Number(other[3]) === Number(row[3]) + step);
        const before = previous?.end === i && sibling(previous.row, -1);
        const next = ROW.exec(lines[j] ?? "");
        const after = next && !dated(next) && sibling(next, 1);
        if (!before && !after) {
          add(loose("text", fromMarkdown(line.trim())), i);
          continue;
        }
      }
      previous = { row, end: j };
      const more = { checked: row[4]?.toLowerCase() === "x", indent: Math.floor(indent.length / 2) };
      for (const made of held(kind, words, "text", more)) add(made, i);
      i = j - 1;
    } else if (line.startsWith(">")) {
      const said: string[] = [];
      let j = i;
      for (; j < lines.length && lines[j]!.startsWith(">"); j++) said.push(lines[j]!.replace(/^>\s?/, ""));
      for (const made of held("quote", said, "quote")) add(made, i);
      i = j - 1;
    } else add(loose("text", fromMarkdown(line.trim())), i);
  }
  return out;
}

const PREFIX: Record<Kind, string> = { text: "", h1: "# ", h2: "## ", h3: "### ", bullet: "- ", number: "1. ", todo: "- [ ] ", quote: "> ", callout: "", code: "", math: "", sandbox: "", app: "", grid: "", example: "", media: "", table: "", divider: "---" };

/** A table as Markdown: its headings between bars, a line of dashes, and a line a row. */
const tableMarkdown = (rows: string[][]) => [rows[0]!, rows[0]!.map(() => "---"), ...rows.slice(1)].map((row, i) => `| ${row.map((cell) => (i === 1 ? cell : toCell(cell))).join(" | ")} |`).join("\n");

/** Blocks as Markdown, with an empty line between those that aren't rows of one list. */
export function toText(blocks: Loose[]): string {
  return blocks
    .map((b, i) => {
      const indent = "  ".repeat(b.indent ?? 0);
      let text =
        b.kind === "quote"
          ? b.text.replaceAll("\n", "\n> ")
          : LISTS.includes(b.kind)
            ? b.text.replace(
                /\n([^\n]*)/g,
                (_, line: string) => `\n${indent}${b.kind === "number" ? "   " : "  "}${endsItem(line) ? "\\" : ""}${line}`,
              )
            : b.text;
      if (b.kind === "number") text = text.replace(/^(\d+)\.(?=\s|$)/, "$1\\.");
      // A sandbox is fences that say so (sandboxFences), which this app reads back as one and any other reads as code.
      // A callout is GitHub's note: a quote whose first line says so. Math is its LaTeX between lines of two dollar signs.
      const line = b.kind === "callout" ? [`[!${NOTES.find(([, color]) => color === b.color)?.[0] ?? "NOTE"}]`, ...b.text.split("\n")].map((l) => `> ${l}`).join("\n") : b.kind === "math" ? `$$\n${b.text}\n$$` : b.kind === "table" ? tableMarkdown(rowsOf(b.text)) : b.kind === "sandbox" ? sandboxFences(filesOf(b.text)) : b.kind === "media" ? mediaMarkdown(b.text) : b.kind === "app" ? fenced(b.text, "app") : b.kind === "example" ? fenced(b.text, "tsx example") : b.kind === "grid" ? gridIn(b.text).map((row) => row.map((c) => fenced(c.html, `html grid ${c.name}`.trim())).join("\n")).join("\n\n") : CODES.includes(b.kind) ? fenced(b.text) : indent + (b.checked ? "- [x] " : PREFIX[b.kind]) + text;
      const next = blocks[i + 1];
      return line + (!next ? "" : LISTS.includes(b.kind) && LISTS.includes(next.kind) ? "\n" : "\n\n");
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

/** Blocks as HTML: rows of a list in their `ul` or `ol`, one inside another where set in. */
export function toHtml(blocks: Loose[]): string {
  let out = "";
  /** Each list keeps its last item open for nested lists. A selection can start at any indent. */
  const open: { indent: number; tag: string }[] = [];
  const shut = (indent: number, tag?: string) => {
    while (open.length) {
      const list = open.at(-1)!;
      if (list.indent < indent) break;
      out += "</li>";
      if (list.indent === indent && list.tag === tag) break;
      out += `</${list.tag}>`;
      open.pop();
    }
  };
  for (const b of blocks) {
    if (LISTS.includes(b.kind)) {
      const tag = b.kind === "number" ? "ol" : "ul";
      const indent = b.indent ?? 0;
      shut(indent, tag);
      if (open.at(-1)?.indent !== indent) {
        open.push({ indent, tag });
        out += `<${tag}>`;
      }
      out += `<li>${b.kind === "todo" ? `<input type="checkbox"${b.checked ? " checked" : ""} disabled> ` : ""}${inlineHtml(b)}`;
      continue;
    }
    shut(0);
    if (b.kind === "divider") out += "<hr>";
    else if (b.kind === "table") out += `<table>${rowsOf(b.text).map((row, i) => `<tr>${row.map((cell) => `<t${i ? "d" : "h"}>${safe(cell).replace(/\n/g, "<br>")}</t${i ? "d" : "h"}>`).join("")}</tr>`).join("")}</table>`;
    else if (b.kind === "sandbox") out += filesOf(b.text).map((f, _, all) => `${all.length > 1 ? `<p><code>${safe(f.path)}</code></p>` : ""}<pre><code>${safe(f.text)}</code></pre>`).join("");
    else if (b.kind === "grid") out += gridIn(b.text).flat().map((c) => `<p>${safe(c.name)}</p><pre><code>${safe(c.html)}</code></pre>`).join("");
    else if (b.kind === "media") out += `<p>${safe(mediaIn(b.text)?.name ?? "")}</p>`;
    else if (CODES.includes(b.kind) || b.kind === "app" || b.kind === "example") out += `<pre><code>${safe(b.text)}</code></pre>`;
    else if (b.kind === "quote") out += `<blockquote>${inlineHtml(b)}</blockquote>`;
    else if (b.kind === "callout") out += `<aside${b.color || b.ink ? ` style="${[b.color && `background-color:${HUES[b.color][1]}`, b.ink && `color:${HUES[b.ink][0]}`].filter(Boolean).join(";")}"` : ""}>${inlineHtml(b)}</aside>`;
    else out += `<${b.kind === "text" ? "p" : b.kind}>${inlineHtml(b)}</${b.kind === "text" ? "p" : b.kind}>`;
  }
  shut(0);
  return out;
}

/** Blocks as plain text, a line each: no marks on the words, a list's rows with a dot, their number or a box, set in as they are. */
export function toPlain(blocks: Loose[]): string {
  /** The number the next numbered row gets, for each depth. */
  const counts: number[] = [];
  return blocks
    .map((b) => {
      const depth = b.indent ?? 0;
      if (b.kind === "number") {
        counts[depth] = (counts[depth] ?? 0) + 1;
        counts.length = depth + 1;
      } else counts.length = LISTS.includes(b.kind) ? Math.min(counts.length, depth) : 0;
      const mark = b.kind === "bullet" ? "\u2022 " : b.kind === "number" ? `${counts[depth]}. ` : b.kind === "todo" ? (b.checked ? "[x] " : "[ ] ") : "";
      // A table's rows are lines of their cells with a tab between, as a sheet pastes them.
      if (b.kind === "table") return rowsOf(b.text).map((row) => row.map((cell) => cell.replace(/\s+/g, " ")).join("\t")).join("\n");
      // A sandbox's files are their text, one after another, each under its path where there are several.
      if (b.kind === "sandbox") return filesOf(b.text).map((f, _, all) => (all.length > 1 ? `${f.path}\n${f.text}` : f.text)).join("\n\n");
      if (b.kind === "grid") return gridIn(b.text).flat().map((c) => `${c.name}\n${c.html}`).join("\n\n");
      if (b.kind === "media") return mediaIn(b.text)?.name ?? "";
      return b.kind === "divider" ? "\u2014\u2014\u2014" : "  ".repeat(depth) + mark + (CODES.includes(b.kind) || b.kind === "app" || b.kind === "example" ? b.text : plain(fromMarkdown(b.text)));
    })
    .join("\n");
}

/** A page as an HTML document that reads well opened by itself: its title, then its blocks (toHtml). */
export function toDocument(title: string, blocks: Loose[]): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe(title)}</title>
<style>
  body { max-width: 720px; margin: 48px auto; padding: 0 24px; font: 16px/1.6 system-ui, sans-serif; color: #171717; }
  blockquote { margin: 0; padding-left: 14px; border-left: 2px solid currentColor; }
  pre { padding: 12px 16px; border-radius: 12px; background: #f3f3f3; overflow-x: auto; }
  li:has(> input) { list-style: none; margin-left: -1.4em; }
</style>
<h1>${safe(title)}</h1>
${toHtml(blocks)}
</html>
`;
}
