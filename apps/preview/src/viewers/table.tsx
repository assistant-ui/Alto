// Tables (CSV, TSV): the first row names the columns, and a press on a name sorts by it. The rows in sight and the ends of a selection are
// drawn, so a long table scrolls as a short one does; for paper, every row up to printedRows is. A cell that is cut short
// is whole at the foot once it is pressed, or chosen from the keyboard: Enter chooses one, and the arrows go on from it.
import "alto-ui/print.css";
import "./table.css";
import { ArrowDown01Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons";
import { Icon, IconButton } from "alto-ui/kit";
import { CopyButton } from "alto-ui/kit/copy-button";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import { extensionOf } from "alto-ui/file-kinds";
import { encodingOf, wordsOf } from "alto-ui/file-text";
import { keepScroll } from "alto-ui/places";
import { LETTERS } from "../../../shared/amount";
import { decimalSignOf, decimalSignsOf } from "../../../shared/decimal-sign";
import { formatRows } from "../../../shared/format-rows";
import { separatorOf } from "../../../shared/separator";
import { isQuotedTsvField } from "../../../shared/tsv-quote";
import { NotUtf8, Tools, useKeys, useWhole, type ViewerProps } from "../viewer";

const ROW = 32;
const MOST = 100 * 1024 * 1024;
/**
 * How many rows are drawn for paper, at most: a print waits for all their cells, some seconds for 60,000. And never more than
 * Alto prints (PRINTED_PX in the shell's sandbox.ts: 1,000,000 px).
 */
const printedRows = (columns: number) => Math.min(31_200, Math.max(1, Math.floor(60_000 / columns)));
/** What is above the rows on paper: the names, and what says that there are more. */
const ABOVE = 200;
/** As small as a column is drawn on paper, of its size on the screen: the 13 px letters at 8 px, 6 pt. */
const SMALLEST = 8 / 13;

/** The header precedes body row zero. */
const rowIndex = (row: Element) => Number(row.getAttribute("aria-rowindex") ?? 1) - 2;

/** Keep the browser's selection endpoints mounted when the rows between them scroll away. */
function selectionRows(table: Element) {
  const chosen = getSelection();
  if (!chosen || chosen.isCollapsed) return [];
  const indices: number[] = [];
  for (const node of [chosen.anchorNode, chosen.focusNode]) {
    const row = (node instanceof Element ? node : node?.parentElement)?.closest("[aria-rowindex]");
    if (row && table.contains(row)) indices.push(rowIndex(row));
  }
  return indices;
}

/** Leave one cell or less, and selections that start outside the table, to the browser. */
function selectedCells(table: Element, range: Range, body: string[][]) {
  if (!table.contains(range.commonAncestorContainer)) return;
  const lines: string[][] = [];
  let previous: number | undefined;
  let firstColumn = 0;
  for (const row of table.querySelectorAll("[role=row]")) {
    if (!range.intersectsNode(row)) continue;
    const index = rowIndex(row);
    // Undrawn rows between the endpoints are selected in full, in display order.
    if (previous !== undefined) {
      for (let i = previous + 1; i < index; i++) {
        const cells = body[i]!;
        lines.push(cells.length === row.childElementCount ? cells : cells.concat(Array(row.childElementCount - cells.length).fill("")));
      }
    }
    previous = index;
    const line: string[] = [];
    for (const [column, cell] of Array.from(row.children).entries()) {
      if (!range.intersectsNode(cell)) continue;
      const part = document.createRange();
      part.selectNodeContents(cell);
      if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
      const text = part.toString();
      // Only touched: a selection that ends before a cell's first letter, or starts after its last.
      if (!text && (cell.textContent || (range.endOffset === 0 && cell.contains(range.endContainer)))) continue;
      if (!lines.length && !line.length) firstColumn = column;
      line.push(text);
    }
    if (line.length) lines.push(line);
  }
  if (!lines.length || (lines.length === 1 && lines[0]!.length < 2)) return;
  if (lines.length > 1 && firstColumn) lines[0] = Array(firstColumn).fill("").concat(lines[0]);
  return lines;
}

/** The rows of a table's text. Quoted cells may hold the separator, line breaks and doubled quotes. Between tabs, a quote that isn't around a whole cell is a letter of it. */
export function parse(text: string, by: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < text.length) {
    let cell = "";
    if (text[i] === '"' && (by !== "\t" || isQuotedTsvField(text, i))) {
      for (i++; i < text.length; ) {
        const end = text.indexOf('"', i);
        if (end < 0) {
          cell += text.slice(i);
          i = text.length;
        } else if (text[end + 1] === '"') {
          cell += text.slice(i, end + 1);
          i = end + 2;
        } else {
          cell += text.slice(i, end);
          i = end + 1;
          break;
        }
      }
    }
    const start = i;
    while (i < text.length && text[i] !== by && text[i] !== "\n" && text[i] !== "\r") i++;
    row.push(cell + text.slice(start, i));
    if (text[i] === by) {
      // A separator at the very end has one more, empty, cell after it.
      if (++i === text.length) row.push("");
      continue;
    }
    if (text[i] === "\r" && text[i + 1] === "\n") i++;
    i++;
    if (row.length > 1 || row[0]) rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return rows;
}

/** A currency, by its sign (€, ₹, ₺) or the letters some have instead. */
const CURRENCY = String.raw`(?:${LETTERS}|\p{Sc}|TL)`;
const BEFORE = new RegExp(String.raw`^([-+]?)\s*${CURRENCY}\s*`, "iu");
const BEHIND = new RegExp(String.raw`(?:${CURRENCY}|[円元원])$`, "iu");
/** A price as its number: ₩1,200 and 1,200원 are 1,200, and -€5 and £-5 are -5. */
const bare = (cell: string) => cell.trim().replace(BEFORE, "$1").replace(BEHIND, "");
const numberOf = (cell: string) => {
  const n = bare(cell);
  return /^\s*[-+]?(?:[\d,]*\.?\d+|[1-9]\d{0,2}([ \u00a0\u2009\u202f])\d{3}(?:\1\d{3})*(?:\.\d+)?)(e[-+]?\d+)?\s*%?\s*$/i.test(n) ? Number(n.replace(/[,%\s]/g, "")) : undefined;
};
/** The same where the comma is the decimal point, as in 1.234,56 and 1 234,56. Won, yen and yuan never have it: 1,200원 is 1,200. */
const commaNumberOf = (cell: string) => {
  if (/[₩￦¥￥円元원]/.test(cell)) return undefined;
  const n = bare(cell);
  return /^\s*[-+]?(\d*|[1-9]\d{0,2}([. \u00a0\u2009\u202f])\d{3}(\2\d{3})*)(,\d+)?(?<=\d)(e[-+]?\d+)?\s*%?\s*$/i.test(n) ? Number(n.replace(/[.%\s]/g, "").replace(",", ".")) : undefined;
};
/** In a column with both signs, 4,50 and 1.500 are words: neither sign is the one. */
const eitherNumberOf = (cell: string) => {
  const comma = commaNumberOf(cell);
  return comma === undefined || comma === numberOf(cell) ? numberOf(cell) : undefined;
};
/** How a column's numbers read, by its decimal sign. Without one, only a column of decimal commas has them. */
const readerOf = (cells: string[], sign = decimalSignOf(cells, numberOf, commaNumberOf) === "," ? "," : ".") => (sign === "," ? commaNumberOf : sign === "both" ? eitherNumberOf : numberOf);
/** Every cell under a name, in the rows' order. */
const columnOf = (rows: string[][], i: number) => rows.map((r) => r[i] ?? "");
const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Numbers by value and before words, and empty cells last whichever way it runs. */
function order(a: string, b: string, down: boolean, read: typeof numberOf): number {
  if (!a || !b) return a === b ? 0 : a ? -1 : 1;
  const x = read(a);
  const y = read(b);
  const by = x !== undefined && y !== undefined ? x - y : x !== undefined ? -1 : y !== undefined ? 1 : words.compare(a, b);
  return down ? -by : by;
}

/** How many letters wide `text` is, where an East Asian one takes two. 42 fill the widest column, so no more are read. */
const lettersOf = (text: string) => text.slice(0, 42).replace(/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff01-\uff60]/g, "xx").length;

