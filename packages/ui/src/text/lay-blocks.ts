// Two people's changes to a document of blocks (Pages, Docs), in one document: an edit made where a block was `from` is
// laid over the block as it is now. What each of them wrote stays. Where both changed the same words, both versions
// stand, one below the other: what becomes of those is decided here alone (layBlocks' `beside`). The file and every page
// on it run the same edits through this, so they come to the same document.
import { beganTwice, carried, standsAt } from "./lay";
import { hunksOf } from "./line-hunks";
import { rebase, stretch } from "./rebase";

/** What a document says of its blocks. */
export interface Blocks<B extends { id: string }> {
  /** A block's words, which can be cut in two and joined to another's. Undefined for one that is no words (a table, a rule). */
  words(b: B): string | undefined;
  /** `b` with other words. */
  reworded(b: B, words: string): B;
  /** What a block says in `mine` and in `now`, each changed from `from`, as one block with both. Undefined where both changed the same. `undoes`: as the edit's. */
  both(from: B, mine: B, now: B, undoes?: boolean): B | undefined;
  /** What a block says, as text: "" where it says nothing. */
  says(b: B): string;
  same(a: B, b: B): boolean;
  /** The most characters a block's words come to. */
  max: number;
  /** The most blocks a document holds. */
  most: number;
}
export type BlocksEdit<B> = { put?: B[]; place?: { id: string; after: string | null }[]; remove?: string[]; from?: B[]; /** Undo or Redo made it: a row or column that it puts in a table was there before, and may have stayed for what somebody wrote in it. */ undoes?: true };

/** Whether all of `words` is in `text` still, with more around it or in one place in it. */
function holdsAll(words: string, text: string): boolean {
  if (text.length < words.length || text.includes(words)) return text.length >= words.length;
  const { from, to } = stretch(words, text);
  return from === to;
}
/** How much two lines of cells (rows, or columns) say the same: their cells with words, and a little for empty ones. -1 for two that are two different ones. Without `look`, a cell written in since counts for nothing: to look for that takes long. */
function alike(a: string[], b: string[], look = true): number {
  const rest = [...b];
  const both = a.filter((cell) => rest.includes(cell) && rest.splice(rest.indexOf(cell), 1));
  const words = both.filter(Boolean).length;
  // One cell of it may be written in right now: what it said is still in it.
  const near = look && a.some((cell) => cell && !both.includes(cell) && rest.some((other) => other && (holdsAll(cell, other) || holdsAll(other, cell))));
  if (!words && !near && a.some(Boolean) && b.some(Boolean)) return -1;
  return words + (near ? 0.5 : 0) + (both.length - words) / 100;
}
/**
 * Where each line of a table's cells (its rows, or its columns) is once somebody else put lines in, took some out or moved
 * one, and maybe typed in others: where they say the most of what they said. -1 for one that is gone.
 */
