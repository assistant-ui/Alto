// A table to type in: small, and written by hand. From Pages.
import { Add01Icon, ArrowDown02Icon, ArrowLeft02Icon, ArrowRight02Icon, ArrowUp02Icon, Delete02Icon, InsertColumnLeftIcon, InsertColumnRightIcon, InsertRowDownIcon, InsertRowUpIcon, MoreHorizontalIcon, MoreVerticalIcon } from "@hugeicons/core-free-icons";
import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { TABLE } from "../files/file-rules";
import { commitFirst, composing, shortcutKey } from "../input/keys";
import { gapKey } from "../text/gap";
import { carriedSelection, lay } from "../text/lay";
import { stretch } from "../text/rebase";
import { acted, carriedIds, cellGap, cellIn, fillCell, idsFor, sameIds, tableOf, type CellGap, type Table, type TableIds } from "../text/tables";
import { cx } from "./cx";
import { Icon } from "./icons";
import { Item, Line, Menu } from "./menu";
import { Tip } from "./tip";
import "./edit-table.css";

type At = { r: number; c: number };

/** Whether the caret is in the cell's first line (`up`) or its last, wrapped ones too: a field tells no lines, so its words are laid out once more under it. */
function atEdge(field: HTMLTextAreaElement, up: boolean) {
  const under = document.createElement("div");
  under.textContent = `${field.value}\u200b`;
  field.parentElement!.append(under);
  const range = document.createRange();
  const line = (at: number) => {
    range.setStart(under.firstChild!, at);
    range.setEnd(under.firstChild!, at + 1);
    return range.getClientRects()[0]?.bottom;
  };
  const edge = line(field.selectionStart) === line(up ? 0 : field.value.length);
  under.remove();
  return edge;
}