export default function Table(props: ViewerProps) {
  const { name, onReady, onFail } = props;
  const blob = useWhole(props, { bytes: MOST, why: "This table is too long to show here." });
  const tsv = extensionOf(name) === "tsv";
  const [rows, setRows] = useState<string[][]>();
  const [clean, setClean] = useState(true);
  /** The columns' decimal signs in a file that commas don't part. */
  const [signs, setSigns] = useState<ReturnType<typeof decimalSignsOf>>([]);
  const [sort, setSort] = useState<{ column: number; down: boolean }>();
  const [picked, setPicked] = useState<{ row: string[]; column: number }>();
  /** While it is printed. */
  const [paper, setPaper] = useState(false);
  const scroller = useRef<HTMLElement>(null);
  const [view, setView] = useState({ top: 0, height: 800, ends: [] as number[] });
  const tell = useRef({ onReady, onFail });
  tell.current = { onReady, onFail };

  useEffect(() => {
    if (!blob) return;
    let here = true;
    void blob.arrayBuffer().then((buffer) => {
      if (!here) return;
      const bytes = new Uint8Array(buffer);
      const { text, clean } = wordsOf(bytes, encodingOf(bytes));
      const by = tsv ? "\t" : separatorOf(text);
      const all = parse(text, by);
      if (!all.length) return tell.current.onFail("This table is empty.", "none");
      setSigns(by === "," ? [] : decimalSignsOf(all, numberOf, commaNumberOf));
      setRows(all);
      setClean(clean);
      tell.current.onReady();
    });
    return () => void (here = false);
  }, [blob, tsv]);

  useLayoutEffect(() => {
    const self = scroller.current!;
    const measure = () => setView({ top: self.scrollTop, height: self.clientHeight, ends: selectionRows(self) });
    measure();
    self.addEventListener("scroll", measure, { passive: true });
    const sizes = new ResizeObserver(measure);
    sizes.observe(self);
    return () => {
      self.removeEventListener("scroll", measure);
      sizes.disconnect();
    };
  }, []);

  useLayoutEffect(() => (rows ? keepScroll(props.reader.original.id, scroller.current!) : undefined), [props.reader, !rows]);

  const columns = useMemo(() => {
    if (!rows) return [];
    const sample = rows.slice(1, 201);
    const wide = Math.max(rows[0]!.length, ...sample.map((r) => r.length));
    // A row further down may have more cells than those: each such column goes by the first 200 of its cells that aren't empty.
    const late: string[][] = [];
    for (const r of rows)
      for (let i = wide; i < r.length; i++) {
        const cells = (late[i - wide] ??= []);
        if (r[i] && cells.length < 200) cells.push(r[i]!);
      }
    return Array.from({ length: wide + late.length }, (_, i) => {
      const cells = late[i - wide] ?? columnOf(sample, i);
      const read = readerOf(cells, signs[i]);
      const letters = Math.max(lettersOf(rows[0]![i] ?? "") + 3, ...cells.map(lettersOf));
      return { name: rows[0]![i] ?? "", width: Math.min(320, Math.max(72, Math.round(letters * 7.2) + 24)), number: cells.some(Boolean) && cells.every((c) => !c || read(c) !== undefined) };
    });
  }, [rows, signs]);
  const body = useMemo(() => {
    const all = rows?.slice(1) ?? [];
    if (!sort) return all;
    const read = readerOf(columnOf(all, sort.column), signs[sort.column]);
    return all.sort((a, b) => order(a[sort.column] ?? "", b[sort.column] ?? "", sort.down, read));
  }, [rows, signs, sort]);

  // A print is laid out as the event leaves the page, so the rows are drawn before it returns.
  useEffect(() => {
    const before = () => flushSync(() => setPaper(true));
    const after = () => setPaper(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  // The browser copies each cell on a line of its own, and of Select all only the rows drawn. A copy of more than one
  // cell is tabs and lines. Select all includes the names and every row in display order.
  useEffect(() => {
    const onCopy = (e: ClipboardEvent) => {
      const table = scroller.current!;
      const group = table.lastElementChild!;
      const { firstElementChild: first, lastElementChild: last } = group;
      const chosen = getSelection();
      if (!rows || !first || !last || !chosen || chosen.isCollapsed) return;
      const range = chosen.getRangeAt(0).cloneRange();
      // Select all starts inside the first drawn cell with text, even in a row kept from a previous drag.
      // A drag can start there too, but usually stops short of the last letter at the foot.
      const start = document.createTreeWalker(group, NodeFilter.SHOW_TEXT).nextNode();
      const end = table.nextElementSibling?.querySelector(".fact:last-child, .cell > p")?.lastChild;
      const whole =
        (chosen.containsNode(first) && chosen.containsNode(last)) ||
        (start && end instanceof Text && range.comparePoint(start, 0) === 0 && range.comparePoint(end, end.length) === 0);
      // A drag from a cell to the count at the foot ends at the last row for copying.
      if (table.contains(range.startContainer) && !table.contains(range.endContainer)) range.setEndAfter(last);
      const copy = whole ? [rows[0]!, ...body] : selectedCells(table, range, body);
      if (!copy) return;
      e.clipboardData?.setData("text/plain", formatRows(copy, "\t"));
      e.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [rows, body]);

  const printed = printedRows(columns.length);
  const from = paper ? 0 : Math.max(0, Math.floor(view.top / ROW) - 10);
  const to = Math.min(body.length, paper ? printed : Math.ceil((view.top + view.height) / ROW) + 10);
  const drawn = Array.from({ length: to - from }, (_, i) => from + i);
  if (!paper) {
    for (const i of view.ends) {
      if (i < body.length && !drawn.includes(i)) drawn.push(i);
    }
    if (view.ends.length) drawn.sort((a, b) => a - b);
  }
  // --px is a screen pixel, but on paper too narrow for the columns, where it is smaller (table.css).
  const grid = { gridTemplateColumns: columns.map((c) => `calc(${c.width} * var(--px, 1px))`).join(" ") };
  /** Where each column ends, with the 8 px at both sides of a row. */
  let end = 16;
  const ends = columns.map((c) => (end += c.width));
  const value = picked && (picked.row[picked.column] ?? "");
  /** Puts the chosen cell away. What was pressed for it may go with it, so the table takes the focus. */
  const close = () => {
    setPicked(undefined);
    scroller.current!.focus({ preventScroll: true });
  };
  useKeys((e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !body.length) return;
    if (e.key === "Escape" && picked) return close(), true;
    // The chosen cell's text scrolls by them where it is cut short.
    if ((e.target as Element).matches(".cell > p[tabindex='0']")) return;
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    // With no cell chosen the arrows scroll.
    if (picked ? !step : e.key !== "Enter" || e.target !== scroller.current) return;
    const [down, right] = step ?? [0, 0];
    // Asked of the table itself: a key held down comes before the last one's scroll is in `view`.
    const { scrollTop: top, clientHeight: height } = scroller.current!;
    const at = picked ? body.indexOf(picked.row, Math.max(0, Math.floor(top / ROW))) : -1;
    // From the first row in sight, where none is chosen or the table was scrolled away from it. The names cover a row's height.
    const row = at < 0 || (at + 1) * ROW >= top + height ? Math.ceil(top / ROW) : at + down!;
    const last = (n: number, count: number) => Math.min(count - 1, Math.max(0, n));
    flushSync(() => {
      setView({ top, height, ends: selectionRows(scroller.current!) });
      setPicked({ row: body[last(row, body.length)]!, column: last((picked?.column ?? 0) + right!, columns.length) });
    });
    scroller.current!.querySelector("[data-picked]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    scroller.current!.focus({ preventScroll: true });
    return true;
  });
  return (
    <div className="table">
      <main ref={scroller} className="table-scroll" data-paper-most={printed * ROW + ABOVE} tabIndex={0} role="table" aria-label={name} aria-rowcount={body.length + 1} aria-colcount={columns.length} aria-keyshortcuts="Enter" style={{ "--wide": ends.at(-1) } as CSSProperties}>
        {/* Above the rows: the table's last child is them (onCopy), and an end that Alto cuts off doesn't take it. */}
        {paper && body.length > printed && (
          <p className="table-cut">
            Only the first {printed.toLocaleString()} of {body.length.toLocaleString()} rows are printed. Download the file for the rest.
          </p>
        )}
        {/* The paper's width isn't known here, so the stylesheet counts the columns that don't fit it at their smallest. The narrower the paper, the later the rule that says so. */}
        {paper && (
          <>
            <p className="table-cut is-wide" />
            <style>
              {ends
                .map((end, i) => {
                  const lost = columns.length - i;
                  const which = lost === 1 ? "The last column doesn't" : `The last ${lost} of ${columns.length} columns don't`;
                  return `@media print and (max-width: ${(end - 8) * SMALLEST}px) { .table-cut.is-wide { display: block } .table-cut.is-wide::after { content: "${which} fit. Download the file for the rest." } }`;
                })
                .reverse()
                .join("\n")}
            </style>
          </>
        )}
        <div className="table-head" role="row" style={grid}>
          {columns.map((c, i) => {
            const on = sort?.column === i ? sort : undefined;
            return (
              <div key={i} role="columnheader" aria-sort={on ? (on.down ? "descending" : "ascending") : "none"}>
                <button type="button" className={c.number ? "on-paper is-number" : "on-paper"} onClick={() => setSort(on?.down ? undefined : { column: i, down: !!on })}>
                  <span>{c.name || `Column ${i + 1}`}</span>
                  {on && <Icon name={on.down ? ArrowDown01Icon : ArrowUp01Icon} size={14} />}
                </button>
              </div>
            );
          })}
        </div>
        <div role="rowgroup" style={{ height: body.length * ROW, paddingTop: (drawn[0] ?? from) * ROW }}>
          {drawn.map((index, i) => (
            <div key={index} className="table-row" role="row" aria-rowindex={index + 2} style={{ ...grid, marginTop: i ? (index - drawn[i - 1]! - 1) * ROW : 0 }}>
              {columns.map((c, n) => (
                <div key={n} role="cell" className={c.number ? "is-number" : undefined} data-picked={(picked?.row === body[index] && picked.column === n) || undefined} onClick={() => setPicked({ row: body[index]!, column: n })}>
                  {body[index]![n]}
                </div>
              ))}
            </div>
          ))}
        </div>
      </main>
      {value ? (
        // The tip of the button in focus keeps the first Escape from useKeys.
        <div className="cell card" onKeyDown={(e) => e.key === "Escape" && close()}>
          <p ref={(p) => void (p && (p.tabIndex = p.scrollHeight > p.clientHeight ? 0 : -1))}>{value}</p>
          <CopyButton text={value} />
          <IconButton icon="close" label="Close" onClick={close} />
        </div>
      ) : (
        rows && (
          <Tools label="Table">
            <span className="fact">
              {body.length.toLocaleString()} {body.length === 1 ? "row" : "rows"}, {columns.length} {columns.length === 1 ? "column" : "columns"}
            </span>
            {!clean && <NotUtf8 />}
          </Tools>
        )
      )}
    </div>
  );
}
