// A table in a page: the kit's (EditTable). What it holds is the block's text (doc.ts's tableText), which main.tsx hands
// it and takes back whole at every change.
import { EditTable } from "alto-ui/kit";
import { useMemo } from "react";
import { MAX, tableText } from "../shared/doc";
import { rowsOf } from "./clip";

/**
 * `text`: the table's rows, as the page has them, with what this person typed in them at once: what a key is compared with
 * is always what is shown. `onWrite`: the rows as this person just made them; false where the page didn't take them. `onUndo`: the page's own Undo or Redo; whether it changed this table. `canEdit`: a viewer's table is only read.
 * `focus`: this person just made it, so the keyboard starts in its first cell. `onProblem`: a line for the person, about
 * why a change wasn't made. `onLeave`: Up or Down takes the keyboard back to the page.
 */
export function DocTable({ text, canEdit, focus, onWrite, onUndo, onLeave, onProblem }: { text: string; canEdit: boolean; focus?: boolean; onWrite: (text: string) => boolean; onUndo: (again: boolean) => boolean; onLeave: (up: boolean) => void; onProblem: (text: string) => void }) {
  const rows = useMemo(() => rowsOf(text), [text]);
  const change = (made: string[][]) => {
    const written = tableText(made);
    if (written.length > MAX.text) return onProblem(`A table holds at most ${MAX.text.toLocaleString("en-US")} characters.`), false;
    return onWrite(written);
  };
  return <EditTable label="Table" rows={rows} focus={focus} onChange={canEdit ? change : undefined} onUndo={canEdit ? onUndo : undefined} onLeave={canEdit ? onLeave : undefined} />;
}
