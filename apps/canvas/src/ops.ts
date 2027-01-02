// What a person does to a board, as the commands it becomes: one step of undo is an Op and the Op that takes it back.
// Here too is what keeps a step whole: lines that stay true to what they are joined to, copies with names of their
// own, and places in the pile.
import { itemMark, itemOf, seenFields, unchanged, type Observations, type Item, type LineItem, type Patch } from "../shared/board";
import { lineBox, moveBox, type ById } from "../shared/geometry";

/** A step and what it was made against. `was` and `saw` carry words for merging and for older hosts. */
export type Op = {
  add?: Item[];
  change?: Patch[];
  was?: Record<string, string>;
  seen?: Observations;
  remove?: string[];
  saw?: Record<string, string>;
  marks?: Record<string, string>;
};

/** What this step saw, kept with it so Undo and Redo never adopt somebody else's later changes as their own. */
export function observed(op: Op, byId: ById): Op {
  const out = { ...op };
  if (op.change && !op.seen) {
    // A line that settle names twice is seen once, by all that changes of it.
    const patches = new Map<string, Patch>();
    for (const patch of op.change) patches.set(patch.id, { ...patches.get(patch.id), ...patch });
    const seen: Observations = Object.create(null);
    for (const [id, patch] of patches) {
      const item = byId.get(id);
      if (item) seen[id] = seenFields(item, patch);
    }
    out.seen = seen;
  }
  if (op.remove && !op.marks) {
    const items = op.remove.flatMap((id) => byId.get(id) ?? []);
    out.saw ??= sawIn(items);
    out.marks = Object.fromEntries(items.map((item) => [item.id, itemMark(item)]));
    for (const id of op.remove) if (!byId.has(id)) out.marks[id] = "";
  }
  return out;
}

/** Of the items the file left alone (`kept`), those a person is told of: not a line that only follows what it is joined to. */
export function leftAlone(kept: string[], { change = [], remove = [], seen }: Pick<Op, "change" | "remove" | "seen">): string[] {
  const done = new Set([...change.map(({ id }) => id), ...remove]);
  return [...new Set(kept)].filter((id) => ![seen?.[id]?.from, seen?.[id]?.to].some((end) => typeof end === "string" && done.has(end)));
}

export const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

/** The words in these items, by their ids. */
export const sawIn = (items: readonly Item[]): Record<string, string> => Object.fromEntries(items.flatMap((item) => ("text" in item ? [[item.id, item.text]] : [])));

/** Whether `op` leaves the board as it is: only changes, each to what its item has already. */
export const changesNothing = (op: Op, byId: ById) =>
  !op.add?.length &&
  !op.remove?.length &&
  !!op.change?.every((patch) => {
    const item = byId.get(patch.id) as Record<string, unknown> | undefined;
    return item && Object.entries(patch).every(([key, value]) => (value ?? null) === (item[key] ?? null));
  });

/** The Op that takes `op` back, on the board as it is before it. */
export function inverse(op: Op, byId: ById): Op {
  const after = new Map(op.add?.map((item) => [item.id, item]));
  for (const patch of op.change ?? []) {
    const item = after.get(patch.id) ?? byId.get(patch.id);
    if (item) after.set(item.id, { ...item, ...patch } as Item);
  }
  return observed({
    add: op.remove?.flatMap((id) => byId.get(id) ?? []),
    change: op.change?.flatMap((patch) => {
      const item = byId.get(patch.id) as Record<string, unknown> | undefined;
      return item ? [{ id: patch.id, ...Object.fromEntries(Object.keys(patch).filter((key) => key !== "id").map((key) => [key, item[key] ?? null])) }] : [];
    }),
    ...(op.was && { was: Object.fromEntries((op.change ?? []).flatMap((patch) => (typeof patch.text === "string" ? [[patch.id, patch.text]] : []))) }),
    remove: op.add?.map((item) => item.id),
  }, after);
}

