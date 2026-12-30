// What a person does to a board, as the commands it becomes: one step of undo is an Op and the Op that takes it back.
// Here too is what keeps a step whole: lines that stay true to what they are joined to, copies with names of their
// own, and places in the pile.
import { itemOf, type Item, type LineItem, type Patch } from "../shared/board";
import { R, endsOf, type ById } from "../shared/geometry";

/** Items to add, then changes to make, then ids to remove. `was`: the words each new text in `change` was changed from, by the item's id, so what somebody else wrote since stays. */
export type Op = { add?: Item[]; change?: Patch[]; was?: Record<string, string>; remove?: string[]; /** The words each item in `remove` had, by its id: one somebody else has written in since stays. */ saw?: Record<string, string> };

export const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 16);

/** The words in these items, by their ids. */
export const sawIn = (items: readonly Item[]): Record<string, string> => Object.fromEntries(items.flatMap((item) => ("text" in item ? [[item.id, item.text]] : [])));

/** The Op that takes `op` back, on the board as it is before it. */
export function inverse(op: Op, byId: ById): Op {
  return {
    add: op.remove?.flatMap((id) => byId.get(id) ?? []),
    change: op.change?.flatMap((patch) => {
      const item = byId.get(patch.id) as Record<string, unknown> | undefined;
      return item ? [{ id: patch.id, ...Object.fromEntries(Object.keys(patch).filter((key) => key !== "id").map((key) => [key, item[key] ?? null])) }] : [];
    }),
    ...(op.was && { was: Object.fromEntries((op.change ?? []).flatMap((patch) => (typeof patch.text === "string" ? [[patch.id, patch.text]] : []))) }),
    remove: op.add?.map((item) => item.id),
    ...(op.add && { saw: sawIn(op.add) }),
  };
}

/** Where a line is, as its ends are now: what is kept of it, for when what it is joined to is gone. */
const lineBox = (line: LineItem, byId: ById) => {
  const { a, b } = endsOf(line, byId);
  return { x: R(a.x), y: R(a.y), w: R(b.x - a.x), h: R(b.y - a.y) };
};

/**
 * `op` with the lines it leaves behind kept true: a line joined to something that moves keeps where its ends came to,
 * and one joined to something removed lets go of it and stays where it was.
 */
export function settle(op: Op, items: readonly Item[], byId: ById): Op {
  // One somebody has written in since `saw` stays, with the lines joined to it.
  const removed = new Set(op.remove?.filter((id) => op.saw?.[id] === undefined || op.saw[id] === (byId.get(id) as { text?: string } | undefined)?.text));
  const after = new Map(byId);
  for (const patch of op.change ?? []) {
    const item = after.get(patch.id);
    if (item) after.set(patch.id, { ...item, ...patch } as Item);
  }
  const moved = new Set((op.change ?? []).filter((p) => ["x", "y", "w", "h", "rot"].some((key) => key in p)).map((p) => p.id));
  const more: Patch[] = [];
  for (const item of items) {
    if (item.kind !== "line" || removed.has(item.id)) continue;
    const line = after.get(item.id) as LineItem;
    const lost = { ...(line.from && removed.has(line.from) ? { from: null } : {}), ...(line.to && removed.has(line.to) ? { to: null } : {}) };
    if (Object.keys(lost).length) more.push({ id: line.id, ...lineBox(item, byId), ...lost });
    else if ((line.from && moved.has(line.from)) || (line.to && moved.has(line.to))) more.push({ id: line.id, ...lineBox(line, after) });
  }
  return more.length ? { ...op, change: [...(op.change ?? []), ...more] } : op;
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
    copy.x = R(copy.x + dx);
    copy.y = R(copy.y + dy);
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

/** The changes that move `picked` in the pile: to its top or bottom, or past the next item that way. */
export function restack(picked: readonly Item[], items: readonly Item[], to: "front" | "forward" | "backward" | "back"): Patch[] {
  const ids = new Set(picked.map((i) => i.id));
  const mine = [...picked].sort((a, b) => a.z - b.z);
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
