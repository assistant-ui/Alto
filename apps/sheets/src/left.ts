// The text of a cell that was still open as the page was hidden, for as long as it isn't known that the file has it: a
// phone may end such a page, and somebody else may have written in the cell meanwhile. It is in this browser for the
// person alone (apps/shared/use-unsaved.ts), and the next page says it where the sheet doesn't.
import { useEffect, useRef } from "react";
import { useUnsaved } from "../../shared/use-unsaved";
import { addrAfter, inputAfter, movesSince, type Cells, type Moves } from "../shared/sheet";

/** `tell`: the cell and the text the page before this one left, which `sheet` doesn't say. */
export function useLeft(file: string, sheet: { cells: Cells; moves: Moves } | undefined, tell: (key: string, input: string) => void) {
  const unsaved = useUnsaved("sheets", file);
  /** What this page keeps there now, by its cell. */
  const own = useRef<{ key: string }>(undefined);
  const drop = (kept = own.current) => {
    if (!kept || own.current !== kept) return;
    unsaved.of(kept.key).keep(undefined);
    own.current = undefined;
  };
  const here = !!sheet;
  useEffect(() => {
    if (!sheet) return;
    for (const id of unsaved.ids()) {
      const words = id === own.current?.key ? undefined : unsaved.of(id).read();
      if (!words) continue;
      // Rows moved since: its cell and its formula with them. Where they took it along, it is named as it was.
      const since = movesSince(sheet.moves, Number(words.from)) ?? [];
      const key = addrAfter(id, since);
      const input = inputAfter(words.text, since, id);
      if (key && (sheet.cells[key]?.input ?? "") === input) unsaved.of(id).keep(undefined);
      else tell(key ?? id, input);
    }
  }, [unsaved, here]);
  return {
    /** Keeps the text of the cell that was `key` at `seen` row moves. Answers how to drop it, which does nothing once there is another. */
    keep(key: string, seen: number, input: string) {
      if (own.current?.key !== key) drop();
      const kept = (own.current = { key });
      unsaved.of(key).keep({ text: input, from: String(seen) });
      return () => drop(kept);
    },
    drop: () => drop(),
    /** The person has put away what was told. */
    forget() {
      for (const id of unsaved.ids()) if (id !== own.current?.key) unsaved.of(id).keep(undefined);
    },
  };
}
