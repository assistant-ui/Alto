// A table that more than one person changes (Docs, Pages): its rows and columns have ids, kept in the file beside its
// cells, so two people's changes are laid together by which row it is, never by what it says: a row that moved, went or is
// back again is the same row, and two new ones are two, however alike they read. The ids are no part of what a table says:
// agents, copies and exports have the cells alone.
import { beganTwice, standsAt } from "./lay";
import { rebase, stretch } from "./rebase";

/** An id for each row and each column, in their order. None stands for two. */
export type TableIds = { rows: string[]; columns: string[] };
export type Table = { rows: string[][]; ids: TableIds };

const wideOf = (rows: readonly (readonly string[])[]) => rows.reduce((wide, row) => Math.max(wide, row.length), 0);
/** Its columns, each from the first row down. */
const turned = (rows: string[][]) => Array.from({ length: wideOf(rows) }, (_, c) => rows.map((row) => row[c] ?? ""));

const ID = /^[\w-]{1,24}$/;
/** The ids somebody sent or kept for `rows`, where they are that: one for each row and column, and none twice. */
export function idsFor(rows: readonly (readonly string[])[], ids: unknown): TableIds | undefined {
  const { rows: r, columns: c } = (typeof ids === "object" && ids ? ids : {}) as { rows?: unknown; columns?: unknown };
  if (!Array.isArray(r) || !Array.isArray(c) || r.length !== rows.length || c.length !== wideOf(rows)) return undefined;
  const all: unknown[] = [...r, ...c];
  return all.every((id) => typeof id === "string" && ID.test(id)) && new Set(all).size === all.length ? { rows: [...r], columns: [...c] } : undefined;
}
export const sameIds = (a: TableIds | undefined, b: TableIds | undefined): boolean => a === b || (!!a && !!b && JSON.stringify([a.rows, a.columns]) === JSON.stringify([b.rows, b.columns]));

/** An id nothing else has: for a row or column somebody puts in. */
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (n) => (n % 36).toString(36)).join("");

