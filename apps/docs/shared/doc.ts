// A Docs file's document, for both sides: the file keeps it and the page lays its own edits over it until the
// file has them. A document is a title and blocks in an order. Every change is an Edit, which names
// blocks by id: two people's edits to different blocks both stay, and so do their edits to different words of one block.
// Where both changed the same words, both versions stand, one below the other, or in a table side by side in their cell (alto-ui/lay-blocks).
import { eitherWay, layBlocks, overfills, type Blocks } from "alto-ui/lay-blocks";
import { markOf } from "alto-ui/as-seen";
import { layLine } from "alto-ui/lay";
import { isOneLine } from "alto-ui/one-line";
import { rebase } from "alto-ui/rebase";
import { idsFor, laidTables, tableOf, withIds as tableWithIds, withIdsIn, withIdsOn as tablesOn, type Table, type TableIds } from "alto-ui/tables";

export const TYPES = ["paragraph", "h1", "h2", "h3", "check", "bullet", "numbered", "quote", "callout", "code", "divider", "table"] as const;
export const MARKS = ["bold", "italic", "underline", "strike", "code"] as const;

/** One block, as Base's DocEditor holds it (DocBlock). */
export type Block = {
  id: string;
  type: (typeof TYPES)[number];
  /** Its text, plain. A divider and a table have none. */
  text?: string;
  /** A ticked to-do. */
  checked?: boolean;
  /** A table's cells, row by row. */
  rows?: string[][];
  /** An id for each of a table's rows and columns, which two people's changes are laid together by (alto-ui/tables). Every table in the file and on a page has them (withIds, readEdit); what an agent sends and reads doesn't. */
  ids?: TableIds;
  /** Marks on the whole block. */
  marks?: (typeof MARKS)[number][];
};

export type Doc = { title: string; blocks: Record<string, Block>; order: string[] };

export type Edit = {
  title?: string;
  /** The title as it was where `title` was changed. What somebody else changed in it since stays; without it, `title` wins whole. */
  titleFrom?: string;
  /** Blocks that are new or changed, whole. A new one goes last unless `place` names it. */
  put?: Block[];
  /** Where blocks go, one after another: after that block, or first (null). One whose `after` is gone stays where it is. */
  place?: { id: string; after: string | null }[];
  remove?: string[];
  /** The blocks of `put` and `remove` as they were where the change was made. What somebody else changed in one since stays (apply); without it, the change wins whole. */
  from?: Block[];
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
  // Blocks are looked up by it, and every object has these.
  if (value in Object.prototype) throw new Error(`A block's id can't be ${value}. Make up another one.`);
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
    const ids = idsFor(rows as string[][], b.ids);
    return { id: id(b.id), type, rows: (rows as string[][]).map((row) => [...row]), ...(ids && { ids }) };
  }
  const text = b.text ?? "";
  if (typeof text !== "string" || text.length > MAX.text) throw new Error(`A block holds at most ${MAX.text} characters.`);
  const marks = MARKS.filter((mark) => Array.isArray(b.marks) && b.marks.includes(mark));
  return { id: id(b.id), type, text, ...(type === "check" && b.checked === true && { checked: true }), ...(marks.length && { marks }) };
}

const rowsOf = (b: Block) => b.rows;
const tableIn = ({ rows, ids }: Block, from?: Table): Table => tableOf(rows!, ids, from);
/** A block as a file holds it: a table kept or made without ids has some now (alto-ui/tables). */
export const withIds = (b: Block): Block => tableWithIds(b, rowsOf);
/** A page's blocks from its file (alto-ui/tables). */
export const withIdsOn = (doc: Doc, last: Map<string, Block>): Doc => {
  const blocks = tablesOn(doc.blocks, last, rowsOf);
  return blocks === doc.blocks ? doc : { ...doc, blocks };
};
/** A block as an agent reads it. */
export const withoutIds = ({ ids: _, ...b }: Block): Block => b;

/**
 * An Edit read from what a caller sent, for the document it is about to change: only what a document holds, within
 * MAX, and nothing empty. Throws an Error that says what is wrong with it.
 */