function moved(before: string[][], after: string[][]): (line: number) => number {
  const changed = stretch(before.map((l) => JSON.stringify(l)), after.map((l) => JSON.stringify(l)));
  const asTheyWere = before.length === after.length ? before.map((_, i) => i) : undefined;
  if (asTheyWere && changed.to - changed.from < 2) return (i) => i;
  const [was, now] = [before.slice(changed.from, changed.to), after.slice(changed.from, changed.toB)];
  const [m, n] = [was.length, now.length];
  // Most lines are told by the cells nobody wrote in. Only the others are looked at closer.
  const plain = was.map((a) => now.map((b) => alike(a, b, false)));
  const told = (line: string[], scores: number[]) => Math.max(...scores) > line.filter(Boolean).length / 2;
  const [known, knownB] = [was.map((a, i) => told(a, plain[i]!)), now.map((b, j) => told(b, plain.map((scores) => scores[j]!)))];
  const score = plain.map((scores, i) => scores.map((s, j) => (known[i] || knownB[j] ? s : alike(was[i]!, now[j]!))));
  const pair = (i: number, j: number) => score[i]![j]!;
  const worth = (to: number[]) => was.reduce((sum, _, i) => sum + (to[changed.from + i]! < 0 ? 0 : pair(i, to[changed.from + i]! - changed.from)), 0);
  // Put in and taken out, in any places: the best way to pair the lines in their order.
  const best = Array.from({ length: m + 1 }, () => new Float64Array(n + 1));
  for (let i = m - 1; i >= 0; i--)
    for (let j = n - 1; j >= 0; j--) {
      const p = pair(i, j);
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, p < 0 ? 0 : p + best[i + 1]![j + 1]!);
    }
  const inOrder = before.map((_, i) => (i < changed.from ? i : i >= changed.to ? i + after.length - before.length : -1));
  for (let i = 0, j = 0; i < m && j < n; ) {
    const p = pair(i, j);
    if (p >= 0 && best[i]![j]! <= p + best[i + 1]![j + 1]! + 1e-9) inOrder[changed.from + i++] = changed.from + j++;
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  // One that moved besides: past the ones in their order, where all of its words are.
  for (let i = changed.from; i < changed.to; i++) {
    const words = before[i]!.filter((cell) => cell.trim());
    if (inOrder[i]! < 0 && words.length) inOrder[i] = after.findIndex((line, to) => !inOrder.includes(to) && words.every((cell) => line.some((there) => holdsAll(cell, there))));
  }
  const ways = asTheyWere ? [asTheyWere, inOrder] : [inOrder];
  // One line moved: the ones between where it was and where it is went up or down by one.
  if (asTheyWere)
    for (const down of [true, false])
      ways.push(asTheyWere.map((i) => (i < changed.from || i >= changed.to ? i : down ? (i === changed.from ? changed.to - 1 : i - 1) : i === changed.to - 1 ? changed.from : i + 1)));
  const to = ways.reduce((a, b) => (worth(b) > worth(a) + 1e-9 ? b : a));
  return (i) => (i < changed.from || i >= changed.to || (to[i]! >= 0 && pair(i - changed.from, to[i]! - changed.from) >= 0) ? to[i]! : -1);
}
const turned = (rows: string[][]) => (rows[0] ?? []).map((_, c) => rows.map((row) => row[c] ?? ""));
/** Where a table's cell is once somebody else made its rows `now`. Undefined where it is gone. */
export function movedCell(was: string[][], now: string[][], { r, c }: { r: number; c: number }): { r: number; c: number } | undefined {
  const to = { r: moved(was, now)(r), c: moved(turned(was), turned(now))(c) };
  return to.r < 0 || to.c < 0 ? undefined : to;
}

/** A table's cells, changed twice from `was`, as one table with both: laidCells. `undoes`: `a` is made by Undo or Redo. */
export function bothCells(was: string[][], a: string[][], b: string[][], undoes = false): string[][] | undefined {
  return laidCells([was, a, b], undoes)?.out;
}
/**
 * `mine`, changed from `was`, without what can't stand beside `now`: a cell in which both changed the same words says what it did in
 * `was`. Undefined where it isn't certain which cell is which (rows written anew or moved in both), or where one changed a cell
 * that the other took out: for an Undo, which leaves what somebody else has changed since as it is.
 */
export function cellsApart(was: string[][], mine: string[][], now: string[][]): string[][] | undefined {
  const laid = laidCells([was, mine, now]);
  if (!laid?.sure) return undefined;
  const out = mine.map((row) => [...row]);
  for (const { r, c } of laid.clash) {
    const at = movedCell(was, mine, { r, c });
    if (!at) return undefined;
    out[at.r]![at.c] = was[r]![c]!;
  }
  return out;
}

/** A row or column of two tables laid together: its number in the table they were changed from, and in each of the two. -1 where it isn't in that one. */
type Line = { was: number; at: [number, number] };
/** A changed table: its rows, or its columns, and where in them each line of the table it was changed from is, as across it. */
type Side = { lines: string[][]; to: number[]; across: number[] };
/**
 * The lines of two tables changed from `was`, in one order. One that only one of them has is new there, or the other took
 * it out: then it goes, unless somebody wrote in it meanwhile. It stays with their words, where it was. One that the first
 * brings back (`undoes`) is the one that stayed so there, which has all of its words: a new one that reads alike is another.
 */
