// A Docs file's document, for both sides: the file keeps it (host.ts) and the page lays its own edits over it until the
// file has them (src/main.tsx). A document is a title and blocks in an order. Every change is an Edit, which names
// blocks by id: two people's edits to different blocks both stay, and on one block the last one wins.

export const TYPES = ["paragraph", "h1", "h2", "h3", "check", "bullet", "numbered", "quote", "callout", "code", "divider", "table"] as const;
export const MARKS = ["bold", "italic", "underline", "strike", "code"] as const;

/** One block, as Base's DocEditor holds it (src/base/DocEditor.tsx, DocBlock). */
export type Block = {
  id: string;
  type: (typeof TYPES)[number];
  /** Its text, plain. A divider and a table have none. */
  text?: string;
  /** A ticked to-do. */
  checked?: boolean;
  /** A table's cells, row by row. */
  rows?: string[][];
  /** Marks on the whole block. */
  marks?: (typeof MARKS)[number][];
};

export type Doc = { title: string; blocks: Record<string, Block>; order: string[] };

export type Edit = {
  title?: string;
  /** Blocks that are new or changed, whole. A new one goes last unless `place` names it. */
  put?: Block[];
  /** Where blocks go, one after another: after that block, or first (null). One whose `after` is gone stays where it is. */
  place?: { id: string; after: string | null }[];
  remove?: string[];
};

export const MAX = { title: 200, text: 20_000, blocks: 2000, rows: 100, columns: 20, cell: 2000 };

const ID = /^[\w-]{1,64}$/;
const list = (value: unknown, what: string): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX.blocks) throw new Error(`${what} is a list of at most ${MAX.blocks}.`);
  return value;
};
const id = (value: unknown): string => {
  if (typeof value !== "string" || !ID.test(value)) throw new Error("A block's id is 1 to 64 letters, digits, - or _.");
  return value;
};

function block(input: unknown): Block {
  const b = (typeof input === "object" && input ? input : {}) as { [K in keyof Block]?: unknown };
  const type = TYPES.find((t) => t === b.type);
  if (!type) throw new Error(`A block's type is one of ${TYPES.join(", ")}.`);
  if (type === "divider") return { id: id(b.id), type };
  if (type === "table") {
    const rows = b.rows;
    const fits = (row: unknown) => Array.isArray(row) && row.length <= MAX.columns && row.every((cell) => typeof cell === "string" && cell.length <= MAX.cell);
    if (!Array.isArray(rows) || rows.length > MAX.rows || !rows.every(fits)) throw new Error(`A table is at most ${MAX.rows} rows of ${MAX.columns} cells, ${MAX.cell} characters each.`);
    return { id: id(b.id), type, rows: (rows as string[][]).map((row) => [...row]) };
  }
  const text = b.text ?? "";
  if (typeof text !== "string" || text.length > MAX.text) throw new Error(`A block holds at most ${MAX.text} characters.`);
  const marks = MARKS.filter((mark) => Array.isArray(b.marks) && b.marks.includes(mark));
  return { id: id(b.id), type, text, ...(type === "check" && b.checked === true && { checked: true }), ...(marks.length && { marks }) };
}

/**
 * An Edit read from what a caller sent, for the document it is about to change: only what a document holds, within
 * MAX, and nothing empty. Throws an Error that says what is wrong with it.
 */
export function readEdit(input: unknown, doc: Doc): Edit {
  const e = (typeof input === "object" && input ? input : {}) as { [K in keyof Edit]?: unknown };
  const edit: Edit = {};
  if (e.title !== undefined) {
    if (typeof e.title !== "string" || e.title.length > MAX.title || e.title.includes("\n")) throw new Error(`A title is one line of at most ${MAX.title} characters.`);
    edit.title = e.title;
  }
  const put = list(e.put, "put").map(block);
  const place = list(e.place, "place").map((p) => {
    const { id: which, after } = (typeof p === "object" && p ? p : {}) as { id?: unknown; after?: unknown };
    return { id: id(which), after: after === null || after === undefined ? null : id(after) };
  });
  const remove = list(e.remove, "remove").map(id);
  const made = new Set(put.filter((b) => !doc.blocks[b.id]).map((b) => b.id));
  if (doc.order.length + made.size - remove.filter((r) => doc.blocks[r]).length > MAX.blocks) throw new Error(`A document holds at most ${MAX.blocks} blocks.`);
  if (put.length) edit.put = put;
  if (place.length) edit.place = place;
  if (remove.length) edit.remove = remove;
  return edit;
}

/** Makes the edit in `doc`, in place. Making it twice changes nothing more, so a page lays its own over what the file has. */
export function apply(doc: Doc, edit: Edit): void {
  if (edit.title !== undefined) doc.title = edit.title;
  for (const b of edit.put ?? []) {
    if (!doc.blocks[b.id]) doc.order = [...doc.order, b.id];
    doc.blocks[b.id] = b;
  }
  for (const { id, after } of edit.place ?? []) {
    if (!doc.blocks[id] || id === after || (after !== null && !doc.blocks[after])) continue;
    const rest = doc.order.filter((o) => o !== id);
    const at = after === null ? 0 : rest.indexOf(after) + 1;
    doc.order = [...rest.slice(0, at), id, ...rest.slice(at)];
  }
  for (const id of edit.remove ?? []) {
    if (!doc.blocks[id]) continue;
    delete doc.blocks[id];
    doc.order = doc.order.filter((o) => o !== id);
  }
}
