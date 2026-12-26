// Blocks in and out as text: lines of Markdown pasted alone read as blocks, and blocks written as Markdown and as HTML,
// for a copy of whole blocks and for Copy as Markdown. What is pasted with its HTML is Lexical's to read (editor.ts).
import { CODES, LISTS, MAX, sandboxFiles, sandboxText, SOLIDS, TABLE, tableRows, tableText, type Block, type Kind, type SandboxFile } from "../backend/src/doc";
import { BIT, fromMarkdown, plain, toMarkdown, type Color, type Run } from "./inline";

/** A block with no id yet. */
export type Loose = Omit<Block, "id">;

const loose = (kind: Kind, runs: Run[], more: { checked?: boolean; indent?: number } = {}): Loose => ({
  kind,
  text: kind === "divider" ? "" : CODES.includes(kind) || SOLIDS.includes(kind) ? plain(runs) : toMarkdown(runs),
  ...(kind === "todo" && more.checked && { checked: true as const }),
  ...(LISTS.includes(kind) && more.indent && { indent: Math.min(more.indent, MAX.indent) }),
});

const FENCE = /^\s*(`{3,})/;
/** A fence's first line that says what it holds is a sandbox's: the word after its ticks, alone or after a language, and after it the file's path where the sandbox has several. */
const SANDBOX = /^\s*```.*\bsandbox(?:\s+(\S+))?\s*$/;
/** Whether a fence is a sandbox's or plain code. */
export const fenceKind = (line: string): Kind => (SANDBOX.test(line) ? "sandbox" : "code");
/** The language a fence says for a sandbox's file, by how its path ends. */
const fenceWord = (path: string) => ({ html: "html", css: "css", js: "js", mjs: "js", json: "json", svg: "svg", md: "md" })[path.split(".").pop()!.toLowerCase()] ?? "";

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
 * with no path is a sandbox of one page. Undefined where the fence never closes.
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
  if (!path) return { block: { kind: fenceKind(lines[i]!), text: fenceKind(lines[i]!) === "sandbox" ? sandboxText(filesOf(held(i, close))) : held(i, close) }, end: close };
  const files: SandboxFile[] = [];
  for (let at = i, next: string | undefined = path; next; ) {
    if (!files.some((f) => f.path === next)) files.push({ path: next, text: held(at, close) });
    at = close + 1;
    next = SANDBOX.exec(lines[at] ?? "")?.[1];
    const then = next ? shut(at) : -1;
    if (then < 0) break;
    close = then;
  }
  try {
    return { block: { kind: "sandbox", text: sandboxText(sandboxFiles(sandboxText(files))) }, end: close };
  } catch {
    // Paths a sandbox can't hold: the first file alone, as its one page.
    return { block: { kind: "sandbox", text: sandboxText([{ path: "index.html", text: files[0]!.text }]) }, end: close };
  }
}

/** A fence longer than any run of backticks in the text, so the text can't close it. */
function fenced(text: string, info = ""): string {
  let width = 3;
  for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  const ticks = "`".repeat(width);
  return `${ticks}${info}\n${text}\n${ticks}`;
}

/** A sandbox as fences: one that only says sandbox for a single page, as other apps read as HTML, or one a file with its path. */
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

/** Copied text as blocks, a line each, read as Markdown: "# ", "- ", "1. ", "- [ ] ", "> ", a fence of at least three backticks, "---", and a table's lines of cells between bars. */
export function fromText(text: string): Loose[] {
  const out: Loose[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) {
      const fence = fenceAt(lines, i);
      if (fence) {
        out.push(fence.block);
        i = fence.end;
        continue;
      }
    }
    // Math: the lines between two lines of two dollar signs, or one line between them.
    const equation = /^\s*\$\$(.+)\$\$\s*$/.exec(line);
    if (equation) {
      out.push({ kind: "math", text: equation[1]!.trim() });
      continue;
    }
    if (/^\s*\$\$\s*$/.test(line)) {
      const close = lines.findIndex((l, j) => j > i && /^\s*\$\$\s*$/.test(l));
      if (close > 0) {
        out.push({ kind: "math", text: lines.slice(i + 1, close).join("\n") });
        i = close;
        continue;
      }
    }
    if (!line.trim()) continue;
    // A callout: a quote whose first line is a note's mark, [!NOTE], with the quote's lines after it.
    const note = /^>\s?\[!(\w+)\]\s*(.*)$/.exec(line);
    if (note) {
      const said = note[2] ? [note[2]] : [];
      let j = i + 1;
      for (; j < lines.length && /^>/.test(lines[j]!); j++) said.push(lines[j]!.replace(/^>\s?/, ""));
      const color = NOTES.find(([kind]) => kind === note[1]!.toUpperCase())?.[1];
      out.push({ ...loose("callout", fromMarkdown(said.join("\n"))), ...(color && { color }) });
      i = j - 1;
      continue;
    }
    // A table: a line of headings between bars, the line of dashes under it, and a line a row after.
    if (line.includes("|") && ruled(lines[i + 1] ?? "")) {
      const rows = [cellsOf(line)];
      let j = i + 2;
      for (; j < lines.length && lines[j]!.includes("|") && lines[j]!.trim(); j++) rows.push(cellsOf(lines[j]!));
      out.push({ kind: "table", text: tableText(rows.slice(0, TABLE.rows).map((r) => r.slice(0, TABLE.columns))) });
      i = j - 1;
      continue;
    }
    const row = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
    const head = /^(#{1,6})\s+(.*)$/.exec(line);
    const quote = /^>\s?(.*)$/.exec(line);
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) out.push({ kind: "divider", text: "" });
    else if (head) out.push(loose((["h1", "h2", "h3"] as const)[Math.min(head[1]!.length, 3) - 1]!, fromMarkdown(head[2]!)));
    else if (row) out.push(loose(row[4] ? "todo" : row[3] ? "number" : "bullet", fromMarkdown(row[5]!), { checked: row[4]?.toLowerCase() === "x", indent: Math.floor(row[1]!.replace(/\t/g, "  ").length / 2) }));
    else if (quote) out.push(loose("quote", fromMarkdown(quote[1]!)));
    else out.push(loose("text", fromMarkdown(line.trim())));
  }
  return out;
}

