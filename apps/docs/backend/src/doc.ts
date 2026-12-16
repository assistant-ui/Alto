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

// `chars` is all the blocks' text and cells together. The file's host loads the whole document (SQLite's rows, then its
// blocks) and builds a page's snapshot of it: about 6 bytes a character in CJK, so 2,000,000 is some 13 MB of a 128 MB
// isolate.
export const MAX = { title: 200, text: 20_000, blocks: 2000, chars: 2_000_000, rows: 100, columns: 20, cell: 2000 };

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

/** The characters a block holds: its text, or its table's cells. */
const chars = (b: Block | undefined): number => b?.rows?.reduce((sum, row) => sum + row.reduce((n, cell) => n + cell.length, 0), 0) ?? b?.text?.length ?? 0;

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
  // What the blocks it names hold after it, less what they held. One that doesn't grow the document is let through, so
  // one already past MAX.chars can be trimmed.
  const sizes = new Map(put.map((b) => [b.id, chars(b)]));
  for (const r of remove) sizes.set(r, 0);
  const grows = [...sizes].reduce((sum, [b, n]) => sum + n - chars(doc.blocks[b]), 0);
  if (grows > 0 && doc.order.reduce((sum, b) => sum + chars(doc.blocks[b]), 0) + grows > MAX.chars)
    throw new Error(`A document holds at most ${MAX.chars.toLocaleString("en-US")} characters. Start another document for the rest.`);
  if (put.length) edit.put = put;
  if (place.length) edit.place = place;
  if (remove.length) edit.remove = remove;
  return edit;
}

/** Makes the edit in `doc`, in place. Making it twice changes nothing more, so a page lays its own over what the file has. */
export function apply(doc: Doc, edit: Edit): void {
  if (edit.title !== undefined) doc.title = edit.title;
  // The order is made here and set once: the file's state keeps and sends each set of it whole.
  const was = [...doc.order];
  let order = [...was];
  for (const b of edit.put ?? []) {
    if (!doc.blocks[b.id]) order.push(b.id);
    doc.blocks[b.id] = b;
  }
  for (const { id, after } of edit.place ?? []) {
    if (!doc.blocks[id] || id === after || (after !== null && !doc.blocks[after])) continue;
    order = order.filter((o) => o !== id);
    order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id);
  }
  const gone = new Set((edit.remove ?? []).filter((id) => doc.blocks[id]));
  for (const id of gone) delete doc.blocks[id];
  if (gone.size) order = order.filter((o) => !gone.has(o));
  if (order.length !== was.length || order.some((o, i) => o !== was[i])) doc.order = order;
}

/**
 * The blocks in both lists that changed place: all but the most that kept their order (a longest run, found from the
 * end). Of two that swapped, the lower one moved, so it goes after the other wherever someone else has put that.
 */
export function movedIds(before: Block[], after: Block[]): Set<string> {
  const at = new Map(before.map((b, i) => [b.id, i]));
  const stayed = after.flatMap((b) => at.get(b.id) ?? []).reverse();
  // Patience sorting: ends[k] is the stayed index ending the best falling run of k + 1 places; from[i] is i's previous.
  const ends: number[] = [];
  const from: number[] = [];
  stayed.forEach((place, i) => {
    let lo = 0;
    for (let hi = ends.length; lo < hi; ) {
      const mid = (lo + hi) >> 1;
      if (stayed[ends[mid]!]! > place) lo = mid + 1;
      else hi = mid;
    }
    from[i] = lo ? ends[lo - 1]! : -1;
    ends[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = from[i]!) kept.add(stayed[i]!);
  return new Set(stayed.filter((place) => !kept.has(place)).map((place) => before[place]!.id));
}

/**
 * What turns the blocks `before` into `after`: the ones that are new or differ, where the new and moved ones go, and
 * the ones that went. Only those are placed, so someone else's moves of other blocks stay.
 */
export function diff(before: Block[], after: Block[]): Edit {
  const was = new Map(before.map((b) => [b.id, b]));
  const ids = new Set(after.map((b) => b.id));
  const moved = movedIds(before, after);
  return {
    put: after.filter((b) => was.get(b.id) !== b && JSON.stringify(was.get(b.id)) !== JSON.stringify(b)),
    place: after.flatMap((b, i) => (moved.has(b.id) || !was.has(b.id) ? [{ id: b.id, after: after[i - 1]?.id ?? null }] : [])),
    remove: before.filter((b) => !ids.has(b.id)).map((b) => b.id),
  };
}
