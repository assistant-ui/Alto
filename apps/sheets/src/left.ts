// The text of a cell that was still open as the page was hidden, for as long as it isn't known that the file has it: a
// phone may end such a page, and somebody else may have written in the cell meanwhile. It is in this browser for the
// person alone (apps/shared/use-unsaved.ts), and the next page says it where the sheet doesn't. All windows see what is
// kept: each text goes by its page, which holds a lock for as long as it is there, and no other page touches it until then.
import { useEffect, useRef } from "react";
import { useUnsaved } from "../../shared/use-unsaved";
import { addrAfter, inputAfter, movesSince, type Cells, type Moves } from "../shared/sheet";

const PAGE = crypto.randomUUID();
const lockOf = (page: string) => `sheets:page:${page}`;
void navigator.locks.request(lockOf(PAGE), () => new Promise(() => {}));
/** Runs `then` once the page is gone, which it mostly is. */
const onceGone = (page: string, then: () => void) => void navigator.locks.request(lockOf(page), then);

/** `tell`: the cell and the text the page before this one left, which `sheet` doesn't say. */
export function useLeft(file: string, sheet: { cells: Cells; moves: Moves } | undefined, tell: (key: string, input: string) => void) {
  const unsaved = useUnsaved("sheets", file);
  /** What this page keeps there now. */
  const own = useRef<{ id: string }>(undefined);
  /** What was told, of pages that are gone. */
  const told = useRef(new Set<string>());
  const drop = (kept = own.current) => {
    if (!kept || own.current !== kept) return;
    unsaved.of(kept.id).keep(undefined);
    own.current = undefined;
  };
  const here = !!sheet;
  const latest = useRef(sheet);
  latest.current = sheet;
  useEffect(() => {
    if (!sheet) return;
    for (const id of unsaved.ids()) {
      const [page, at] = [id.split(" ")[0]!, id.split(" ").at(-1)!];
      if (page === PAGE) continue;
      onceGone(page, () => {
        const { cells, moves } = latest.current!;
        const words = unsaved.of(id).read();
        if (!words) return;
        // Rows moved since: its cell and its formula with them. Where they took it along, it is named as it was.
        const since = movesSince(moves, Number(words.from)) ?? [];
        const key = addrAfter(at, since);
        const input = inputAfter(words.text, since, at);
        if (key && (cells[key]?.input ?? "") === input) return unsaved.of(id).keep(undefined);
        told.current.add(id);
        tell(key ?? at, input);
      });
    }
  }, [unsaved, here]);
  return {
    /** Keeps the text of the cell that was `key` at `seen` row moves. Answers how to drop it, which does nothing once there is another. */
    keep(key: string, seen: number, input: string) {
      const id = `${PAGE} ${key}`;
      if (own.current?.id !== id) drop();
      const kept = (own.current = { id });
      unsaved.of(id).keep({ text: input, from: String(seen) });
      return () => drop(kept);
    },
    drop: () => drop(),
    /** The person has put away what was told. */
    forget() {
      for (const id of told.current) unsaved.of(id).keep(undefined);
      told.current.clear();
    },
  };
}
