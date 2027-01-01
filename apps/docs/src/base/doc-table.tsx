import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { gapKey } from 'alto-ui/gap';
import { carried } from 'alto-ui/lay';
import { acted, cellGap, cellIn, fillCell, tableOf, type CellGap, type TableIds } from 'alto-ui/tables';
import { DropdownItem, DropdownMenu } from './dropdown-menu';
import { Icon, type IconName } from './icon';
import { MenuSeparator } from './menu';
import { cx } from './shared/cx';
import { DocEditable } from './shared/doc-editable';
import { useControlled } from './shared/use-controlled';

/** What a row or column menu can do. */
export type DocTableAction = 'row-above' | 'row-below' | 'row-up' | 'row-down' | 'row-delete' | 'column-left' | 'column-right' | 'column-move-left' | 'column-move-right' | 'column-delete';

/** A full grid from any rows: every row as wide as the widest, at least one cell. */
export function normalizeDocRows(rows: readonly (readonly string[])[]): string[][] {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const grid = rows.map((row) => Array.from({ length: width }, (_, c) => row[c] ?? ''));
  return grid.length > 0 ? grid : [Array.from({ length: width }, () => '')];
}

const swap = <T,>(list: T[], a: number, b: number) => {
  const next = [...list];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
};

/** The grid after one menu action at row or column `index`. */
export function applyDocTableAction(rows: string[][], action: DocTableAction, index: number): string[][] {
  const width = rows[0]?.length ?? 1;
  const blank = () => Array.from({ length: width }, () => '');
  switch (action) {
    case 'row-above':
      return [...rows.slice(0, index), blank(), ...rows.slice(index)];
    case 'row-below':
      return [...rows.slice(0, index + 1), blank(), ...rows.slice(index + 1)];
    case 'row-up':
      return index > 0 ? swap(rows, index, index - 1) : rows;
    case 'row-down':
      return index < rows.length - 1 ? swap(rows, index, index + 1) : rows;
    case 'row-delete':
      return rows.length > 1 ? rows.filter((_, r) => r !== index) : rows;
    case 'column-left':
      return rows.map((row) => [...row.slice(0, index), '', ...row.slice(index)]);
    case 'column-right':
      return rows.map((row) => [...row.slice(0, index + 1), '', ...row.slice(index + 1)]);
    case 'column-move-left':
      return index > 0 ? rows.map((row) => swap(row, index, index - 1)) : rows;
    case 'column-move-right':
      return index < width - 1 ? rows.map((row) => swap(row, index, index + 1)) : rows;
    case 'column-delete':
      return width > 1 ? rows.map((row) => row.filter((_, c) => c !== index)) : rows;
  }
}

const ROW_MENU: readonly { action: DocTableAction; label: string; icon: IconName }[] = [
  { action: 'row-above', label: 'Insert row above', icon: 'insert-row-up' },
  { action: 'row-below', label: 'Insert row below', icon: 'insert-row-down' },
  { action: 'row-up', label: 'Move row up', icon: 'arrow-up-02' },
  { action: 'row-down', label: 'Move row down', icon: 'arrow-down-02' },
];

const COLUMN_MENU: readonly { action: DocTableAction; label: string; icon: IconName }[] = [
  { action: 'column-left', label: 'Insert column left', icon: 'insert-column-left' },
  { action: 'column-right', label: 'Insert column right', icon: 'insert-column-right' },
  { action: 'column-move-left', label: 'Move column left', icon: 'arrow-left-02' },
  { action: 'column-move-right', label: 'Move column right', icon: 'arrow-right-02' },
];

export interface DocTableProps {
  /** Names it among the page's tables. */
  id: string;
  /** The cells, row by row, as plain text. Pass it with onChange to own them yourself. */
  value?: string[][];
  /** An id for each row and column, by which a cell keeps its element, and with it its Undo, wherever it goes. */
  ids?: TableIds;
  /** The cells at first, when uncontrolled. Default: a 3 by 3 grid of empty cells. */
  defaultValue?: string[][];
  /** Called with the whole grid and its ids after a cell is edited or a row or column is added, moved or deleted. */
  onChange?: (rows: string[][], ids: TableIds) => void;
  /** Sets the first row as the header row. Default true. */
  header?: boolean;
  /** Stops editing and hides the row and column controls. */
  readOnly?: boolean;
  /** Shows the bars that add a row at the bottom and a column at the end. Default true. */
  showAdd?: boolean;
  /** Accessible name of the table. */
  label?: string;
  /** Extra class names for the wrapper. */
  className?: string;
}

