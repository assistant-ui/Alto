// Two people's changes to a document of blocks (Pages, Docs), in one document: an edit made where a block was `from` is
// laid over the block as it is now. What each of them wrote stays. Where both changed the same words, both versions
// stand, one below the other: what becomes of those is decided here alone (layBlocks' `beside`). The file and every page
// on it run the same edits through this, so they come to the same document.
import { beforeMove, moveCovered, moveId, sawLastMove, sawMove, type Moved, type SawMove } from "../storage/as-seen";
import { beganTwice, carried } from "./lay";
import { hunksOf } from "./line-hunks";
import { rebase, stretch } from "./rebase";

/** What a document says of its blocks. */
export interface Blocks<B extends { id: string }> {
  /** A block's words, which can be cut in two and joined to another's. Undefined for one that is no words (a table, a rule). */
  words(b: B): string | undefined;
  /** `b` with other words. */
  reworded(b: B, words: string): B;
  /** What a block says in `mine` and in `now`, each changed from `from`, as one block with both. Undefined where the words need two blocks. `skipped` reports a setting that could not be applied. */
  both(from: B, mine: B, now: B, skipped: () => void): B | undefined;
  /** What a block says, as text: "" where it says nothing. */
  says(b: B): string;
  same(a: B, b: B): boolean;
  /** The most characters a block's words come to. */
  max: number;
  /** The most blocks a document holds. */
  most: number;
}
/** A move names the block's last confirmed move and this page's pending ones. An insert has no move. */
export type Placement = Partial<SawMove> & { id: string; after: string | null; move?: string };
/** Undo writes a fresh mark too. Remember which earlier move it restored, so another Undo can follow it. */
export type MoveStep = { id: string; was: string | null; is: string | null };
export class MoveHistory {
  #restored = new Map<string, { mark: string; was: string | null }>();

  #at(id: string, mark?: string | null) {
    const back = this.#restored.get(id);
    return back && mark === back.mark ? back.was : mark ?? null;
  }

  step({ id, saw, move }: Placement): MoveStep {
    return { id, was: this.#at(id, saw), is: move! };
  }

  back(step: MoveStep, seen: SawMove, after: string | null): Placement | undefined {
    const mark = seen.saw;
    // An older host never returns marks.
    if (mark && this.#at(step.id, mark) !== step.is) return;
    const move = moveId();
    this.#restored.set(step.id, { mark: move, was: step.was });
    [step.was, step.is] = [step.is, step.was];
    return { id: step.id, after, ...seen, move };
  }
}

export type BlocksEdit<B> = { put?: B[]; place?: Placement[]; remove?: string[]; from?: B[] };

/** Where the blocks go that `moved`, and those that are new. `seen`: a block's moves as the page has them. Without it a move claims nothing, and is made whoever moved the block last. */
export function placements(before: readonly { id: string }[], after: readonly { id: string }[], moved: ReadonlySet<string>, seen?: (id: string) => SawMove): Placement[] {
  const had = new Set(before.map((b) => b.id));
  return after.flatMap(({ id }, i) => {
    if (had.has(id) && !moved.has(id)) return [];
    return [{ id, after: after[i - 1]?.id ?? null, ...(moved.has(id) && { ...seen?.(id), move: moveId() }) }];
  });
}

/** An older page or an agent moves without a guard. Give that move an id too. */
export function readPlacement(input: unknown, id: (value: unknown) => string, blocks?: Record<string, unknown>): Placement {
  const { id: which, after, saw, earlier, move } = (input ?? {}) as Partial<Placement>;
  const place: Placement = { id: id(which), after: after == null ? null : id(after) };
  if (saw !== undefined) place.saw = saw === null ? null : id(saw);
  if (Array.isArray(earlier)) place.earlier = earlier.map((mark) => (mark === null ? null : id(mark)));
  if (move !== undefined) place.move = id(move);
  else if (blocks?.[place.id]) place.move = crypto.randomUUID();
  return place;
}

/** Statewire rebuilds this list from the file on each answer. Only moves the draft actually made belong in it. */
export function foreseeMoves<B extends Moved>(doc: { blocks: Record<string, B> }, edit: BlocksEdit<B>, apply: () => void) {
  const pending = edit.place?.flatMap(({ id, move }) => {
    const block = doc.blocks[id];
    return move && block && move !== block.moved ? [{ id, move, earlier: beforeMove(block) }] : [];
  });
  apply();
  for (const { id, move, earlier } of pending ?? []) {
    const block = doc.blocks[id];
    if (block?.moved === move) block.earlier = earlier;
  }
}

/** The file settles edits in order. For a field both changed, the first one there stays. Pages lay their pending
 * edits over that same state until the file answers. Words and table cells have their own merge. */
export function eitherWay<B extends object>(from: B, mine: B, now: B, skipped: () => void): B {
  const out = { ...now } as Record<string, unknown>;
  const [was, my] = [from, mine] as Record<string, unknown>[] as [Record<string, unknown>, Record<string, unknown>];
  for (const key of new Set([...Object.keys(was), ...Object.keys(my)])) {
    if (key === "moved" || key === "earlier") continue;
    const before = JSON.stringify(was[key]);
    const next = JSON.stringify(my[key]);
    if (before === next) continue;
    const there = JSON.stringify(out[key]);
    if (there !== before) {
      if (there !== next && key !== "text") skipped();
      continue;
    }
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
 * put or removed as it says. `skipped` tells the sender that a conflicting move or setting stayed as it was.
 */
export function layBlocks<B extends Moved & { id: string }>(doc: { blocks: Record<string, B>; order: string[] }, edit: BlocksEdit<B>, of: Blocks<B>) {
  const touched: Set<string> & { skipped?: true } = new Set<string>();
  const skipped = () => void (touched.skipped = true);
  // The order is made here and set once: a file's state keeps and sends each set of it whole.
  const was = doc.order;
  let order = [...was];
  const from = new Map(edit.from?.map((b) => [b.id, b]));
  const set = (b: B) => {
    const now = doc.blocks[b.id];
    if (!now) order.push(b.id);
    // Words and settings never transfer a move to a copy, or erase it from the original.
    if (!now || !of.same(now, b)) {
      const next = { ...b };
      if (now?.moved) next.moved = now.moved;
      else delete next.moved;
      if (now?.earlier) next.earlier = now.earlier;
      else delete next.earlier;
      doc.blocks[b.id] = next;
    }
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
    const both = !now || !then || of.same(now, then) || (alike && of.words(b) !== undefined && !begun) ? b : begun ? undefined : (of.both(then, b, now, skipped) ?? (alike ? b : undefined));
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
  for (const placement of place) {
    const { id, after, saw, move } = placement;
    const block = doc.blocks[id];
    if (move && moveCovered(block?.moved, move)) continue;
    if (!block || id === after || (after !== null && !doc.blocks[after])) {
      if (saw !== undefined) skipped();
      continue;
    }
    const already = (order[order.indexOf(id) - 1] ?? null) === after;
    if (!sawLastMove(block, placement)) {
      if (!already) skipped();
      continue;
    }
    if (move && (saw !== undefined || !already)) {
      doc.blocks[id] = { ...block, moved: move };
      touched.add(id);
    }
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
