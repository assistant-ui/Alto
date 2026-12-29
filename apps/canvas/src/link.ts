// A board shared by a link (main.tsx LinkBoard): one text in the Alto cloud with no owner, which anyone who has the
// link opens and changes, signed in or not (@alto-os/sdk LiveText). A write replaces the whole text and the last one
// wins, so two people changing the board at once would undo each other: here is what keeps both. The text carries
// when each item was last changed and what was removed, and what arrives is merged with what is here, item by item,
// the newer winning. A stamp is never behind what the page has seen (stampNow), whatever its clock says, a tie goes
// the same way on every page, and a stamp read from the text is held to when the cloud stored it (parse). A page whose
// merge has more than what it was sent writes it back, so everyone ends on the same board.
//
// Anyone with the link writes its text, stamps and all, so the cloud orders the writes: it says when it stored each
// text (LiveText.at), later for each write and the same for every page, and a stamp is read as no later than that.
// A stamp far ahead (1e15) is read as the time it was written, so the next change made anywhere still wins over it,
// and a board that holds one opens as if it had been written then.
import { DEFAULTS, itemOf, settingsOf, type Item, type Settings } from "../shared/board";

/**
 * A board as its link's text has it. `at`: when each item was last changed, by its id (ms). `gone`: when one was
 * removed. `images`: each picture's data, by the name its item has: the text holds those an item shows.
 */
export type Linked = { items: Item[]; settings: Settings; settingsAt: number; at: Record<string, number>; gone: Record<string, number>; images: Record<string, string> };

/** The most a link's text holds, a little under the cloud's 512 KB, in characters. */
export const LINK_CHARS = 480_000;
/** The longest a picture's data is on a board shared by link, so a few fit beside the drawing. */
export const LINK_IMAGE_CHARS = 90_000;
/** How many removals are remembered: enough that someone away for a while doesn't bring back what was removed. */
const GONE = 1000;

export const EMPTY: Linked = { items: [], settings: DEFAULTS, settingsAt: 0, at: {}, gone: {}, images: {} };

const record = <T,>(v: unknown, read: (x: unknown) => T | undefined): Record<string, T> =>
  Object.fromEntries(
    Object.entries((v ?? {}) as Record<string, unknown>).flatMap(([k, x]) => {
      const r = read(x);
      return r === undefined ? [] : [[k, r] as const];
    }),
  );
/**
 * The most a stamp is read as from a cloud that doesn't say when it stored the text (ms, the year 33658): one more is
 * still more. Never this page's clock: pages' clocks differ, and pages that read one text differently part ways.
 */
const MAX_STAMP = 1e15;
/** A stamp read from a text the cloud stored at `at`: a whole number, no later than `at`. */
const stampOf = (at: number) => (x: unknown) => (typeof x === "number" && x >= 0 ? Math.min(Math.floor(x), at) : undefined);

/** By name, so the same entries are the same text whoever writes them. */
const sorted = <T,>(entries: [string, T][]) => Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
/** Lowest first, and two at the same height by name: the same board is in the same order on every page. */
const piled = (items: Item[]) => [...items].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));

/**
 * The board a text is, with what isn't a board's left out: any text opens, an empty or a strange one as an empty board.
 * `at`: when the cloud stored it (LiveText.at), what no stamp in it is read as later than.
 */
export function parse(text: string, at = MAX_STAMP): Linked {
  let raw: Partial<Record<keyof Linked, unknown>> = {};
  try {
    raw = (JSON.parse(text) ?? {}) as typeof raw;
  } catch {
    // Not a board's text: an empty board.
  }
  const items = (Array.isArray(raw.items) ? raw.items : []).flatMap((item) => {
    const made = itemOf(item);
    return typeof made === "string" || made.z === undefined ? [] : [made];
  });
  const settings = settingsOf(raw.settings);
  const isString = (x: unknown) => (typeof x === "string" ? x : undefined);
  const stamp = stampOf(Math.min(at, MAX_STAMP));
  return { items: piled(items), settings: { ...DEFAULTS, ...(typeof settings === "string" ? {} : settings) }, settingsAt: stamp(raw.settingsAt) ?? 0, at: record(raw.at, stamp), gone: record(raw.gone, stamp), images: record(raw.images, isString) };
}