const EMPTY: string[][] = Array.from({ length: 3 }, () => ['', '', '']);

const cellAt = (root: HTMLElement | null, { r, c }: { r: number; c: number }) => root?.querySelectorAll('tr')[r]?.querySelectorAll<HTMLElement>('.os-doc-table-text')[c];
/** The cell the keyboard is in, its words, and how many of them come before the caret. */
function heldCell(root: HTMLElement | null) {
  const cell = document.activeElement?.closest<HTMLElement>('.os-doc-table-text');
  const selection = window.getSelection();
  if (!root || !cell || !root.contains(cell) || !selection?.focusNode || !cell.contains(selection.focusNode)) return null;
  const row = cell.closest('tr')!;
  const before = document.createRange();
  before.selectNodeContents(cell);
  before.setEnd(selection.focusNode, selection.focusOffset);
  return { r: [...root.querySelectorAll('tr')].indexOf(row), c: [...row.querySelectorAll('.os-doc-table-text')].indexOf(cell), at: before.toString().length, words: cell.textContent ?? '' };
}

/** The table block of a document: hairlines, a muted header row, and cells edited in place as plain text. The row
    under the pointer or caret shows a handle at its start and the column one at its top; each opens a menu to insert,
    move or delete. Bars along the bottom and the end add a row or a column. The menus are Base's DropdownMenu. */