function laidLines(was: string[][], sides: [Side, Side], undoes: boolean): Line[] {
  const wrote = ({ lines, across }: Side, line: number, from: number) =>
    lines[line]!.some((cell, i) => cell.trim() && cell !== (was[from]![across.indexOf(i)] ?? ""));
  const stayed = sides[0].to.filter((line) => line >= 0);
  // The order is that of the one that moved lines; the other's own ones go after the line they are after there.
  const s = stayed.every((line, i) => !i || line > stayed[i - 1]!) ? 1 : 0;
  const o = 1 - s;
  const line = (side: number, at: number, from: number): Line => ({ was: from, at: side ? [-1, at] : [at, -1] });
  const all: Line[] = [];
  for (const i of sides[s]!.lines.keys()) {
    const from = sides[s]!.to.indexOf(i);
    const there = from < 0 ? -1 : sides[o]!.to[from]!;
    if (from >= 0 && there < 0 && !wrote(sides[s]!, i, from)) continue;
    const one = line(s, i, from);
    one.at[o] = there;
    all.push(one);
  }
  // What stayed of a line that comes back: new to the table it went from. An empty one is only looked for right where it goes.
  const back = (i: number) => {
    if (!undoes) return -1;
    const [mine, now] = sides;
    const here = all.slice(next).findIndex((one) => one.was >= 0);
    return all.findIndex((one, k) => {
      if (one.was >= 0 || one.at[o] >= 0) return false;
      const [a, b] = o ? [one.at[0], i] : [i, one.at[1]];
      const cells = mine.across.flatMap((c, at) => (c < 0 || now.across[at]! < 0 ? [] : [[mine.lines[a]![c]!, now.lines[b]![now.across[at]!]!] as const]));
      if (!cells.some(([cell]) => cell.trim()) && (k < next || (here >= 0 && k >= next + here))) return false;
      return cells.every(([cell, there]) => there.includes(cell) || putInto(cell, there));
    });
  };
  let next = 0;
  for (const i of sides[o]!.lines.keys()) {
    const from = sides[o]!.to.indexOf(i);
    const had = from < 0 ? -1 : all.findIndex((one) => one.was === from);
    if (had >= 0) {
      next = had + 1;
      continue;
    }
    if (from >= 0 && !wrote(sides[o]!, i, from)) continue;
    const stayed = from < 0 ? back(i) : -1;
    // Else new here: one of its own, however much it reads like one that the other put in there.
    if (stayed < 0) all.splice(next++, 0, line(o, i, from));
    else {
      all[stayed]!.at[o] = i;
      next = stayed + 1;
    }
  }
  return all.length ? all : [{ was: -1, at: [-1, -1] }];
}
/** What a cell says where two wrote in it, `mine` and `there`, each changed from `was`. `clash`: both changed the same words, and both versions stand in it. */
function laidCell(was: string | undefined, mine: string, there: string): { text: string; clash?: true } {
  // In one that came back to where it had stayed (laidLines): what it says there has all of it.
  if (was === undefined) return { text: there };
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
const squared = (rows: string[][]) => {
  const wide = Math.max(0, ...rows.map((row) => row.length));
  return rows.map((row) => (row.length === wide ? row : Array.from({ length: wide }, (_, c) => row[c] ?? "")));
};
/**
 * Both changes: each row and column that either put in, moved or wrote in, and the cells of `was` in which they are to the same words (`clash`).
 * `sure`: one of them has every cell where it was, and neither changed one that the other took out.
 */
function laidCells(tables: [was: string[][], a: string[][], b: string[][]], undoes = false): { out: string[][]; clash: { r: number; c: number }[]; sure: boolean } | undefined {
  const [was, ...both] = tables.map(squared) as typeof tables;
  const columns = turned(was);
  const sides = both.map((rows) => {
    const across = turned(rows);
    const [row, column] = [moved(was, rows), moved(columns, across)];
    return { rows, across, row: was.map((_, r) => row(r)), column: columns.map((_, c) => column(c)) };
  });
  const rows = laidLines(was, sides.map(({ rows, row, column }) => ({ lines: rows, to: row, across: column })) as [Side, Side], undoes);
  const wide = laidLines(columns, sides.map(({ across, row, column }) => ({ lines: across, to: column, across: row })) as [Side, Side], undoes);
  const clash: { r: number; c: number }[] = [];
  const out = rows.map((r) =>
    wide.map((c) => {
      const [mine, there] = sides.map((side, i) => side.rows[r.at[i]!]?.[c.at[i]!]);
      if (mine === undefined || there === undefined) return mine ?? there ?? "";
      const laid = laidCell(was[r.was]?.[c.was], mine, there);
      if (laid.clash) clash.push({ r: r.was, c: c.was });
      return laid.text;
    }),
  );
  const still = sides.some(({ rows, across, row, column }) => rows.length === was.length && across.length === columns.length && [row, column].every((to) => to.every((line, i) => line === i)));
  const sure = still && was.every((words, r) => words.every((cell, c) => {
    const [mine, there] = sides.map((side) => side.rows[side.row[r]!]?.[side.column[c]!]);
    return mine === undefined ? there === undefined || there === cell : there !== undefined || mine === cell;
  }));
  return { out, clash, sure };
}

/** `mine`, changed from `from`, over `now`: each thing besides the words (a kind, a tick) as `mine` has it where it was changed there, else as it is now. */
export function eitherWay<B extends object>(from: B, mine: B, now: B): B {
  const out = { ...now } as Record<string, unknown>;
  const [was, my] = [from, mine] as Record<string, unknown>[] as [Record<string, unknown>, Record<string, unknown>];
  for (const key of new Set([...Object.keys(was), ...Object.keys(my)])) {
    if (JSON.stringify(was[key]) === JSON.stringify(my[key])) continue;
    if (my[key] === undefined) delete out[key];
    else out[key] = my[key];
  }
  return out as B;
}

/** What the id of every block put beside another starts with. Two dashes: an agent's "step-2" is no other version of its "step". */
const besideOf = (which: string) => `${which.slice(0, 47)}--`;
const hash = (text: string) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)!) >>> 0, 7).toString(36);

