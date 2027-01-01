// Which row and column of a table is which, as rows and columns come, go and move (alto-ui/table-ids): their keys, so that a
// cell keeps its element. Its Undo, its caret and its open menu belong to that element: in another cell's, Undo would write
// its words there, and Delete take that one out.
import { useState } from "react";
import { movedCell } from "./lay-blocks";

/** An id for each row and each column, in their order. */
type Ids = { rows: number[]; columns: number[] };
export type TableIds = { of: string[][]; now: Ids; next: { of: string; now: Ids } | null };

let made = 0;
/** An id nothing else on the page has. */
export const newId = () => ++made;
const columnsOf = (rows: string[][]) => (rows[0] ?? []).map((_, c) => rows.map((row) => row[c]!));
const lines = (rows: string[][]) => rows.map((row) => JSON.stringify(row));

export const freshIds = (rows: string[][]): Ids => ({ rows: rows.map(newId), columns: (rows[0] ?? []).map(newId) });

/** The ids after a change of the table's shape made here. `act` makes that change to any table of the same shape. */
function actedIds(ids: Ids, act: (rows: string[][]) => string[][]): Ids {
  const now = act(ids.rows.map((r) => ids.columns.map((c) => `${r} ${c}`)));
  const from = (cells: string[], i: 0 | 1) => Number(cells.find(Boolean)?.split(" ")[i]) || newId();
  return { rows: now.map((row) => from(row, 0)), columns: columnsOf(now).map((column) => from(column, 1)) };
}

/** Keep the cell keys through a menu action. */
export function actedRows(table: TableIds, act: (rows: string[][]) => string[][]): string[][] {
  const { of: rows } = table;
  const next = act(rows);
  const grid = JSON.stringify(next);
  // Two rows that read the same changed places: the page hears of no change, so neither do the ids.
  if (grid === JSON.stringify(rows)) return next;
  table.next = { of: grid, now: actedIds(table.now, act) };
  return next;
}

/** Each of `now` with the id it had, where it can be no other: it reads as before, and nothing else does. */
function kept(was: string[], now: string[], ids: number[]): number[] {
  const at = (all: string[], line: string) => (all.indexOf(line) === all.lastIndexOf(line) ? all.indexOf(line) : -1);
  return now.map((line) => (at(now, line) >= 0 ? ids[at(was, line)] : undefined) ?? newId());
}

/**
 * The ids once the table `was` is `now`, by somebody else's change. Only the texts tell what went where: a row or column
 * that can't be told gets a new id, and what was typed in it can't be undone there any more. Either table may be empty.
 */
export function carriedIds(was: string[][], now: string[][], ids: Ids): Ids {
  const [rows, columns] = [[lines(was), lines(now)], [lines(columnsOf(was)), lines(columnsOf(now))]] as const;
  const [tall, wide] = [was.length === now.length, was[0]?.length === now[0]?.length];
  const byRow = () => ({ rows: kept(...rows, ids.rows), columns: ids.columns });
  const byColumn = () => ({ rows: ids.rows, columns: kept(...columns, ids.columns) });
  const told = () => ({ rows: kept(...rows, ids.rows), columns: kept(...columns, ids.columns) });
  if (!tall || !wide) return wide ? byRow() : tall ? byColumn() : told();
  const cells = now.flat();
  // Words changed in one cell: nothing moves without two that change.
  if (was.flat().filter((cell, i) => cell !== cells[i]).length < 2) return ids;
  const swapped = ([a, b]: readonly [string[], string[]]) => [...a].sort().join() === [...b].sort().join();
  if (swapped(rows)) return byRow();
  if (swapped(columns)) return byColumn();
  const stays = (r: number, c: number) => {
    const to = movedCell(was, now, { r, c });
    return to?.r === r && to.c === c;
  };
  return was.every((_, r) => stays(r, 0)) && was[0]!.every((_, c) => stays(0, c)) ? ids : told();
}

/** The ids of `rows` as they are drawn now. */
export function useTableIds(rows: string[][]): TableIds {
  const [ids] = useState<TableIds>(() => ({ of: rows, now: freshIds(rows), next: null }));
  const grid = JSON.stringify(rows);
  if (JSON.stringify(ids.of) !== grid) {
    ids.now = ids.next?.of === grid ? ids.next.now : carriedIds(ids.of, rows, ids.now);
    ids.next = null;
    ids.of = rows;
  }
  return ids;
}