/**
 * The text of a board: its items and settings, the pictures its items show, and the newest removals. The same board
 * is the same text on every page, so a page can tell whether what it was sent lacks anything it has.
 */
export function textOf(board: Linked): string {
  const shown = new Set(board.items.flatMap((i) => (i.kind === "image" ? [i.image] : [])));
  const here = new Set(board.items.map((i) => i.id));
  const gone = Object.entries(board.gone).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, GONE);
  return JSON.stringify({
    items: piled(board.items).map((item) => sorted(Object.entries(item))),
    settings: sorted(Object.entries(board.settings)),
    settingsAt: board.settingsAt,
    at: sorted(Object.entries(board.at).filter(([id]) => here.has(id))),
    gone: sorted(gone),
    images: sorted(Object.entries(board.images).filter(([id]) => shown.has(id))),
  });
}

/**
 * The stamp for a change made here now: `clock`, or past every stamp this page has seen if that is later. Pages'
 * clocks differ, and a page whose clock is behind would otherwise lose each change and removal to older ones from a
 * page whose clock is ahead. `clock`: the cloud's as this page can tell it (LinkBoard), never past when the cloud will
 * store this change, so every page reads the stamp as this page made it; this page's own from a cloud that doesn't say.
 */
export function stampNow(board: Linked, clock = Date.now()): number {
  let seen = board.settingsAt;
  for (const t of Object.values(board.at)) seen = Math.max(seen, t);
  for (const t of Object.values(board.gone)) seen = Math.max(seen, t);
  return Math.max(Math.floor(clock), seen + 1);
}

/** An item's or the settings' text, the same on every page: what breaks a tie between two versions stamped alike. */
const versionOf = (o: object) => JSON.stringify(sorted(Object.entries(o)));

/**
 * Whether `theirs` wins over `mine`, stamped `tb` and `ta`: the newer, and of two stamped alike (two pages that both
 * stamped one past what they had seen) the one whose text sorts later, so every page picks the same one. The same
 * version stays the one here, so nothing that didn't change is drawn again.
 */
const theirsWins = (ta: number, tb: number, mine: object, theirs: object) => tb > ta || (tb === ta && mine !== theirs && versionOf(theirs) > versionOf(mine));

/**
 * `mine` and `theirs` as one board: each item as whoever changed it last has it, one removed after its last change
 * gone, the settings of whoever set them last; a tie goes the same way on every page (theirsWins).
 */
export function merge(mine: Linked, theirs: Linked): Linked {
  const gone: Record<string, number> = { ...mine.gone };
  for (const [id, t] of Object.entries(theirs.gone)) gone[id] = Math.max(gone[id] ?? 0, t);
  const a = new Map(mine.items.map((i) => [i.id, i]));
  const b = new Map(theirs.items.map((i) => [i.id, i]));
  const at: Record<string, number> = {};
  const items: Item[] = [];
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const ta = a.has(id) ? (mine.at[id] ?? 0) : -1;
    const tb = b.has(id) ? (theirs.at[id] ?? 0) : -1;
    const t = Math.max(ta, tb);
    // Removed since it last changed: gone. Changed since it was removed (an undo put it back): the removal is forgotten.
    if ((gone[id] ?? -1) >= t) continue;
    delete gone[id];
    items.push(a.has(id) && b.has(id) ? (theirsWins(ta, tb, a.get(id)!, b.get(id)!) ? b.get(id)! : a.get(id)!) : tb > ta ? b.get(id)! : a.get(id)!);
    at[id] = t;
  }
  const newer = theirsWins(mine.settingsAt, theirs.settingsAt, mine.settings, theirs.settings);
  return { items: piled(items), settings: newer ? theirs.settings : mine.settings, settingsAt: newer ? theirs.settingsAt : mine.settingsAt, at, gone, images: { ...theirs.images, ...mine.images } };
}