/** Where one block ends and the next begins, in the words of several looked at as one text: as they are, and where an edit cuts one. */
const END = "\0";
const CUT = "\x01";
/** A text's words, and each thing between them. In scripts that put no spaces between words, every letter by itself. */
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]|[\p{L}\p{M}\p{N}]+|./gsu;
const wordsOf = (text: string): string[] => text.match(WORD) ?? [];
/**
 * Whether `text` is `words` with more put in, nothing of them gone: between them, or in one place inside one ("ca-r-t").
 * Letters that only happen to come in the same order ("cat" in "The chart is late") are other words.
 */
function putInto(words: string, text: string): boolean {
  const [a, b] = [wordsOf(words), wordsOf(text)];
  const hunks = hunksOf(a, b);
  // Where every letter is a word, a few of them are found in many a text: apart in more places than anybody writes in.
  if (hunks.filter((h) => h.from > 0 && h.from < a.length).length > 1 + words.length / 4) return false;
  return hunks.every((h) => {
    const d = stretch(a.slice(h.from, h.to).join(""), b.slice(h.fromB, h.toB).join(""));
    return d.from === d.to;
  });
}
/**
 * Whether a block's `words` were cut into the first of `pieces` and the last, with others between them or not (Enter, a
 * paste): together they are what it said, or the last one ends with all that the first gave up. A letter or two at the end,
 * and an end the first one still has, can be another block's by chance ("Buy milk." and "Call Bob."). With words selected,
 * what was between the first one and the last is gone (cutOver).
 */