const PREFIX: Record<Kind, string> = { text: "", h1: "# ", h2: "## ", h3: "### ", bullet: "- ", number: "1. ", todo: "- [ ] ", quote: "> ", callout: "", code: "", math: "", sandbox: "", table: "", divider: "---" };

/** A table as Markdown: its headings between bars, a line of dashes, and a line a row. */
const tableMarkdown = (rows: string[][]) => [rows[0]!, rows[0]!.map(() => "---"), ...rows.slice(1)].map((row, i) => `| ${row.map((cell) => (i === 1 ? cell : toCell(cell))).join(" | ")} |`).join("\n");

/** Blocks as Markdown, a line each, with an empty line between those that aren't rows of one list. */
export function toText(blocks: Loose[]): string {
  return blocks
    .map((b, i) => {
      // A sandbox is fences that say so (sandboxFences), which this app reads back as one and any other reads as code.
      // A callout is GitHub's note: a quote whose first line says so. Math is its LaTeX between lines of two dollar signs.
      const line = b.kind === "callout" ? [`[!${NOTES.find(([, color]) => color === b.color)?.[0] ?? "NOTE"}]`, ...b.text.split("\n")].map((l) => `> ${l}`).join("\n") : b.kind === "math" ? `$$\n${b.text}\n$$` : b.kind === "table" ? tableMarkdown(rowsOf(b.text)) : b.kind === "sandbox" ? sandboxFences(filesOf(b.text)) : CODES.includes(b.kind) ? fenced(b.text) : "  ".repeat(b.indent ?? 0) + (b.checked ? "- [x] " : PREFIX[b.kind]) + b.text;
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
      return run.href ? `<a href="${safe(run.href)}">${html}</a>` : html;
    })
    .join("");
}

/** Blocks as HTML: rows of a list in their `ul` or `ol`, one inside another where set in. */
export function toHtml(blocks: Loose[]): string {
  let out = "";
  /** The lists that are open, outermost first. */
  const open: string[] = [];
  const shut = (to: number) => {
    while (open.length > to) out += `</${open.pop()}>`;
  };
  for (const b of blocks) {
    if (LISTS.includes(b.kind)) {
      const tag = b.kind === "number" ? "ol" : "ul";
      const depth = (b.indent ?? 0) + 1;
      shut(depth);
      if (open.length === depth && open[depth - 1] !== tag) shut(depth - 1);
      while (open.length < depth) out += `<${open[open.push(tag) - 1]}>`;
      out += `<li>${b.kind === "todo" ? `<input type="checkbox"${b.checked ? " checked" : ""} disabled> ` : ""}${inlineHtml(b)}</li>`;
      continue;
    }
    shut(0);
    if (b.kind === "divider") out += "<hr>";
    else if (b.kind === "table") out += `<table>${rowsOf(b.text).map((row, i) => `<tr>${row.map((cell) => `<t${i ? "d" : "h"}>${safe(cell).replace(/\n/g, "<br>")}</t${i ? "d" : "h"}>`).join("")}</tr>`).join("")}</table>`;
    else if (b.kind === "sandbox") out += filesOf(b.text).map((f, _, all) => `${all.length > 1 ? `<p><code>${safe(f.path)}</code></p>` : ""}<pre><code>${safe(f.text)}</code></pre>`).join("");
    else if (CODES.includes(b.kind)) out += `<pre><code>${safe(b.text)}</code></pre>`;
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
      return b.kind === "divider" ? "\u2014\u2014\u2014" : "  ".repeat(depth) + mark + (CODES.includes(b.kind) ? b.text : plain(fromMarkdown(b.text)));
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