/**
 * `op`, an undo or a redo, without what somebody else has changed since: each field that isn't as the step left it (`left`)
 * stays. With it, `left` without those fields, for the way back. Words keep both (`was`). A box and the ends of a line move together. Where all that is left
 * was so before the step too, as the corner a resize held still, there is nothing to do. An item to remove that somebody
 * deleted is gone already, unless it is still on its way there (`adding`). One that was locked since stays as it is, all
 * of it, unless the step is the locking itself: `locked` says there was one.
 */
export function unlessChanged(op: Op, left: Op, byId: ById, adding: ReadonlySet<string>): [op: Op, left: Op, locked: boolean] {
  const made = new Map<string, Record<string, unknown>>();
  for (const patch of left.change ?? []) made.set(patch.id, { ...made.get(patch.id), ...patch });
  const gone = new Set(op.remove?.filter((id) => !byId.has(id) && !adding.has(id)));
  let theirsToo = gone.size > 0;
  let locked = false;
  const mine = (all: Op): Op => ({
    ...all,
    change: all.change?.flatMap((patch) => {
      const item = byId.get(patch.id) as Record<string, unknown> | undefined;
      const was = made.get(patch.id);
      // Somebody deleted it since, unless the step brings it back.
      if (!item && !all.add?.some((added) => added.id === patch.id)) {
        theirsToo = true;
        return [];
      }
      if (!item || !was) return [patch];
      if (item.lock && !("lock" in patch)) {
        theirsToo = locked = true;
        return [];
      }
      const seen = op.seen?.[patch.id] ?? seenFields(was, was);
      const kept = Object.entries(patch).filter(([key]) => key !== "id" && (key === "text" || unchanged(item, seen, key)));
      theirsToo ||= kept.length < Object.keys(patch).length - 1;
      return kept.length ? [{ id: patch.id, ...Object.fromEntries(kept) }] : [];
    }).filter((patch, _, rest) => {
      // A line that only went along with what it is joined to stays where that stays.
      const line = byId.get(patch.id);
      if (line?.kind !== "line" || Object.keys(patch).some((key) => !["id", "x", "y", "w", "h"].includes(key))) return true;
      if (op.seen?.[line.id]?.free !== left.seen?.[line.id]?.free) return true;
      const ends = [line.from, line.to].filter((end) => !!end && made.has(end));
      return !ends.length || ends.some((end) => rest.some(({ id }) => id === end));
    }),
  });
  const now = mine(op);
  const does = now.change?.some((patch) => Object.entries(patch).some(([key, value]) => key !== "id" && (value ?? null) !== (made.get(patch.id)?.[key] ?? null)));
  return [
    { ...now, remove: op.remove?.filter((id) => !gone.has(id)), ...(theirsToo && !does && { change: [] }) },
    { ...mine(left), add: left.add?.filter((item) => !gone.has(item.id)) },
    locked,
  ];
}

/**
 * Copies `items` with remapped ids, groups, and line anchors, offset by (dx, dy).
 * A line joined to another copied item re-anchors to its copy; one joined to anything else detaches where its ends were.
 */
export function remapCopiedItems(
  items: readonly Item[],
  byId: ById,
  {
    idOf,
    groupOf,
    dx,
    dy,
  }: {
    idOf: (id: string) => string | undefined;
    groupOf: (group: string) => string;
    dx: number;
    dy: number;
  },
): Item[] {
  return items.map((item) => {
    const copy = { ...item, id: idOf(item.id)! } as Item;
    if (item.group) copy.group = groupOf(item.group);
    if (copy.kind === "line") {
      Object.assign(copy, lineBox(item as LineItem, byId));
      for (const end of ["from", "to"] as const) {
        const to = copy[end] && idOf(copy[end]);
        if (to) copy[end] = to;
        else delete copy[end];
      }
    }
    Object.assign(copy, moveBox(copy, { dx, dy }));
    return copy;
  });
}