export function readEdit(input: unknown, doc: Doc): Edit {
  const e = (typeof input === "object" && input ? input : {}) as { [K in keyof Edit]?: unknown };
  const edit: Edit = {};
  if (e.title !== undefined) {
    if (typeof e.title !== "string" || e.title.length > MAX.title || !isOneLine(e.title)) throw new Error(`A title is one line of at most ${MAX.title} characters.`);
    edit.title = e.title;
    if (typeof e.titleFrom === "string") edit.titleFrom = e.titleFrom;
    if (titleAfter(doc, edit).length > MAX.title) throw new Error(`Someone else is writing the title too. Together it is over ${MAX.title} characters.`);
  }
  const put = list(e.put, "put").map(block);
  const place = list(e.place, "place").map((p) => {
    const { id: which, after } = (typeof p === "object" && p ? p : {}) as { id?: unknown; after?: unknown };
    return { id: id(which), after: after === null || after === undefined ? null : id(after) };
  });
  const remove = list(e.remove, "remove").map(id);
  if (place.length) edit.place = place;
  if (remove.length) edit.remove = remove;
  // Only compared with, never kept: one that is no block is as good as none.
  const named = new Set([...put.map((b) => b.id), ...remove]);
  const from = (Array.isArray(e.from) ? e.from : []).flatMap((b) => {
    try {
      return named.has((b as Block | null)?.id ?? "") ? [block(b)] : [];
    } catch {
      return [];
    }
  });
  const given = withIdsIn(put, from, doc.blocks, rowsOf);
  if (put.length) edit.put = given.put;
  if (from.length) edit.from = given.from;
  const over = overfills(doc, edit, BLOCKS, chars, MAX.chars);
  if (over) throw new Error(over === "blocks" ? `A document holds at most ${MAX.blocks} blocks.` : `A document holds at most ${MAX.chars.toLocaleString("en-US")} characters. Start another document for the rest.`);
  return edit;
}

/** What an agent names a block by: another once anything in it is (alto-ui/agent-blocks). */
export const revOf = (b: Block): string => {
  try {
    return markOf(withoutIds(block(b)));
  } catch {
    // Kept from before a rule it breaks: as it is. It can be read, and replaced.
    return markOf(withoutIds(b));
  }
};

const same = (a: Block, b: Block) => a === b || JSON.stringify(block(a)) === JSON.stringify(block(b));
/** How two people's changes to one block are laid together (alto-ui/lay-blocks). */
export const BLOCKS: Blocks<Block> = {
  words: (b) => (b.type === "divider" || b.type === "table" ? undefined : (b.text ?? "")),
  reworded: (b, text) => ({ ...b, text }),
  says: (b) => (b.rows ? (b.rows.some((row) => row.some((cell) => cell.trim())) ? JSON.stringify(b.rows) : "") : (b.text ?? "")),
  same,
  max: MAX.text,
  most: MAX.blocks,
  both(from, mine, now) {
    const more = eitherWay(from, mine, now);
    if (mine.rows || now.rows) {
      if (!from.rows || !mine.rows || !now.rows) return undefined;
      const was = tableIn(from);
      const { rows, ids } = laidTables(was, tableIn(mine, was), tableIn(now, was)).table;
      return rows.length <= MAX.rows && rows.every((row) => row.length <= MAX.columns && row.every((cell) => cell.length <= MAX.cell)) ? { ...more, rows, ids } : undefined;
    }
    if (mine.type !== now.type && (mine.type === "divider" || now.type === "divider")) return undefined;
    const laid = rebase(from.text ?? "", mine.text ?? "", now.text ?? "");
    return laid.lost || laid.text.length > MAX.text ? undefined : block({ ...more, text: laid.text });
  },
};

/** The title after an edit that has one, with what somebody else changed in it since (titleFrom). */
const titleAfter = (doc: Pick<Doc, "title">, { title, titleFrom }: Edit): string => (titleFrom === undefined ? title! : layLine(titleFrom, title!, doc.title).text);

/** Makes the edit in `doc`, in place, and answers the ids of the blocks it changed or took away. A page lays its own over what the file has with this too. */
export function apply(doc: Doc, edit: Edit): Set<string> {
  if (edit.title !== undefined) doc.title = titleAfter(doc, edit);
  return layBlocks(doc, edit, BLOCKS);
}

/**
 * The blocks in both lists that changed place: all but the most that kept their order (a longest run, found from the
 * end). Of two that swapped, the lower one moved, so it goes after the other wherever someone else has put that.
 */
function movedIds(before: Block[], after: Block[]): Set<string> {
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
 * the ones that went. Only those are placed, so someone else's moves of other blocks stay; `from` is what they were, so
 * someone else's words in them do too.
 */
export function diff(before: Block[], after: Block[]): Edit {
  const was = new Map(before.map((b) => [b.id, b]));
  const ids = new Set(after.map((b) => b.id));
  const moved = movedIds(before, after);
  const put = after.filter((b) => was.get(b.id) !== b && JSON.stringify(was.get(b.id)) !== JSON.stringify(b));
  const remove = before.filter((b) => !ids.has(b.id)).map((b) => b.id);
  return {
    put,
    place: after.flatMap((b, i) => (moved.has(b.id) || !was.has(b.id) ? [{ id: b.id, after: after[i - 1]?.id ?? null }] : [])),
    remove,
    from: [...put.map((b) => b.id), ...remove].flatMap((id) => was.get(id) ?? []),
  };
}