/** `rows`: its cells, as many in each, the first row its headings. `ids`: one for each row and column, where more than one person changes them: a cell keeps its element, and with it its Undo and its open menu, wherever it goes. Without, they are told from what the cells say. Without `onChange` it is only read. The row and the column the keyboard is in have a grip, whose menu inserts, moves and deletes, and Tab past the last cell makes a row. `focus`: the keyboard starts in its first cell. `onChange` gets the rows and their ids, and answers false for rows it doesn't take. Someone else may change `rows` while the keyboard is in a cell: the caret stays in its words, also when their cell is somewhere else by then. `onUndo`: Undo, or with `again` Redo, is the page's own, which knows the rows and columns too; it answers whether it changed these rows, and the keyboard stays in them then. Without it, it is the browser's. `onLeave`: Up on the first line of the first row or Down on the last line of the last row leaves the table. */
export function EditTable({ label, rows, ids: given, focus, onChange, onUndo, onLeave }: { label: string; rows: string[][]; ids?: TableIds; focus?: boolean; onChange?: (rows: string[][], ids: TableIds) => void | boolean; onUndo?: (again: boolean) => boolean; onLeave?: (up: boolean) => void }) {
  const node = useRef<HTMLDivElement>(null);
  const wide = rows[0]!.length;
  /** The cell the keyboard goes to once the rows are drawn again. */
  const next = useRef<At | undefined>(undefined);
  const cell = ({ r, c }: At) => node.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${r}:${c}"]`);
  /** What the cell the keyboard is in shows, and where the caret is in it. */
  const shown = useRef({ words: "", from: 0, to: 0 });
  /** The table as last drawn or made here. */
  const last = useRef<Table>(undefined);
  /** A menu closes as its cell goes, or another is the first, which has the grips. */
  const ids = idsFor(rows, given) ?? (last.current ? (JSON.stringify(last.current.rows) === JSON.stringify(rows) ? last.current.ids : carriedIds(rows, last.current)) : tableOf(rows, undefined).ids);
  const table: Table = { rows, ids };
  last.current = table;
  const key = (r: number, c: number) => `${ids.rows[r]} ${ids.columns[c]}`;
  /** The cell a word is being composed in (Japanese, an accent), and what it shows until that is done. */
  const [composed, setComposed] = useState<{ key: string; words: string }>();
  const look = (field: HTMLTextAreaElement) => void (shown.current = { words: field.value, from: field.selectionStart, to: field.selectionEnd });
  /** The cell the keyboard is in, also as its field goes from the page with a row that somebody else took out. */
  const held = useRef<At | undefined>(undefined);
  /** Where that cell was, once it is gone, while the table itself has the keyboard. */
  const gap = useRef<CellGap | undefined>(undefined);
  /** The cell Tab came from, by the id of the row it made. */
  const tabFrom = useRef(new Map<string, { row: string; column: string }>());
  /** An Undo or Redo here is what changes the rows. */
  const undone = useRef<"undo" | "redo" | false>(false);
  /** The rows as last drawn, and their ids. */
  const drawn = useRef(table);
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = table;
    if (rows === was.rows && sameIds(ids, was.ids)) return;
    const mine = undone.current;
    undone.current = false;
    if (next.current) return;
    // Someone else put in, took out or moved a row or a column: the keyboard goes along with the cell it is in.
    if (!held.current) return;
    const to = cellIn(was.ids, ids, held.current);
    // Taken out itself: the cell in its place is another one, and nothing is typed into that unasked.
    if (!to && mine) {
      const row = was.ids.rows[held.current.r]!;
      let back = mine === "undo" && !held.current.c && !ids.rows.includes(row) ? tabFrom.current.get(row) : undefined;
      // One Undo may take out more than one such row.
      while (back && !ids.rows.includes(back.row)) back = tabFrom.current.get(back.row);
      if (back) {
        const r = ids.rows.indexOf(back.row);
        const c = ids.columns.indexOf(back.column);
        if (r >= 0 && c >= 0) return void cell({ r, c })?.focus({ preventScroll: true });
      }
      return void cell({ r: Math.min(held.current.r, rows.length - 1), c: Math.min(held.current.c, wide - 1) })?.focus({ preventScroll: true });
    }
    if (!to) {
      gap.current = cellGap(was.ids, ids, held.current);
      held.current = undefined;
      return node.current?.focus({ preventScroll: true });
    }
    const there = cell(to);
    if (!there) return;
    held.current = to;
    setAt((was) => was && to);
    if (there === document.activeElement && !mine) return;
    const { words, from, to: till } = shown.current;
    // Where an Undo changed the cell the keyboard is in, the caret goes after that.
    const end = mine && there.value !== words ? stretch(words, there.value).toB : undefined;
    there.focus({ preventScroll: true });
    there.setSelectionRange(...(end === undefined ? carriedSelection(words, there.value, from, till) : ([end, end] as const)));
    look(there);
    setComposed(undefined);
  });
  useLayoutEffect(() => {
    const field = document.activeElement;
    if (!(field instanceof HTMLTextAreaElement) || !node.current?.contains(field) || field.value === shown.current.words) return;
    const { words, from, to } = shown.current;
    field.setSelectionRange(...carriedSelection(words, field.value, from, to));
    look(field);
  });
  /** The cell the keyboard is in, whose row and column show their grips. */
  const [at, setAt] = useState<At>();
  useLayoutEffect(() => {
    if (focus) cell({ r: 0, c: 0 })?.focus({ preventScroll: true });
  }, [focus]);
  useLayoutEffect(() => {
    const to = next.current && cell(next.current);
    if (!to) return;
    next.current = undefined;
    to.focus({ preventScroll: true });
    to.setSelectionRange(to.value.length, to.value.length);
  });
  /** `to`: where the keyboard goes then. */
  const change = (made: Table, to?: At) => {
    const was = last.current;
    last.current = made;
    if (onChange?.(made.rows, made.ids) === false) last.current = was;
    else next.current = to;
  };
  /** The first words typed after that go in a row or column of their own, where it was. */
  const fillGap = (e: KeyboardEvent | ClipboardEvent) => {
    const does = gap.current && onChange && document.activeElement === node.current ? gapKey(e.nativeEvent) : undefined;
    if (!does) return;
    if (does === "nothing") return e.preventDefault();
    const to = fillCell(table, gap.current!);
    gap.current = undefined;
    // A field that gets the keyboard in the middle of a paste doesn't get what is pasted.
    if ("clipboardData" in e) {
      e.preventDefault();
      to.table.rows[to.r]![to.c] = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    }
    flushSync(() => change(to.table));
    cell(to)?.focus({ preventScroll: true });
    const end = to.table.rows[to.r]![to.c]!.length;
    cell(to)?.setSelectionRange(end, end);
  };
  const type = (r: number, c: number, field: HTMLTextAreaElement, how = "") => {
    // An Undo the browser started itself: what it wrote here goes, and the page's own is made instead.
    if (onUndo && !composed && how.startsWith("history")) return undo(how === "historyRedo");
    // Taken already. In Firefox the input event for the last of a composition comes only after its end.
    if (field.value === shown.current.words) return;
    // While a word is composed the cell may show less than it has by now.
    const words = lay(shown.current.words, field.value, rows[r]![c]!, true).text;
    if (composed) setComposed({ key: key(r, c), words: field.value });
    look(field);
    change({ ids, rows: rows.map((row, i) => (i === r ? row.map((was, j) => (j === c ? words : was)) : row)) });
  };
  const moved = <T,>(list: T[], from: number, to: number) => {
    const out = [...list];
    out.splice(to, 0, ...out.splice(from, 1));
    return out;
  };
  /** A change of the table's shape. */
  const act = (make: (rows: string[][]) => string[][], to: At) => change(acted(table, make), to);
  const addRow = (r: number, c = at?.c ?? 0) => rows.length < TABLE.rows && act((rows) => [...rows.slice(0, r), Array.from({ length: wide }, () => ""), ...rows.slice(r)], { r, c });
  const addColumn = (c: number) => wide < TABLE.columns && act((rows) => rows.map((row) => [...row.slice(0, c), "", ...row.slice(c)]), { r: at?.r ?? 0, c });
  const moveRow = (r: number, to: number) => act((rows) => moved(rows, r, to), { r: to, c: at?.c ?? 0 });
  const moveColumn = (c: number, to: number) => act((rows) => rows.map((row) => moved(row, c, to)), { r: at?.r ?? 0, c: to });
  const deleteRow = (r: number) => act((rows) => rows.filter((_, i) => i !== r), { r: Math.min(r, rows.length - 2), c: at?.c ?? 0 });
  const deleteColumn = (c: number) => act((rows) => rows.map((row) => row.filter((_, j) => j !== c)), { r: at?.r ?? 0, c: Math.min(c, wide - 2) });

  const undo = (again: boolean) => {
    undone.current = again ? "redo" : "undo";
    if (!onUndo?.(again)) undone.current = false;
  };

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>, r: number, c: number) {
    if (composing(e) || (e.key === "Tab" && commitFirst(e))) return;
    const field = e.currentTarget;
    const key = shortcutKey(e);
    if (onUndo && (e.metaKey || e.ctrlKey) && !e.altKey && (key === "z" || (key === "y" && !e.shiftKey))) {
      e.preventDefault();
      return undo(key === "y" || e.shiftKey);
    }
    const go = (to: At) => {
      e.preventDefault();
      const there = cell(to);
      there?.focus();
      there?.setSelectionRange(there.value.length, there.value.length);
    };
    // Tab goes from cell to cell, a row after another; past the last cell it makes a row. Up and down leave a cell at its first and last line.
    if (e.key === "Tab" && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const i = r * wide + c + (e.shiftKey ? -1 : 1);
      if (i < 0) return;
      if (i >= rows.length * wide) {
        if (!onChange) return;
        e.preventDefault();
        addRow(rows.length, 0);
        const row = last.current?.ids.rows[rows.length];
        if (onUndo && row) tabFrom.current.set(row, { row: ids.rows[r]!, column: ids.columns[c]! });
        return;
      }
      go({ r: Math.floor(i / wide), c: i % wide });
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || field.selectionStart !== field.selectionEnd) return;
      const up = e.key === "ArrowUp";
      if (!atEdge(field, up)) return;
      const row = r + (up ? -1 : 1);
      if ((rows[row] || onLeave) && commitFirst(e)) return;
      if (rows[row]) go({ r: row, c });
      else if (onLeave) {
        e.preventDefault();
        onLeave(up);
      }
    }
  }

  const grip = (kind: "column" | "row", i: number) => {
    const column = kind === "column";
    const count = column ? wide : rows.length;
    const most = column ? TABLE.columns : TABLE.rows;
    return (
      <span className={cx("cells-handle", `cells-handle-${kind}`, (column ? at?.c : at?.r) === i && "is-shown")}>
        <Menu
          label={column ? "Column menu" : "Row menu"}
          width={196}
          trigger={
            <button type="button" className="cells-grip" aria-label={`${column ? "Column" : "Row"} ${i + 1} menu`}>
              <Icon name={column ? MoreHorizontalIcon : MoreVerticalIcon} size={12} />
            </button>
          }
        >
          <Item icon={column ? InsertColumnLeftIcon : InsertRowUpIcon} disabled={count >= most} onSelect={() => void (column ? addColumn(i) : addRow(i))}>
            {column ? "Insert column left" : "Insert row above"}
          </Item>
          <Item icon={column ? InsertColumnRightIcon : InsertRowDownIcon} disabled={count >= most} onSelect={() => void (column ? addColumn(i + 1) : addRow(i + 1))}>
            {column ? "Insert column right" : "Insert row below"}
          </Item>
          <Item icon={column ? ArrowLeft02Icon : ArrowUp02Icon} disabled={i === 0} onSelect={() => (column ? moveColumn(i, i - 1) : moveRow(i, i - 1))}>
            {column ? "Move column left" : "Move row up"}
          </Item>
          <Item icon={column ? ArrowRight02Icon : ArrowDown02Icon} disabled={i === count - 1} onSelect={() => (column ? moveColumn(i, i + 1) : moveRow(i, i + 1))}>
            {column ? "Move column right" : "Move row down"}
          </Item>
          <Line />
          <Item icon={Delete02Icon} danger disabled={count === 1} onSelect={() => (column ? deleteColumn(i) : deleteRow(i))}>
            {column ? "Delete column" : "Delete row"}
          </Item>
        </Menu>
      </span>
    );
  };

  return (
    <div
      ref={node}
      className="cells"
      role="group"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={fillGap}
      onPaste={fillGap}
      // The grips go when the keyboard leaves the table, but not while it is in one of their menus.
      onBlur={(e) => {
        if (e.target === node.current) gap.current = undefined;
        const to = e.relatedTarget as Element | null;
        if (!to || !(e.currentTarget.contains(to) || to.closest(".menu"))) setAt(undefined);
      }}
    >
      <div className="cells-scroll">
        {/* Every column keeps 96px at least: a table too wide for its page scrolls sideways. */}
        <table className="cells-grid" style={{ minWidth: wide * 96 }}>
          <tbody>
            {rows.map((row, r) => (
              <tr key={ids.rows[r]} className="cells-row">
                {row.map((words, c) => {
                  return (
                    // No th: a row that comes to be the first would lose its cells' elements.
                    <td key={ids.columns[c]} role={r ? undefined : "columnheader"} className={cx("cells-cell", !r && "is-header")}>
                      {onChange && !r && grip("column", c)}
                      {onChange && !c && grip("row", r)}
                      {/* The field is as high as its words: they are written again under it, unseen, and it takes the room they do. */}
                      <div className="cells-text" data-words={`${words}\u200b`}>
                        <textarea rows={1} data-cell={`${r}:${c}`} aria-label={`Row ${r + 1}, column ${c + 1}`} value={composed?.key === key(r, c) ? composed.words : words} readOnly={!onChange} spellCheck onFocus={(e) => (look(e.currentTarget), setAt((held.current = { r, c })))} onSelect={(e) => look(e.currentTarget)} onCompositionStart={(e) => setComposed({ key: key(r, c), words: e.currentTarget.value })} onCompositionEnd={(e) => (type(r, c, e.currentTarget), setComposed(undefined))} onBlur={() => (setComposed(undefined), (held.current = undefined))} onChange={(e) => type(r, c, e.currentTarget, (e.nativeEvent as InputEvent).inputType)} onKeyDown={(e) => onKeyDown(e, r, c)} />
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {onChange && (
          <Tip label="Add a column" side="top">
            <button type="button" className="cells-add cells-add-column" aria-label="Add a column" aria-disabled={wide >= TABLE.columns || undefined} onClick={() => void addColumn(wide)}>
              <Icon name={Add01Icon} size={12} />
            </button>
          </Tip>
        )}
      </div>
      {onChange && (
        <Tip label="Add a row">
          <button type="button" className="cells-add cells-add-row" aria-label="Add a row" aria-disabled={rows.length >= TABLE.rows || undefined} onClick={() => void addRow(rows.length)}>
            <Icon name={Add01Icon} size={12} />
          </button>
        </Tip>
      )}
    </div>
  );
}