function isCut(words: string, pieces: string[]): boolean {
  if (pieces.length < 2) return false;
  if (pieces.join("") === words || cutOver(words, pieces)) return true;
  const gone = words.slice(stretch(words, pieces[0]!).from);
  return gone.length > 2 && pieces.at(-1)!.endsWith(gone) && !pieces[0]!.endsWith(gone);
}
/** Whether `pieces` are `words` cut in two where some of them were selected: how they began, and all of how they ended. */
const cutOver = (words: string, pieces: string[]): boolean => {
  const [first, last] = [pieces[0]!, pieces.at(-1)!];
  return !!last.trim() && first.length + last.length < words.length && words.startsWith(first) && words.endsWith(last);
};
/**
 * The blocks the words of `was` are in now that somebody else changed it: the one put beside it, which has them all; it
 * and the ones after it, where it was cut into those; or the one it was made part of. Undefined where they are in none.
 */
function went<B extends { id: string }>(was: B, order: readonly string[], blocks: Readonly<Record<string, B>>, of: Blocks<B>): B[] | undefined {
  const now = blocks[was.id];
  const says = of.says(was);
  if (!says || (now && of.says(now) === says)) return undefined;
  const words = of.words(was);
  if (!now) {
    // A letter or two can end another block by chance.
    const into = words && words.length > 2 ? order.filter((id) => of.words(blocks[id]!)?.endsWith(words)) : [];
    return into.length === 1 ? [blocks[into[0]!]!] : undefined;
  }
  const at = order.indexOf(was.id);
  // Another version of it has its id in its own, and isn't always right below: more versions can be, or blocks put in there since.
  const versions = order.flatMap((id) => (id.startsWith(besideOf(was.id)) ? blocks[id]! : []));
  // Whether a block has all of its words still, whatever somebody wrote in between.
  const has = (b: B) => {
    const theirs = of.words(b);
    return !!words && words.length > 2 && theirs !== undefined && theirs.length < 2 * words.length + 40 && putInto(words, theirs);
  };
  const beside = versions.find((b) => of.says(b) === says) ?? (versions.length && !has(now) ? versions.find(has) : undefined);
  if (beside) return [beside];
  if (words === undefined || of.words(now) === undefined) return undefined;
  // Cut by an Enter or more, and maybe written on where it was cut: all its words are still there, in order.
  const cut = [now];
  for (let i = at + 1; i < at + 8; i++) {
    const b = blocks[order[i] ?? ""];
    // Another version of it is no piece of it, however alike they end ("ten." and "eleven.").
    if (b?.id.startsWith(besideOf(was.id))) continue;
    if (!b || of.words(b) === undefined) return undefined;
    cut.push(b);
    const all = cut.map((piece) => of.words(piece)!);
    const d = stretch(words, all.join(END));
    if (all.join("") === words || (d.to === d.from && isCut(words, all))) return cut;
    // Or cut with some of them selected. Only into it and the next one: a line further down can end as it did by chance.
    if (cut.length === 2 && all[1]!.trim().length > 2 && cutOver(words, all)) return cut;
    // Or written in at a few places besides, by a third one: nothing of it is gone, and it ends as it did, but no more in the first.
    if (words.length > 8 && all.at(-1)!.endsWith(words.slice(-3)) && !all[0]!.endsWith(words.slice(-3))) {
      const hunks = hunksOf(words.split(""), all.join(END).split(""));
      if (hunks.length < 5 && hunks.every((h) => h.from === h.to)) return cut;
    }
  }
  return undefined;
}

/**
 * Where a caret goes as the blocks `was` in a page become `now`: with the words it is in, moved by what changed before it.
 * `shown`: a block's words as the caret counts them, where that isn't as they are kept. Undefined where they are gone.
 */
export function carryCaret<B extends { id: string }>(at: { id: string; at: number }, was: B | undefined, now: readonly B[], of: Blocks<B>, shown: (b: B) => string = (b) => of.words(b) ?? ""): { id: string; at: number } | undefined {
  const there = now.find((b) => b.id === at.id);
  if (!was || (there && of.says(there) === of.says(was))) return was && there && at;
  const pieces = went(was, now.map((b) => b.id), Object.fromEntries(now.map((b) => [b.id, b])), of) ?? (there && [there]);
  if (!pieces) return undefined;
  let left = carried(shown(was), pieces.map(shown).join(END), at.at);
  for (const b of pieces) {
    if (left <= shown(b).length) return { id: b.id, at: left };
    left -= shown(b).length + END.length;
  }
  return undefined;
}
/**
 * What `edit` leaves too much of in `doc`, and more of than it has now: "blocks" (more than `of.most`) or "characters"
 * (more than `most`; `size` is a block's). Both are counted as the edit is laid: a version kept beside another counts,
 * and so does a block that stays though the edit removes it. One that makes the document smaller never overfills it, so
 * one already too large can be trimmed.
 */
