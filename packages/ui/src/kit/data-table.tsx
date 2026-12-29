import { ArrowDown02Icon, ArrowUp02Icon } from "@hugeicons/core-free-icons";
import { useState, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import "./data-table.css";

/** `cell`: what a row has there, a dash without it. `by`: what the column sorts by. `quiet`: in gray. `faded`: a row whose cell no longer counts. */
export type TableColumn<Row> = { name: string; cell: (row: Row) => ReactNode; by?: (row: Row) => string | number; quiet?: boolean; faded?: (row: Row) => boolean };

/** Things of one kind to read across, with no lines between them. The first column names each one, with its `icon` or logo. A press on a heading sorts by it. On a phone the names stay as the rest goes sideways. */
export function DataTable<Row extends { id: string }>({ label, columns, rows, icon, onOpen }: { label: string; columns: TableColumn<Row>[]; rows: Row[]; icon?: (row: Row) => AnyIcon; onOpen?: (row: Row) => void }) {
  const [sort, setSort] = useState<{ name: string; down: boolean }>();
  const by = columns.find((column) => column.name === sort?.name)?.by;
  const sorted = by ? [...rows].sort((a, b) => ((by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0) * (sort!.down ? -1 : 1))) : rows;
  // Up, down, then as they came.
  const press = (name: string) => setSort(sort?.name !== name ? { name, down: false } : sort.down ? undefined : { name, down: true });
  return (
    <div className="data-table">
      <table aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => {
              const on = sort?.name === column.name;
              return (
                <th key={column.name} scope="col" aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined}>
                  {column.by ? (
                    <button type="button" onClick={() => press(column.name)}>
                      {column.name}
                      <Icon name={on && sort.down ? ArrowDown02Icon : ArrowUp02Icon} size={12} />
                    </button>
                  ) : (
                    column.name
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr key={row.id}>
              {columns.map((column, i) => {
                const cell = column.cell(row) ?? "—";
                if (i)
                  return (
                    <td key={column.name} className={cx(column.quiet && "is-quiet", column.faded?.(row) && "is-faded")}>
                      {cell}
                    </td>
                  );
                const name = (
                  <>
                    {icon && <Icon name={icon(row)} size={16} />}
                    <span>{cell}</span>
                  </>
                );
                return (
                  <th key={column.name} scope="row">
                    {onOpen ? (
                      <button type="button" onClick={() => onOpen(row)}>
                        {name}
                      </button>
                    ) : (
                      <span>{name}</span>
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
