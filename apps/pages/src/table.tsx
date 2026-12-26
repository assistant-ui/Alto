// A table in a page, after Base's DocTable: rows of cells to type in, the first row its headings. The row and the
// column the keyboard is in each have a grip, with a menu that inserts, moves and deletes; a bar at the table's right
// adds a column, and one under it a row. What it holds is the block's text (doc.ts's tableText), which main.tsx hands
// it and takes back whole at every change.
import { Add01Icon, ArrowDown02Icon, ArrowLeft02Icon, ArrowRight02Icon, ArrowUp02Icon, Delete02Icon, InsertColumnLeftIcon, InsertColumnRightIcon, InsertRowDownIcon, InsertRowUpIcon, MoreHorizontalIcon, MoreVerticalIcon } from "@hugeicons/core-free-icons";
import { commitFirst, composing } from "alto-ui/keys";
import { cx, Icon, Item, Line, Menu, Tip } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { MAX, TABLE, tableText } from "../backend/src/doc";
import { rowsOf } from "./clip";
import "./table.css";

type At = { r: number; c: number };

/**
 * `text`: the table's rows, as the file has them. `onWrite`: the rows as this person just made them. `canEdit`: a
 * viewer's table is only read. `focus`: this person just made it, so the keyboard starts in its first cell.
 * `onProblem`: a line for the person, about why a change wasn't made.
 */
export function DocTable({ text, canEdit, focus, onWrite, onProblem }: { text: string; canEdit: boolean; focus?: boolean; onWrite: (text: string) => void; onProblem: (text: string) => void }) {
  // What is shown is this person's own, the moment they type it; what someone else changed meanwhile replaces it.
  const [rows, setRows] = useState(() => rowsOf(text));
  const mine = useRef(text);
  useEffect(() => {
    if (text === mine.current) return;
    mine.current = text;
    setRows(rowsOf(text));
  }, [text]);
  const node = useRef<HTMLDivElement>(null);
  /** The cell the keyboard is in, whose row and column show their grips. */
  const [at, setAt] = useState<At>();
  /** The cell the keyboard goes to once the rows are drawn again. */
  const next = useRef<At | undefined>(undefined);
  const cell = ({ r, c }: At) => node.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${r}:${c}"]`);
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
  const wide = rows[0]!.length;
  /** Makes these the table's rows. `to`: where the keyboard goes then. */
  const change = (made: string[][], to?: At) => {
    const written = tableText(made);
    if (written.length > MAX.text) return onProblem(`A table holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
    next.current = to;
    mine.current = written;
    setRows(made);
    onWrite(written);
  };
  const type = (r: number, c: number, words: string) => change(rows.map((row, i) => (i === r ? row.map((was, j) => (j === c ? words : was)) : row)));
  const moved = <T,>(list: T[], from: number, to: number) => {
    const out = [...list];
    out.splice(to, 0, ...out.splice(from, 1));
    return out;
  };
  const addRow = (r: number) => rows.length < TABLE.rows && change([...rows.slice(0, r), Array.from({ length: wide }, () => ""), ...rows.slice(r)], { r, c: at?.c ?? 0 });
  const addColumn = (c: number) => wide < TABLE.columns && change(rows.map((row) => [...row.slice(0, c), "", ...row.slice(c)]), { r: at?.r ?? 0, c });
  const moveRow = (r: number, to: number) => change(moved(rows, r, to), { r: to, c: at?.c ?? 0 });
  const moveColumn = (c: number, to: number) => change(rows.map((row) => moved(row, c, to)), { r: at?.r ?? 0, c: to });
  const deleteRow = (r: number) => change(rows.filter((_, i) => i !== r), { r: Math.min(r, rows.length - 2), c: at?.c ?? 0 });
  const deleteColumn = (c: number) => change(rows.map((row) => row.filter((_, j) => j !== c)), { r: at?.r ?? 0, c: Math.min(c, wide - 2) });

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>, r: number, c: number) {
    if (composing(e) || (e.key === "Tab" && commitFirst(e))) return;
    const field = e.currentTarget;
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
      if (i >= rows.length * wide) return canEdit ? (e.preventDefault(), void addRow(rows.length)) : undefined;
      go({ r: Math.floor(i / wide), c: i % wide });
    } else if (e.key === "ArrowUp" && r > 0 && !field.value.slice(0, field.selectionStart).includes("\n") && field.selectionStart === field.selectionEnd) go({ r: r - 1, c });
    else if (e.key === "ArrowDown" && r < rows.length - 1 && !field.value.slice(field.selectionEnd).includes("\n") && field.selectionStart === field.selectionEnd) go({ r: r + 1, c });
  }

  const grip = (kind: "column" | "row", i: number) => {
    const column = kind === "column";
    const count = column ? wide : rows.length;
    const most = column ? TABLE.columns : TABLE.rows;
    return (
      <span className={cx("doc-table-handle", `doc-table-handle-${kind}`, (column ? at?.c : at?.r) === i && "is-shown")}>
        <Menu
          label={column ? "Column menu" : "Row menu"}
          width={196}
          trigger={
            <button type="button" className="doc-table-grip" aria-label={`${column ? "Column" : "Row"} ${i + 1} menu`}>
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
      className="doc-table"
      // The grips go when the keyboard leaves the table, but not while it is in one of their menus.
      onBlur={(e) => {
        const to = e.relatedTarget as Element | null;
        if (!to || !(e.currentTarget.contains(to) || to.closest(".menu"))) setAt(undefined);
      }}
    >
      <div className="doc-table-scroll">
        {/* Every column keeps 96px at least: a table too wide for its page scrolls sideways. */}
        <table className="doc-table-grid" style={{ minWidth: wide * 96 }}>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className="doc-table-row">
                {row.map((words, c) => {
                  const Cell = r ? "td" : "th";
                  return (
                    <Cell key={c} scope={r ? undefined : "col"} className={cx("doc-table-cell", !r && "is-header")}>
                      {canEdit && !r && grip("column", c)}
                      {canEdit && !c && grip("row", r)}
                      {/* The field is as high as its words: they are written again under it, unseen, and it takes the room they do. */}
                      <div className="doc-table-text" data-words={`${words}\u200b`}>
                        <textarea rows={1} data-cell={`${r}:${c}`} aria-label={`Row ${r + 1}, column ${c + 1}`} value={words} readOnly={!canEdit} spellCheck onFocus={() => setAt({ r, c })} onChange={(e) => type(r, c, e.target.value)} onKeyDown={(e) => onKeyDown(e, r, c)} />
                      </div>
                    </Cell>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {canEdit && (
          <Tip label="Add a column" side="top">
            <button type="button" className="doc-table-add doc-table-add-column" aria-label="Add a column" aria-disabled={wide >= TABLE.columns || undefined} onClick={() => void addColumn(wide)}>
              <Icon name={Add01Icon} size={12} />
            </button>
          </Tip>
        )}
      </div>
      {canEdit && (
        <Tip label="Add a row">
          <button type="button" className="doc-table-add doc-table-add-row" aria-label="Add a row" aria-disabled={rows.length >= TABLE.rows || undefined} onClick={() => void addRow(rows.length)}>
            <Icon name={Add01Icon} size={12} />
          </button>
        </Tip>
      )}
    </div>
  );
}
