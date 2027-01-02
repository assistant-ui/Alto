// A table in a page: the kit's (EditTable). What it holds is the block's text (doc.ts's tableText), which main.tsx hands
// it and takes back whole at every change.
import { EditTable } from "alto-ui/kit";
import type { TableIds } from "alto-ui/tables";
import { memo, useMemo, useReducer } from "react";
import { MAX, tableText } from "../shared/doc";
import { rowsOf } from "./clip";
import type { Editor } from "./editor";

/**
 * `text`: the table's rows, as the page has them, with what this person typed in them at once: what a key is compared with
 * is always what is shown. `ids`: one for each row and column. `id`: its block, which `editor` writes, or not where the page doesn't take it. `canEdit`: a viewer's table is only read.
 * `focus`: this person just made it, so the keyboard starts in its first cell. `say`: a line for the person, about
 * why a change wasn't made. It is drawn again only as one of these changes: the page around it is at every key.
 */
export const DocTable = memo(function DocTable({ id, text, ids, editor, canEdit, focus, say }: { id: string; text: string; ids?: TableIds; editor: Editor | undefined; canEdit: boolean; focus?: boolean; say: (text: string, problem?: boolean) => void }) {
  const rows = useMemo(() => rowsOf(text), [text]);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const change = (made: string[][], ids: TableIds) => {
    const written = tableText(made);
    const fits = written.length <= MAX.text;
    if (!fits) say(`A table holds at most ${MAX.text.toLocaleString("en-US")} characters.`, true);
    const taken = fits && !!editor?.write(id, written, { ids });
    // Nothing of it changed then, but the cell still shows what was typed: drawn again, it has its words and its caret back.
    if (!taken) redraw();
    return taken;
  };
  return <EditTable label="Table" rows={rows} ids={ids} focus={focus} onChange={canEdit ? change : undefined} onUndo={canEdit ? (again) => !!editor?.undo(again, id) : undefined} onLeave={canEdit ? (up) => editor?.leave(id, up) : undefined} />;
});