/** An id from what a line says: whoever makes one for it comes to the same. `taken` gets it. */
function saidId(kind: "r" | "c", line: string[], taken: Set<string>): string {
  let [a, b] = [7, 11];
  for (const cell of line) {
    for (let i = 0; i < cell.length; i++) [a, b] = [Math.imul(a ^ cell.charCodeAt(i), 0x01000193), Math.imul(b + cell.charCodeAt(i), 0x5bd1e995) ^ (b >>> 15)];
    // Where a cell ends: ["ab", ""] is another line than ["a", "b"].
    [a, b] = [Math.imul(a ^ 0xffff, 0x01000193), Math.imul(b + 0xffff, 0x5bd1e995) ^ (b >>> 15)];
  }
  const said = `${kind}${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
  let id = said;
  for (let n = 2; taken.has(id); n++) id = `${said}-${n}`;
  taken.add(id);
  return id;
}
/** The ids of a table that came without: a file's from before there were any, a pasted one's. They are the same whoever makes them, so two who open such a file at once agree, before it keeps them. */
export const saidIds = (rows: string[][], taken = new Set<string>()): TableIds => ({ rows: rows.map((row) => saidId("r", row, taken)), columns: turned(rows).map((column) => saidId("c", column, taken)) });
/** A table as a block has it. `from`: where it has no ids, the one it was changed from, if that is known. */
export const tableOf = (rows: string[][], ids: unknown, from?: Table): Table => ({ rows, ids: idsFor(rows, ids) ?? (from ? carriedIds(rows, from) : saidIds(rows)) });

/** The table once its person put a row or column in, took one out or moved one. `act` makes that change to any table of the same shape. */
export function acted({ rows, ids }: Table, act: (rows: string[][]) => string[][]): Table {
  const now = act(ids.rows.map((r) => ids.columns.map((c) => `${r} ${c}`)));
  const from = (cells: string[], i: 0 | 1) => cells.find(Boolean)?.split(" ")[i] ?? newId();
  return { rows: act(rows), ids: { rows: now.map((row) => from(row, 0)), columns: turned(now).map((column) => from(column, 1)) } };
}

/** Where the cell at `at` of a table with the ids `was` is in one with `now`. Undefined where it is gone. */
export function cellIn(was: TableIds, now: TableIds, { r, c }: { r: number; c: number }): { r: number; c: number } | undefined {
  const to = { r: now.rows.indexOf(was.rows[r]!), c: now.columns.indexOf(was.columns[c]!) };
  return to.r < 0 || to.c < 0 ? undefined : to;
}

/** Where a cell was whose row, or `column`, somebody took out with the caret in it. */
export type CellGap = { r: number; c: number; column: boolean };
export const cellGap = (was: TableIds, now: TableIds, { r, c }: { r: number; c: number }): CellGap => ({ r, c, column: now.rows.includes(was.rows[r]!) });
/** The table with an empty row or column there for what is typed next, and the cell that takes it. */
export function fillCell(table: Table, { r, c, column }: CellGap): { table: Table; r: number; c: number } {
  const [tall, wide] = [table.ids.rows.length, table.ids.columns.length];
  const made = acted(table, (rows) => (column ? rows.map((row) => row.toSpliced(c, 0, "")) : rows.toSpliced(r, 0, Array.from({ length: wide }, () => ""))));
  return { table: made, r: Math.min(r, column ? tall - 1 : tall), c: Math.min(c, column ? wide : wide - 1) };
}

/** What a cell says where two wrote in it, `mine` and `there`, each changed from `was`. `clash`: both changed the same words, and both versions stand in it. */
export function laidCell(was: string, mine: string, there: string): { text: string; clash?: true } {
  // Two who began in one empty cell wrote two things: a space keeps them apart, the one who writes now first, so the caret stays with its words. The spaces they typed stay: the next key is changed from the words as they are.
  if (beganTwice(was, mine, there, true)) return { text: `${mine} ${there}` };
  if (mine === was || mine === there) return { text: there };
  if (there === was) return { text: mine };
  // Its words stand there whole, beside another's: which of two alike they are ("A A") makes no difference.
  const at = standsAt(was, there, true);
  if (at >= 0) return { text: there.slice(0, at) + mine + there.slice(at + was.length) };
  const laid = rebase(was, mine, there);
  return laid.lost ? { text: [mine, there].filter((words) => words.trim()).join(" "), clash: true } : { text: laid.text };
}
/** What a cell of a row that is back again says, where it never went for somebody else, and nothing tells what it said before the two: the one that is the other with words put in, or both. */
function again(mine: string, there: string): string {
  const { from, to, toB } = stretch(mine, there);
  return from === to ? there : from === toB ? mine : `${mine} ${there}`;
}

/** A table's cells by the ids of their row and column. */
function cellsOf({ rows, ids }: Table) {
  const [r, c] = [new Map(ids.rows.map((id, i) => [id, i])), new Map(ids.columns.map((id, i) => [id, i]))];
  return { ids, r, c, at: (row: string, column: string): string | undefined => (r.has(row) && c.has(column) ? (rows[r.get(row)!]![c.get(column)!] ?? "") : undefined) };
}
type Cells = ReturnType<typeof cellsOf>;
/**
 * Which of the lines `was` stand elsewhere among the others in `now`: as few as explain its order. Of two that changed
 * places either may have moved: then not one of `others`.
 */
function movedIn(was: string[], now: string[], others?: Set<string>): Set<string> {
  const at = new Map(was.map((id, i) => [id, i]));
  const both = now.filter((id) => at.has(id));
  /** The most lines up to each that kept their order, one of `others` counting a little more, and the one before it there. */
  const worth = (id: string) => (others?.has(id) ? 1 + 1 / (both.length + 1) : 1);
  const kept: { many: number; before: number }[] = [];
  let last = -1;
  for (const [i, id] of both.entries()) {
    let [many, before] = [0, -1];
    for (let j = 0; j < i; j++) if (kept[j]!.many > many && at.get(both[j]!)! < at.get(id)!) [many, before] = [kept[j]!.many, j];
    many += worth(id);
    kept.push({ many, before });
    if (last < 0 || many > kept[last]!.many) last = i;
  }
  const moved = new Set(both);
  for (let i = last; i >= 0; i = kept[i]!.before) moved.delete(both[i]!);
  return moved;
}

/**
 * The rows, or columns, of two tables changed from `was`, in one order. Each that one of them moved stands where they put
 * it; where both moved the same one, the order is `mine`'s. One that the other took out goes, unless it was written in
 * meanwhile (`wrote`): then it stays with those words, where it was.
 */
function laidLines(was: string[], mine: string[], now: string[], wrote: (side: 0 | 1, id: string) => boolean): string[] {
  const at = new Map(was.map((id, i) => [id, i]));
  const sides = [mine, now] as const;
  const has = sides.map((ids) => new Set(ids));
  // Two orders that moved the same one can't both hold: two sorts laid together would be neither.
  const moved = movedIn(was, mine, movedIn(was, now));
  const theirs = movedIn(was, now, moved);
  const s = moved.size && (!theirs.size || [...moved].some((id) => theirs.has(id))) ? 0 : 1;
  const o = s ? 0 : 1;
  const stays = (side: 0 | 1, id: string) => has[1 - side]!.has(id) || !at.has(id) || wrote(side, id);
  // What the other put in or moved goes after the one it is after there.
  const placed = (id: string) => s === 1 && moved.has(id) && has[1].has(id);
  // Those the other moved however it is read: of two that just changed places, either may be the one.
  const left = new Set(s && moved.size ? [...movedIn(was, now, theirs)].filter((id) => theirs.has(id)) : []);
  const all = sides[s].filter((id) => stays(s, id) && !placed(id));
  let next = 0;
  for (const id of sides[o]) {
    if (has[s]!.has(id) && !placed(id)) next = all.indexOf(id) + 1;
    else if (placed(id) || stays(o, id)) {
      // One that moved doesn't follow a neighbour the other one moved away: it goes after the nearest before it that stayed.
      if (placed(id)) next = all.indexOf(sides[o].slice(0, sides[o].indexOf(id)).findLast((one) => !left.has(one) && all.includes(one))!) + 1;
      all.splice(next++, 0, id);
    }
  }
  return all;
}

/**
 * The tables `mine` and `now`, each changed from `was`, as one with both changes. Every row, column and word that either
 * put in is in it.
 */
export const laidTables = (was: Table, mine: Table, now: Table): Table => laid(was, mine, now).table;
/**
 * The table `mine`, changed from `was`, without what can't stand beside `now`, for an Undo, which leaves what somebody else
 * has changed since: a cell in which both changed the same words says what it did in `was`, and a row or column they wrote in
 * stays. One they moved is where `mine` has it, and one they took out is still in it, as in `was`: laid over `now`
 * (laidTables), it is then as they have it.
 */
export const tableBeside = (was: Table, mine: Table, now: Table): Table => laid(was, mine, now).apart;
function laid(was: Table, mine: Table, now: Table): { table: Table; apart: Table } {
  const [before, ...both] = [was, mine, now].map(cellsOf) as [Cells, Cells, Cells];
  const wrote = (side: 0 | 1, cells: (of: Cells) => [row: string, column: string][]) =>
    cells(both[side]).some(([r, c]) => {
      const says = both[side].at(r, c)!;
      return !!says.trim() && says !== (before.at(r, c) ?? "");
    });
  const rows = laidLines(was.ids.rows, mine.ids.rows, now.ids.rows, (side, r) => wrote(side, ({ ids }) => ids.columns.map((c) => [r, c])));
  const columns = laidLines(was.ids.columns, mine.ids.columns, now.ids.columns, (side, c) => wrote(side, ({ ids }) => ids.rows.map((r) => [r, c])));
  // Together they took out every one. A table has a row and a column at least, so the first that is there now stays, as the last one does in the menus.
  if (!rows.length) rows.push(now.ids.rows[0] ?? saidId("r", [], new Set(columns)));
  if (!columns.length) columns.push(now.ids.columns[0] ?? saidId("c", [], new Set(rows)));
  const clash = new Set<string>();
  const out = rows.map((r) =>
    columns.map((c) => {
      const [my, there, had] = [both[0].at(r, c), both[1].at(r, c), before.at(r, c)];
      if (my === undefined || there === undefined) return my ?? there ?? "";
      if (had === undefined) return again(my, there);
      const cell = laidCell(had, my, there);
      if (cell.clash) clash.add(`${r} ${c}`);
      return cell.text;
    }),
  );
  // In `mine`'s order, with what the other took out, said as in `was`: to move or take that out is their change, and no part of this one.
  const own = { rows: laidLines(was.ids.rows, mine.ids.rows, was.ids.rows, (_, r) => rows.includes(r)), columns: laidLines(was.ids.columns, mine.ids.columns, was.ids.columns, (_, c) => columns.includes(c)) };
  const gone = (r: string, c: string) => (before.r.has(r) && !both[1].r.has(r)) || (before.c.has(c) && !both[1].c.has(c));
  return {
    table: { rows: out, ids: { rows, columns } },
    apart: { rows: own.rows.map((r) => own.columns.map((c) => (clash.has(`${r} ${c}`) || gone(r, c) ? undefined : both[0].at(r, c)) ?? before.at(r, c) ?? "")), ids: own },
  };
}

/**
 * How much two lines say the same, by their numbers in `a` and `b`. What no other line says tells most: all of the line, a
 * cell with words, the first a little more (a name, a heading), or half as much a number. Over 1, it is that line wherever
 * it stands. What others say too (a yes, a date, an empty cell) only decides between lines that are alike otherwise: under
 * 0.1 together, however many cells there are. -1 for two that are two different ones. Each cell is looked up once, as
 * every line is compared with every other.
 */
function alikeIn(a: string[][], b: string[][]): (i: number, j: number) => number {
  const known = new Map([["", 0]]);
  const many = [[0], [0]] as [number[], number[]];
  const numbered = (lines: string[][], many: number[]) =>
    lines.map((line) => {
      const says = [...line, JSON.stringify(line)].map((cell) => known.get(cell) ?? (known.set(cell, known.size), known.size - 1));
      for (const n of new Set(says)) many[n] = (many[n] ?? 0) + 1;
      return says;
    });
  const [an, bn] = [numbered(a, many[0]), numbered(b, many[1])];
  const names = a.map((line) => line.findIndex((cell) => /\p{L}/u.test(cell)));
  const left = new Int32Array(known.size);
  return (i, j) => {
    const [x, y] = [an[i]!, bn[j]!];
    for (const n of y) left[n]!++;
    let [words, shared, empty, near] = [0, 0, 0, false];
    for (const [c, n] of x.entries()) {
      if (left[n]! <= 0) continue;
      left[n]!--;
      if (!n) empty++;
      else if (many[0][n]! > 1 || many[1][n]! > 1) shared++;
      else words += c === a[i]!.length ? c + 1 : c === names[i] ? 1.1 : /\p{L}/u.test(a[i]![c]!) ? 1 : 0.5;
    }
    for (const n of y) left[n] = 0;
    // One cell of it may be written in right now: it starts or ends as it did.
    for (let c = 0; c < a[i]!.length && !near; c++) {
      if (!a[i]![c] || !b[j]![c]) continue;
      const [one, other] = [a[i]![c]!, b[j]![c]!];
      if (one.length === other.length) continue;
      const [short, long] = one.length < other.length ? [one, other] : [other, one];
      near = long.startsWith(short) || long.endsWith(short);
    }
    if (!words && !shared && !near && a[i]!.some(Boolean) && b[j]!.some(Boolean)) return -1;
    const tie = shared * 0.15 + (near ? 0.1 : 0) + empty / 100;
    return words + tie / (1 + tie) / 10;
  };
}
/** Which line of `before` each of `after` is, by what they say: -1 for one that is new. */
function pairs(before: string[][], after: string[][]): number[] {
  const [a, b] = [before, after].map((lines) => lines.map((line) => JSON.stringify(line))) as [string[], string[]];
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  let end = 0;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const [m, n] = [a.length - end - from, b.length - end - from];
  const placed = (inner: (j: number) => number) => b.map((_, j) => (j < from ? j : j >= from + n ? j - b.length + a.length : inner(j - from)));
  // One that was written in, in its place.
  if (m === 1 && n === 1) return placed(() => from);
  const alike = alikeIn(before, after);
  const worth = Array.from({ length: m }, (_, i) => Array.from({ length: n }, (_, j) => alike(from + i, from + j)));
  const [went, way] = [new Array<number>(m).fill(-1), new Array<number>(n).fill(-1)];
  // First those that can be told wherever they went, as in a table that was sorted or numbered anew.
  const told = worth.flatMap((line, i) => line.flatMap((much, j) => (much > 1 ? { i, j, much } : [])));
  for (const { i, j } of told.sort((one, other) => other.much - one.much)) if (went[i]! < 0 && way[j]! < 0) went[i] = way[j] = i;
  // The others are where they were, between the same two, with some put in and taken out there: the best way to pair them in their order.
  const between = (lines: number[]) => lines.map((_, i) => `${lines.slice(0, i).findLast((line) => line >= 0)} ${lines.slice(i).find((line) => line >= 0)}`);
  const [there, here] = [between(went), between(way)];
  for (const [i, line] of worth.entries()) for (const j of line.keys()) if (went[i]! >= 0 || way[j]! >= 0 || there[i] !== here[j]) line[j] = -1;
  const best = Array.from({ length: m + 1 }, () => new Float64Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, worth[i]![j]! < 0 ? 0 : worth[i]![j]! + best[i + 1]![j + 1]!);
  for (let i = 0, j = 0; i < m && j < n; ) {
    if (worth[i]![j]! >= 0 && best[i]![j]! <= worth[i]![j]! + best[i + 1]![j + 1]! + 1e-9) way[j++] = i++;
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  // Of several just alike, those left went somewhere else.
  for (let j = 0; j < n; j++) if (way[j]! < 0) way[j] = a.slice(from, from + m).findIndex((line, i) => line === b[from + j] && !way.includes(i));
  return placed((j) => (way[j]! < 0 ? -1 : from + way[j]!));
}
/**
 * Carry ids by content for table rows and columns that came without ids.
 * A new line gets an id that neither `was` nor `beside` has.
 */
export function carriedIds(rows: string[][], was: Table, beside?: TableIds): TableIds {
  const taken = new Set([was.ids, beside].flatMap((ids) => (ids ? [...ids.rows, ...ids.columns] : [])));
  const of = (kind: "r" | "c", before: string[][], after: string[][], ids: string[]) => pairs(before, after).map((i, j) => (i < 0 ? saidId(kind, after[j]!, taken) : ids[i]!));
  return { rows: of("r", was.rows, rows, was.ids.rows), columns: of("c", turned(was.rows), turned(rows), was.ids.columns) };
}

/** A block of a document (Docs, Pages) that may be a table, whose cells `rowsOf` reads: undefined of one that isn't. */
type MaybeTable = { id: string; ids?: TableIds };
type RowsOf<B> = (b: B) => string[][] | undefined;
/** A block as a file holds it: a table kept or made without ids has some now (saidIds), so a file that is only read needs no writing. */
export function withIds<B extends MaybeTable>(b: B, rowsOf: RowsOf<B>): B {
  const rows = rowsOf(b);
  return !rows || idsFor(rows, b.ids) ? b : { ...b, ids: saidIds(rows) };
}
/**
 * The blocks an edit puts, and those it was made `from`, over the ones that are `there`, every table with its ids. An agent
 * and a page from before there were ids send the cells alone: which row is which is told from what they say, here alone.
 */
export function withIdsIn<B extends MaybeTable>(put: B[], from: B[], there: Readonly<Record<string, B>>, rowsOf: RowsOf<B>): { put: B[]; from: B[] } {
  const now = (id: string) => (Object.hasOwn(there, id) ? withIds(there[id]!, rowsOf) : undefined);
  /** `b` with the ids its lines had in the table `was`, if the two are tables and it came without. */
  const carry = (b: B, was: B | undefined, beside?: B): B => {
    const [rows, before] = [rowsOf(b), was && rowsOf(was)];
    return rows && before && !idsFor(rows, b.ids) ? { ...b, ids: carriedIds(rows, { rows: before, ids: was!.ids! }, beside?.ids) } : withIds(b, rowsOf);
  };
  const was = new Map(from.map((b) => [b.id, carry(b, now(b.id))]));
  return { put: put.map((b) => carry(b, was.get(b.id) ?? now(b.id), now(b.id))), from: [...was.values()] };
}
/**
 * The blocks as a page has them from its file, every table with its ids. Where the file's host is a build from before
 * there were any, it says none: they go on from how the page had that table, which `last` keeps.
 */
export function withIdsOn<B extends MaybeTable>(blocks: Record<string, B>, last: Map<string, B>, rowsOf: RowsOf<B>): Record<string, B> {
  let all = blocks;
  for (const [id, b] of Object.entries(blocks)) {
    const was = last.get(id);
    if (b === was || !rowsOf(b)) continue;
    const now = withIdsIn([b], [], was ? { [id]: was } : {}, rowsOf).put[0]!;
    last.set(id, now);
    if (now !== b) all = { ...all, [id]: now };
  }
  return all;
}
