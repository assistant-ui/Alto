import { useRef } from "react";
import { rowOrigins } from "../text/row-origins";

/**
 * A key for each row of a list whose things have no ids (row-origins.ts, which has `same`, `alike` and `appended`), by its place: a field
 * keeps its caret, and what is typed in it its thing, as others add, move or remove some. A row that can't be told from
 * another is drawn anew, so nothing typed goes into another thing.
 */
export function useRowKeys<T>(rows: readonly T[], same: (a: T, b: T) => boolean, alike?: (a: T, b: T) => boolean, appended?: boolean): readonly number[] {
  const last = useRef({ rows: [] as readonly T[], keys: [] as number[] });
  const next = useRef(0);
  const { rows: was, keys } = last.current;
  if (was !== rows) last.current = { rows, keys: rowOrigins(was, rows, same, alike, appended).map((i) => (i === undefined ? next.current++ : keys[i]!)) };
  return last.current.keys;
}