/**
 * Copies of `items`, moved by (dx, dy), on top of the pile from `top`: each with an id of its own, its group a new one,
 * and a line joined to another of them joined to that one's copy. One joined to anything else lets go, where it was.
 */
export function copies(items: readonly Item[], byId: ById, dx: number, dy: number, top: number): Item[] {
  const ordered = [...items].sort((a, b) => a.z - b.z);
  const ids = new Map(ordered.map((item) => [item.id, newId()]));
  const groups = new Map<string, string>();
  return remapCopiedItems(ordered, byId, {
    idOf: (id) => ids.get(id),
    groupOf: (group) => groups.get(group) ?? groups.set(group, newId()).get(group)!,
    dx,
    dy,
  }).map((item, i) => ({ ...item, z: top + 1 + i }));
}

/** A copy's items as the clipboard carries them beside their words: `images` is the data of its pictures that had loaded, by name. */
export const COPIED = "application/x-alto-canvas";
export type Copied = { id: string; items: Item[]; images: Record<string, string> };
/** What such a copy holds. None in any other, and in one with an item that `itemOf` refuses. */
export function copied(data: DataTransfer | null): Copied | undefined {
  try {
    const { id, items, images } = JSON.parse(data!.getData(COPIED)) as Copied;
    const kept = items.map(itemOf).filter((i) => typeof i !== "string");
    const loaded = Object.entries(images).filter(([, src]) => src.startsWith("data:image/"));
    return kept.length === items.length ? { id, items: kept, images: Object.fromEntries(loaded) } : undefined;
  } catch {
    return undefined;
  }
}

/** The changes that move `picked` in the pile: to its top or bottom, or past the next item that way. A locked one stays where it is. */
export function restack(picked: readonly Item[], items: readonly Item[], to: "front" | "forward" | "backward" | "back"): Patch[] {
  const mine = picked.filter((i) => !i.lock).sort((a, b) => a.z - b.z);
  const ids = new Set(mine.map((i) => i.id));
  const rest = items.filter((i) => !ids.has(i.id));
  const below = [...rest].reverse();
  if (!mine.length || !rest.length) return [];
  const up = to === "front" || to === "forward";
  // The one to pass, and the one beyond it, which they stay on this side of.
  const past = to === "forward" ? rest.find((i) => i.z > mine.at(-1)!.z) : to === "backward" ? below.find((i) => i.z < mine[0]!.z) : up ? rest.at(-1)! : rest[0]!;
  if (!past || (to === "front" && past.z < mine[0]!.z) || (to === "back" && past.z > mine.at(-1)!.z)) return [];
  const beyond = to === "forward" ? rest.find((i) => i.z > past.z) : to === "backward" ? below.find((i) => i.z < past.z) : undefined;
  const far = beyond ? beyond.z : past.z + (up ? mine.length + 1 : -mine.length - 1);
  return mine.map((item, i) => ({ id: item.id, z: past.z + ((far - past.z) * (up ? i + 1 : mine.length - i)) / (mine.length + 1) }));
}

/** `items` in batches, each within what one request carries (1 MB). */
export function batches(items: readonly Item[]): Item[][] {
  const all: Item[][] = [];
  let batch: Item[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = JSON.stringify(item).length + 1;
    if (batch.length && bytes + size > 256 * 1024) {
      all.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += size;
  }
  if (batch.length) all.push(batch);
  return all;
}

/** The ids of a remove in batches, each with its words within what one request carries (1 MB). */
export function removals(ids: readonly string[], saw: Record<string, string> = {}): string[][] {
  const all: string[][] = [[]];
  let bytes = 0;
  for (const id of ids) {
    const size = JSON.stringify(saw[id] ?? "").length + 64;
    if (all.at(-1)!.length && bytes + size > 256 * 1024) {
      all.push([]);
      bytes = 0;
    }
    all.at(-1)!.push(id);
    bytes += size;
  }
  return all;
}