export function overfills<B extends { id: string }>(doc: { blocks: Record<string, B>; order: string[] }, edit: BlocksEdit<B>, of: Blocks<B>, size: (b: B) => number, most: number): "blocks" | "characters" | undefined {
  const all = (blocks: Record<string, B>) => Object.values(blocks).reduce((sum, b) => sum + size(b), 0);
  const now = all(doc.blocks);
  const put = edit.put ?? [];
  // At the most what it puts comes on top of all there is. Far from full that says enough, at every key.
  if (now + put.reduce((sum, b) => sum + size(b), 0) <= most && doc.order.length + put.length <= of.most) return undefined;
  const then = { blocks: { ...doc.blocks }, order: [...doc.order] };
  layBlocks(then, edit, of);
  if (then.order.length > of.most && then.order.length > doc.order.length) return "blocks";
  const after = all(then.blocks);
  return after > most && after > now ? "characters" : undefined;
}
/**
 * Makes the edit's changes to blocks in `doc`, in place, and answers the ids of the blocks it changed or took away, which
 * are more than it names where words were laid together with somebody else's. A block the edit has no `from` for is
 * put or removed as it says.
 */
export function layBlocks<B extends { id: string }>(doc: { blocks: Record<string, B>; order: string[] }, edit: BlocksEdit<B>, of: Blocks<B>): Set<string> {
  const touched = new Set<string>();
  // The order is made here and set once: a file's state keeps and sends each set of it whole.
  const was = doc.order;
  let order = [...was];
  const from = new Map(edit.from?.map((b) => [b.id, b]));
  const set = (b: B) => {
    const now = doc.blocks[b.id];
    if (!now) order.push(b.id);
    if (!now || !of.same(now, b)) doc.blocks[b.id] = b;
    touched.add(b.id);
  };
  const puts = new Map(edit.put?.map((b) => [b.id, b]));
  const place = edit.place?.map((p) => ({ ...p })) ?? [];
  const joined = new Set<string>();
  // First the words that went somewhere else, a block cut in two (Enter), and two made one (Backspace), while somebody else wrote in them.
  for (const b of edit.put ?? []) {
    const [then, now] = [from.get(b.id), doc.blocks[b.id]];
    if (!then || of.same(then, b)) continue;
    const at = place.find((p) => p.after === b.id);
    const pieces = went(then, order, doc.blocks, of);
    if (pieces && pieces[0]!.id !== b.id) {
      const { id } = pieces[0]!;
      puts.delete(b.id);
      puts.set(id, { ...b, id });
      from.set(id, { ...then, id });
      if (at) at.after = id;
      continue;
    }
    const [mine, base, theirs] = [of.words(b), of.words(then), now && of.words(now)];
    if (!now || mine === undefined || base === undefined || theirs === undefined) continue;
    /** The block's words are settled: what is left to lay together is its kind and the like. */
    const settle = (words: string) => {
      puts.set(b.id, of.reworded(b, words));
      from.set(b.id, of.reworded(then, theirs));
    };
    const last = edit.remove?.find((id) => {
      const [end, now] = [from.get(id), doc.blocks[id]];
      return end && now && of.words(now) !== undefined && base + of.words(end) === mine;
    });
    if (last !== undefined) {
      const [end, their] = [of.words(from.get(last)!)!, of.words(doc.blocks[last]!)!];
      const laid = rebase(base + END + end, mine, theirs + END + their);
      if (laid.lost || laid.text.includes(END) || laid.text.length > of.max) continue;
      settle(laid.text);
      joined.add(last);
      continue;
    }
    if (theirs === base) continue;
    // The new blocks right after it.
    const made: { block: B; put: { id: string; after: string | null } }[] = [];
    for (let put = at; put; ) {
      const block = puts.get(put.id);
      if (!block || doc.blocks[block.id] || of.words(block) === undefined || made.length > place.length) break;
      made.push({ block, put });
      put = place.find((p) => p.after === block.id);
    }
    const cut = isCut(base, [mine, ...made.map((m) => of.words(m.block)!)]);
    if (!cut && !pieces) continue;
    const all = pieces ?? [now];
    const laid = rebase(base, cut ? [mine, ...made.map((m) => of.words(m.block))].join(CUT) : mine, all.map((piece) => of.words(piece)).join(END));
    if (laid.lost) continue;
    const texts = laid.text.split(END);
    if (texts.length !== all.length) continue;
    // The next one may be another block that ends alike (went, cutOver): words may come into it, none of its own go.
    if (all.length === 2 && cutOver(base, all.map((piece) => of.words(piece)!))) {
      const d = stretch(of.words(all[1]!)!, texts[1]!.replaceAll(CUT, ""));
      if (d.to > d.from) continue;
    }
    for (const [i, piece] of all.entries()) {
      const [head, ...parts] = texts[i]!.split(CUT);
      if (piece.id === b.id) settle(head!);
      else if (head !== of.words(piece)) puts.set(piece.id, of.reworded(piece, head!));
      for (const [k, words] of parts.entries()) {
        const { block, put } = made.shift()!;
        puts.set(block.id, of.reworded(block, words));
        if (!k) put.after = piece.id;
      }
    }
  }
  for (const b of puts.values()) {
    const [now, then] = [doc.blocks[b.id], from.get(b.id)];
    // Two who began in one empty line wrote two texts, not one: each has a block of its own, as where both changed the same words.
    const begun = !!now && !!then && beganTwice(of.says(then), of.words(b) ?? "", of.words(now) ?? "", true);
    // A table that is `b` already may have a letter in one of its cells that is two people's.
    const alike = !!now && of.same(now, b);
    const both = !now || !then || of.same(now, then) || (alike && of.words(b) !== undefined && !begun) ? b : begun ? undefined : (of.both(then, b, now, edit.undoes) ?? (alike ? b : undefined));
    // Copied before `b` takes its place, a table's rows too: in a file's state `now` and all in it is that place, whatever it holds.
    const beside = now && (JSON.parse(JSON.stringify(now)) as B);
    set(both ?? b);
    if (both || !beside || !of.says(beside).trim()) continue;
    // Both changed the same words. `b` stands, as whoever writes it is in it, and the block as it was goes right below,
    // under the same id on the page and in its file, so the page shows it before the file answers.
    // A full document has no room for it: it goes below in the same block then.
    const [mine, theirs] = [of.words(b), of.words(beside)];
    if (order.length >= of.most && mine !== undefined && theirs !== undefined && mine.length + theirs.length < of.max) {
      set(of.reworded(b, `${mine}\n${theirs}`));
      continue;
    }
    let id = besideOf(b.id) + hash(of.says(beside));
    while (doc.blocks[id] && of.says(doc.blocks[id]!) !== of.says(beside) && id.length < 64) id += "x";
    if (doc.blocks[id]) continue;
    set({ ...beside, id });
    order.splice(order.indexOf(b.id) + 1, 0, order.pop()!);
  }
  for (const { id, after } of place) {
    if (!doc.blocks[id] || id === after || (after !== null && !doc.blocks[after])) continue;
    order = order.filter((o) => o !== id);
    order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id);
  }
  for (const id of edit.remove ?? []) {
    const [now, then] = [doc.blocks[id], from.get(id)];
    // One somebody else has written in since stays.
    if (!now || (then && of.says(now) !== of.says(then) && of.says(now).trim() && !joined.has(id))) continue;
    delete doc.blocks[id];
    touched.add(id);
    order = order.filter((o) => o !== id);
  }
  if (order.length !== was.length || order.some((o, i) => o !== was[i])) doc.order = order;
  return touched;
}