export function DocTable({ id, value, ids, defaultValue = EMPTY, onChange, header = true, readOnly, showAdd = true, label = 'Table', className }: DocTableProps) {
  const [raw, setTable] = useControlled<{ rows: string[][]; ids?: TableIds }>(value && { rows: value, ids }, { rows: defaultValue }, (to) => onChange?.(to.rows, to.ids!));
  const table = tableOf(normalizeDocRows(raw.rows), raw.ids);
  const { rows, ids: now } = table;
  const width = rows[0].length;
  const [at, setAt] = useState<{ r: number; c: number } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);

  const setCell = (r: number, c: number, text: string) => setTable({ ids: now, rows: rows.map((row, i) => (i === r ? row.map((cell, j) => (j === c ? text : cell)) : row)) });
  const run = (action: DocTableAction, index: number) => setTable(acted(table, (cells) => applyDocTableAction(cells, action, index)));
  /* A menu is its row's or column's, whatever its number is now. It closes with the one somebody else took out. */
  if (menu !== null && !now.rows.includes(menu) && !now.columns.includes(menu)) setMenu(null);

  /* Someone else put in, took out or moved a row or a column: the keyboard goes along with the cell it is in. Looked at before this draw. */
  const root = useRef<HTMLDivElement>(null);
  const drawn = useRef(now);
  const held = heldCell(root.current);
  const gap = useRef<CellGap>(undefined);
  /* A row or column of their own takes the first words typed after somebody took the one with the caret out, where it was. */
  const fillGap = (event: KeyboardEvent | ClipboardEvent) => {
    const does = gap.current && !readOnly && document.activeElement === root.current ? gapKey(event.nativeEvent) : undefined;
    if (!does) return;
    if (does === 'nothing') return event.preventDefault();
    const to = fillCell(table, gap.current!);
    gap.current = undefined;
    flushSync(() => setTable(to.table));
    const cell = cellAt(root.current, to);
    cell?.focus({ preventScroll: true });
    if (cell) window.getSelection()?.collapse(cell, 0);
  };
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = now;
    if (!held) return;
    const to = cellIn(was, now, held);
    const cell = to && cellAt(root.current, to);
    if (cell && cell === document.activeElement) return;
    /* Taken out itself: the cell in its place is another one, and nothing is typed into that unasked. The table has the keyboard until words come in. */
    if (!cell) {
      gap.current = cellGap(was, now, held);
      return root.current?.focus({ preventScroll: true });
    }
    cell.focus({ preventScroll: true });
    window.getSelection()?.collapse(cell.firstChild ?? cell, carried(held.words, cell.textContent ?? '', held.at));
  });

  const handle = (axis: 'row' | 'column', index: number) => {
    const id = (axis === 'row' ? now.rows : now.columns)[index]!;
    const items = axis === 'row' ? ROW_MENU : COLUMN_MENU;
    const count = axis === 'row' ? rows.length : width;
    const shown = menu === id || (menu == null && at != null && (axis === 'row' ? at.r : at.c) === index);
    return (
      <span className={cx('os-doc-table-handle', `os-doc-table-handle-${axis}`, shown && 'is-shown')} contentEditable={false}>
        <DropdownMenu
          label={axis === 'row' ? 'Row menu' : 'Column menu'}
          width={208}
          side={axis === 'row' ? 'right' : 'bottom'}
          open={menu === id}
          onOpenChange={(open) => setMenu(open ? id : null)}
          trigger={
            <button type="button" className="os-doc-table-grip" aria-label={axis === 'row' ? `Row ${index + 1} menu` : `Column ${index + 1} menu`}>
              <Icon name={axis === 'row' ? 'more-vertical' : 'more-horizontal'} size={12} strokeWidth={2} />
            </button>
          }
        >
          {items.map((item) => (
            <DropdownItem
              key={item.action}
              icon={item.icon}
              disabled={((item.action === 'row-up' || item.action === 'column-move-left') && index === 0) || ((item.action === 'row-down' || item.action === 'column-move-right') && index === count - 1)}
              onSelect={() => run(item.action, index)}
            >
              {item.label}
            </DropdownItem>
          ))}
          <MenuSeparator />
          <DropdownItem icon="delete-02" danger disabled={count < 2} onSelect={() => run(axis === 'row' ? 'row-delete' : 'column-delete', index)}>
            {axis === 'row' ? 'Delete row' : 'Delete column'}
          </DropdownItem>
        </DropdownMenu>
      </span>
    );
  };

  return (
    <div ref={root} tabIndex={-1} data-doc-table={id} className={cx('os-doc-table', readOnly && 'is-readonly', className)} onKeyDown={fillGap} onPaste={fillGap} onBlur={(event) => event.target === root.current && (gap.current = undefined)} onPointerLeave={() => setAt(null)}>
      <div className="os-doc-table-scroll">
        <table className="os-doc-table-grid" aria-label={label}>
          <tbody>
            {rows.map((row, r) => (
              <tr key={now.rows[r]} className="os-doc-table-row">
                {row.map((cell, c) => {
                  const heading = header && r === 0;
                  return (
                    <td key={now.columns[c]} role={heading ? 'columnheader' : undefined} className={cx('os-doc-table-cell', heading && 'is-header')} onPointerEnter={() => setAt({ r, c })} onFocus={() => setAt({ r, c })}>
                      {!readOnly && r === 0 ? handle('column', c) : null}
                      {!readOnly && c === 0 ? handle('row', r) : null}
                      <DocEditable name={`$${id} ${now.rows[r]} ${now.columns[c]}`} className="os-doc-table-text" value={cell} readOnly={readOnly} label={`Row ${r + 1}, column ${c + 1}`} onChange={(text) => setCell(r, c, text)} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!readOnly && showAdd ? (
          <button type="button" className="os-doc-table-add os-doc-table-add-column" aria-label="Add a column" title="Add a column" onClick={() => run('column-right', width - 1)}>
            <Icon name="add-01" size={14} />
          </button>
        ) : null}
      </div>
      {!readOnly && showAdd ? (
        <button type="button" className="os-doc-table-add os-doc-table-add-row" aria-label="Add a row" title="Add a row" onClick={() => run('row-below', rows.length - 1)}>
          <Icon name="add-01" size={14} />
        </button>
      ) : null}
    </div>
  );
}
