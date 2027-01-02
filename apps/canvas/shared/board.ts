// What a board is, for its host and its page alike: its items, its settings, what each may be,
// and how a command changes it. Plain, so the page takes it without the host's code, and the host, the page's own
// guess at a command it hasn't heard back about, and a board kept in this browser all change a board the same way.

import { byRule, markOf, ruleMark } from "alto-ui/as-seen";
import { lay, layAgain } from "alto-ui/lay";
import { R, lineBox, type ById } from "./geometry";

/** The inks: a line, a pen, words. `ink` is the page's own, dark on a light board and light on a dark one. */
export const COLORS = ["ink", "gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type Color = (typeof COLORS)[number];
/** What fills a shape: nothing, the board's paper, an ink, or its soft sheet. */
export const FILLS = ["none", "paper", ...COLORS.map((c) => `${c}-soft` as const), ...COLORS] as const;
export type Fill = (typeof FILLS)[number];
export const SHAPES = ["rect", "round", "ellipse", "triangle", "diamond", "pentagon", "hexagon", "star"] as const;
export type Shape = (typeof SHAPES)[number];
const DASHES = ["solid", "dash", "dot"] as const;
export type Dash = (typeof DASHES)[number];
/** How a line gets from one end to the other, and what is at an end. */
export const ROUTES = ["straight", "elbow", "curve"] as const;
export type Route = (typeof ROUTES)[number];
export const HEADS = ["none", "arrow", "dot"] as const;
export type Head = (typeof HEADS)[number];
export const FONTS = ["sans", "serif", "mono"] as const;
export type Font = (typeof FONTS)[number];
const ALIGNS = ["left", "center", "right"] as const;
type Align = (typeof ALIGNS)[number];
export const BACKGROUNDS = ["plain", "dots", "grid", "lines"] as const;
export type Background = (typeof BACKGROUNDS)[number];

/**
 * What every item has. `x`, `y`: its top left corner, in board pixels, y growing down; `w`, `h`: its size; `rot`: its
 * turn about its middle, in degrees clockwise; `z`: its place in the pile, higher is nearer. `group`: the items that
 * share one are picked and moved together. `lock`: it stays as it is until unlocked.
 */
type Base = { id: string; x: number; y: number; w: number; h: number; rot: number; z: number; group?: string; lock?: boolean };
/** Words in an item. `size`: in board pixels. `color` auto: the ink that reads on what is under them. */
type Words = { text: string; size: number; font: Font; bold: boolean; italic: boolean; align: Align; color: Color | "auto" };

export type ShapeItem = Base & Words & { kind: "shape"; shape: Shape; fill: Fill; stroke: Color | "none"; sw: number; dash: Dash };
export type NoteItem = Base & Words & { kind: "note"; fill: Fill };
/** Words on the board itself: as wide as `w`, and as tall as they come to. */
export type TextItem = Base & Words & { kind: "text" };
/** A stroke of the pen: `points` are flat [x0, y0, x1, y1, …], each a part of its box, 0 to 1. `hl`: a highlighter's, see-through. */
export type PenItem = Base & { kind: "pen"; points: number[]; color: Color; sw: number; hl: boolean };
/**
 * A line from (x, y) to (x + w, y + h), so `w` and `h` may be less than nothing. `from`, `to`: the item an end is
 * joined to, which it then follows. The box keeps the position of any free end as the joined end moves.
 */
export type LineItem = Base & { kind: "line"; from?: string; to?: string; route: Route; start: Head; end: Head; color: Color; sw: number; dash: Dash };
/** A picture: `image` names its data, kept beside the board (the `image` command, and the file's `image` method). */
type ImageItem = Base & { kind: "image"; image: string };
export type Item = ShapeItem | NoteItem | TextItem | PenItem | LineItem | ImageItem;
export type Kind = Item["kind"];
export const KINDS = ["shape", "note", "text", "pen", "line", "image"] as const satisfies readonly Kind[];

/** A change to one item: its id, and the fields that change. null takes an optional one (group, lock, from, to) away. */
export type Patch = { id: string } & { [key: string]: unknown };

/** The board's own settings, the same for everyone on it. The last block is what a new item starts as. */
export type Settings = {
  bg: Background;
  /** The grid's step, in board pixels: what the background shows and what snapping keeps to. */
  grid: number;
  snap: boolean;
  /** Lines that show, and catch, when an item being moved lines up with another. */
  guides: boolean;
  penColor: Color;
  penSize: number;
  markerColor: Color;
  markerSize: number;
  fill: Fill;
  stroke: Color | "none";
  strokeSize: number;
  noteFill: Fill;
  textSize: number;
  font: Font;
  lineColor: Color;
  lineRoute: Route;
  lineEnd: Head;
};

/** An item in someone's hand: its place, the size its words take on with it, and for a line's end what it is joined to (null: nothing). */
export type LiveBox = { x: number; y: number; w?: number; h?: number; rot?: number; size?: number; from?: string | null; to?: string | null };
/** The most items of one person's selection, and of their drag, the others are shown. */
export const MAX_PRESENT = 200;
/** What a page says of the person on it, whole each time: Statewire's context, which the file keeps nowhere. */
export type Presence = {
  /** The page's own name for itself, by which it leaves itself out of what it draws. Nothing else goes by it. */
  tab: string;
  cursor?: { x: number; y: number };
  /** The items they have picked. */
  selection: string[];
  /** Where the items in hand are, before the drag, resize or turn is done and saved. */
  live?: Record<string, LiveBox>;
  /** The item they are drawing, not on the board yet; a pen stroke comes once it is done. */
  drawing?: Item;
};
/**
 * Someone on the board now: one per connection, which the file names, with the person the platform verified. The page
 * shows their account's name; `name` is for one that has none. `agent`: no person, but an agent at work here through the
 * board's MCP server. It has no `user`, so nobody's name is ever put on it, and its own the page asks for
 * (AgentNames), since not everyone on the board may see it.
 */
export type Peer = Presence & { id: string; user: string; name: string; color: Color; agent?: true };
/** What the agents on the board call themselves, by their peer's id: those the person who asks may see. `unverified`: nobody checked it. */
export type AgentNames = Record<string, { name: string; unverified: boolean }>;

/** `missing`: the pictures that items show and whose data the file no longer has (it keeps MAX_IMAGES). A page that has it sends it. */
export type State = { items: Item[]; settings: Settings; peers?: Peer[]; missing?: string[] };

/** The pictures `items` show, by name. */
export const shownIn = (items: readonly Item[]): Set<string> => new Set(items.flatMap((i) => (i.kind === "image" ? [i.image] : [])));

/** The most a board keeps, so the page can hold it all: items, the numbers in all its pen strokes, and pictures. */
export const MAX_ITEMS = 3000;
export const MAX_POINTS = 2000;
export const MAX_BOARD_POINTS = 600_000;
/** The most characters of one item's words. */
export const MAX_CHARS = 4000;
export const MAX_IMAGES = 60;
/** A picture's data, as a data: URL: a request carries 1 MB at most. */
export const MAX_IMAGE_CHARS = 800_000;
/** How far from the board's middle anything is, either way. */
export const FAR = 100_000;
export const SIZES = [12, 14, 16, 20, 24, 32, 48, 64, 96];
export const GRIDS = [8, 16, 24, 32, 48, 64];

type Field = { ok: (v: unknown) => boolean; says: string; def?: unknown; optional?: true };
const num = (min: number, max: number, says = `a number from ${min} to ${max}`, def?: number): Field => ({ ok: (v) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max, says, def });
const one = (list: readonly unknown[], def?: unknown): Field => ({ ok: (v) => list.includes(v), says: `one of ${list.join(", ")}`, def });
const flag = (def = false): Field => ({ ok: (v) => typeof v === "boolean", says: "true or false", def });
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const name: Field = { ok: (v) => typeof v === "string" && ID.test(v), says: "1 to 40 letters, digits, dashes or underscores" };
/** A field an item may go without: it has no value when nobody says. */
const maybe = (f: Field): Field => ({ ...f, def: undefined, optional: true });
const place = (def?: number) => num(-FAR, FAR, `a number of board pixels, within ${FAR} of the middle`, def);
/** The widest and tallest an item may be. */
export const MAX_SIDE = 20_000;
const side = (def?: number) => num(1, MAX_SIDE, `a size from 1 to ${MAX_SIDE} board pixels`, def);

const base = (w?: number, h?: number): Record<string, Field> => ({
  id: name,
  x: place(0),
  y: place(0),
  w: side(w),
  h: side(h),
  rot: num(-360, 360, "a turn from -360 to 360 degrees", 0),
  z: maybe(num(-1e9, 1e9)),
  group: maybe(name),
  lock: maybe(flag()),
});
const words = (size: number, align: Align): Record<string, Field> => ({
  text: { ok: (v) => typeof v === "string" && v.length <= MAX_CHARS, says: `text of at most ${MAX_CHARS} characters`, def: "" },
  size: num(6, 400, "a text size from 6 to 400", size),
  font: one(FONTS, "sans"),
  bold: flag(),
  italic: flag(),
  align: one(ALIGNS, align),
  color: one(["auto", ...COLORS], "auto"),
});
const pen = num(0.5, 64, "a line width from 0.5 to 64");

/** Each kind's fields: what one may be, and what it is when nobody says. */
const FIELDS: Record<Kind, Record<string, Field>> = {
  shape: { ...base(160, 120), ...words(16, "center"), shape: one(SHAPES, "round"), fill: one(FILLS, "blue-soft"), stroke: one(["none", ...COLORS], "none"), sw: { ...pen, def: 2 }, dash: one(DASHES, "solid") },
  note: { ...base(200, 200), ...words(16, "left"), fill: one(FILLS, "yellow-soft") },
  text: { ...base(240, 28), ...words(20, "left") },
  pen: {
    ...base(),
    points: { ok: (v) => Array.isArray(v) && v.length >= 2 && v.length <= MAX_POINTS && v.length % 2 === 0 && v.every((n) => typeof n === "number" && n >= 0 && n <= 1), says: `2 to ${MAX_POINTS} numbers from 0 to 1, as [x0, y0, x1, y1, ...] across its box` },
    color: one(COLORS, "ink"),
    sw: { ...pen, def: 3 },
    hl: flag(),
  },
  line: {
    ...base(),
    w: place(160),
    h: place(0),
    from: maybe(name),
    to: maybe(name),
    route: one(ROUTES, "straight"),
    start: one(HEADS, "none"),
    end: one(HEADS, "arrow"),
    color: one(COLORS, "ink"),
    sw: { ...pen, def: 2 },
    dash: one(DASHES, "solid"),
  },
  image: { ...base(320, 240), image: name },
};

/** What `fields` make of `raw`: only its own fields, each checked, with what nobody said filled in. A string is what is wrong, in words. */
function checked(what: string, fields: Record<string, Field>, raw: Record<string, unknown>, out: Record<string, unknown>): Record<string, unknown> | string {
  for (const [key, f] of Object.entries(fields)) {
    const v = raw[key] ?? f.def;
    if (v === undefined) {
      if (f.optional) continue;
      return `${what} needs ${key}: ${f.says}.`;
    }
    if (!f.ok(v)) return `${what}'s ${key} is ${f.says}.`;
    out[key] = Array.isArray(v) ? [...v] : v;
  }
  return out;
}

/**
 * The item the board keeps of what it was sent: only its kind's fields, each checked, so nothing else the sender put in
 * it is stored or sent on. What nobody said is filled in, but for its id, and its `z`, which the board gives. A string
 * is what is wrong with it, in words.
 */
export function itemOf(raw: unknown): Item | string {
  const from = (raw ?? {}) as Record<string, unknown>;
  const kind = from.kind as Kind;
  if (!KINDS.includes(kind)) return `An item's kind is one of ${KINDS.join(", ")}.`;
  return checked(`A ${kind}`, FIELDS[kind], from, { kind }) as Item | string;
}

/** The fields an item of a kind has. */
export const fieldsOf = (kind: Kind): string[] => Object.keys(FIELDS[kind]);

/** `item` with `patch` made in it: its kind and id stay, and a null takes an optional field away. A string is what is wrong. */
function patched(item: Item, patch: Patch): Item | string {
  const next: Record<string, unknown> = { ...item };
  for (const [key, v] of Object.entries(patch)) {
    if (key === "id" || key === "kind") continue;
    if (v === null) delete next[key];
    else next[key] = v;
  }
  return itemOf(next);
}

const SETTINGS: Record<keyof Settings, Field> = {
  bg: one(BACKGROUNDS, "dots"),
  grid: num(4, 200, "a grid step from 4 to 200", 24),
  snap: flag(),
  guides: flag(true),
  penColor: one(COLORS, "ink"),
  penSize: { ...pen, def: 3 },
  markerColor: one(COLORS, "yellow"),
  markerSize: { ...pen, def: 18 },
  fill: one(FILLS, "blue-soft"),
  stroke: one(["none", ...COLORS], "none"),
  strokeSize: { ...pen, def: 2 },
  noteFill: one(FILLS, "yellow-soft"),
  textSize: num(6, 400, "a text size from 6 to 400", 20),
  font: one(FONTS, "sans"),
  lineColor: one(COLORS, "ink"),
  lineRoute: one(ROUTES, "straight"),
  lineEnd: one(HEADS, "arrow"),
};

/** A new board's settings. */
export const DEFAULTS = checked("", SETTINGS, {}, {}) as Settings;

/** The settings in `raw` that are settings, each checked. A string is what is wrong. */
export function settingsOf(raw: unknown): Partial<Settings> | string {
  const from = (raw ?? {}) as Record<string, unknown>;
  const fields = Object.fromEntries(Object.entries(SETTINGS).filter(([key]) => from[key] !== undefined && from[key] !== null));
  return checked("The board", fields, from, {}) as Partial<Settings> | string;
}

/** The numbers in an item's stroke, if it is one. */
export const pointsOf = (item: Item) => (item.kind === "pen" ? item.points.length : 0);

/**
 * Makes `items` the list `next`, place by place. Never a new list in its stead, which goes to every page whole, with all
 * the strokes that stay where they are. For the lowest of many short notes that is less than the places are, by about
 * a fifth.
 */
function put(items: Item[], next: readonly Item[]): void {
  for (const [i, item] of next.entries()) if (items[i] !== item) items[i] = item;
  if (items.length > next.length) items.splice(next.length);
}

/** Lowest first, as they are painted. A board is nearly always in order already. */
function pile(state: State) {
  const { items } = state;
  for (let i = 1; i < items.length; i++) if (items[i]!.z < items[i - 1]!.z) return put(items, [...items].sort((a, b) => a.z - b.z));
}

/** Adds `items`, each checked already, to the board: one whose id is there adds nothing. Answers those added. */
export function addItems(state: State, items: Item[]): Item[] {
  const there = new Set(state.items.map((i) => i.id));
  const added = items.filter((i) => !there.has(i.id) && there.add(i.id));
  state.items.push(...added);
  pile(state);
  return added;
}

/** Missing optional fields travel as null. A stroke's points travel only in the change itself. */
const valueOf = (value: unknown) => Array.isArray(value) ? markOf(value) : value ?? null;

/** An omitted observation is an older command. A change already there can go through again. */
function conflicts(now: unknown, seen: unknown, next?: unknown): boolean {
  if (seen === undefined) return false;
  const value = valueOf(now);
  return value !== seen && (next === undefined || value !== valueOf(next));
}

/** An item's or the settings' fields, as they are or as a change names them. */
type Fields = Readonly<Record<string, unknown>>;
declare const SEEN: unique symbol;
/** What a change saw: the value each field it depends on had. Only `seenFields` makes one, so which fields those are is decided in one place. */
export type Seen = Fields & { readonly [SEEN]: true };
export type Observations = Record<string, Seen>;
const box = ["x", "y", "w", "h", "rot"] as const;
const geometry = [...box, "points", "from", "to"];

/** The page fits word heights and joined lines' boxes. A joined line still keeps any free end. */
const fittedFields = (item: Fields): string[] => (item.kind === "note" || item.kind === "text" ? ["h"] : item.kind === "line" && (item.from || item.to) ? ["x", "y", "w", "h"] : []);

/** The rule of a page's marks: what `freeEnds` and `itemMark` make of an item. Another number with each change of it. */
const RULE = 4;

/** Compare the ends together, including when two people let go of the same joined end. */
function freeEnds(item: Fields) {
  if (item.kind !== "line") return;
  const { from, to, x, y, w, h } = item as unknown as LineItem;
  return ruleMark(RULE, [from || [x, y], to || [R(x + w), R(y + h)]]);
}

/** The free ends a page saw, where its marks are of this rule. */
const freeSeen = ({ free }: Seen) => (byRule(RULE, free) ? free : undefined);

/** Whether this field, and the others of its place and size that the page changed with it, still have the values it saw. */
export function unchanged(now: Fields, seen: Seen, key: string): boolean {
  const changed = (field: string) => conflicts(now[field], seen[field]);
  return geometry.includes(key) ? !geometry.some(changed) && !conflicts(freeEnds(now), freeSeen(seen)) : !changed(key);
}

/** What a change depends on: the fields it makes another. Words have their own base for merging, and the height of a note or a text, which its words change too, goes with its width. */
export function seenFields(now: Fields, patch: Fields): Seen {
  const keys = new Set(Object.keys(patch));
  keys.delete("id");
  keys.delete("text");
  let free;
  if (geometry.some((key) => keys.has(key))) {
    if (now.kind === "line") {
      keys.add("from").add("to");
      if (now.from || now.to) free = freeEnds(now);
    }
    if (keys.has("w") || now.kind === "line") for (const key of fittedFields(now)) keys.delete(key);
  }
  const seen = Object.fromEntries([...keys].map((key) => [key, valueOf(now[key])]));
  if (free) seen.free = free;
  return seen as Seen;
}

/** A remove checks every field except those the page fits itself. */
export const itemMark = (item: Item) => {
  const but = fittedFields(item);
  const values = fieldsOf(item.kind).filter((key) => !but.includes(key)).map((key) => (item as Fields)[key]);
  if (but.length && item.kind === "line" && !(item.from && item.to)) values.push(freeEnds(item));
  return ruleMark(RULE, [item.kind, ...values]);
};

/** `marks`: "" for an item that wasn't there. One of another build's rule says nothing, and only the words are looked at. */
function stays(item: Item, saw?: Record<string, string>, marks?: Record<string, string>) {
  const mark = marks?.[item.id];
  return ("text" in item && typeof saw?.[item.id] === "string" && item.text !== saw[item.id]) || mark === "" || (byRule(RULE, mark) && mark !== itemMark(item));
}

/** What the board can still take of a checked settings patch. */
export function changeSettings(settings: Settings, patch: Partial<Settings>, seen?: Seen): string[] {
  const kept: string[] = [];
  const now: Record<string, unknown> = settings;
  for (const [key, value] of Object.entries(patch)) {
    if (conflicts(now[key], seen?.[key], value)) kept.push(key);
    else now[key] = value;
  }
  return kept;
}

/**
 * Makes each patch in the item it names, in place and only in the fields it names, so a stroke that moves keeps its
 * points as they are. One for an item that is gone changes nothing. `was`: the words of an item, by its id, that its new
 * ones were changed from: what somebody else wrote since stays (alto-ui/lay), and where there is no room for both nothing
 * of that item changes. `again`: these changes may be on the board already (a board in one browser, alto-ui/shared-kept).
 * `seen`: what the page changed each field from. `detaching`: let go only of items the preceding remove took away.
 * Answers the items changed and in `kept` those with fields left alone, except what the page refits after saving words.
 * `below` names those whose writer's first words went below somebody else's (lay). A bad patch answers what is wrong, and none is made.
 */
export function changeItems(state: State, patches: Patch[], was: Record<string, string> = {}, again = false, seen?: Observations, detaching = false): { items: Item[]; below: string[]; kept: string[] } | string {
  const below: string[] = [];
  const kept: string[] = [];
  const byId = new Map(state.items.map((item) => [item.id, item]));
  const made = new Map<Item, { next: Item; keys: Set<string> }>();
  const worded = new Set<Item>();
  for (const patch of patches) {
    const item = byId.get(patch?.id);
    if (!item) {
      if (patch && seen?.[patch.id]) kept.push(patch.id);
      continue;
    }
    const before = made.get(item);
    // A page sends an item twice only to move it (settle). Its words are compared letter by letter each time.
    if ("text" in patch && worded.size === worded.add(item).size) return "Change an item's words once in a change.";
    const now = before?.next ?? item;
    const both = typeof patch.text === "string" && "text" in now && typeof was?.[item.id] === "string" ? (again ? { text: layAgain(was[item.id]!, patch.text, now.text) } : lay(was[item.id]!, patch.text, now.text)) : undefined;
    if (both && both.text.length > MAX_CHARS && (patch.text as string).length <= MAX_CHARS) continue;
    const next = patched(now, both ? { ...patch, text: both.text } : patch);
    if (typeof next === "string") return next;
    if (both && "below" in both && both.below) below.push(item.id);
    made.set(item, { next, keys: new Set([...(before?.keys ?? []), ...Object.keys(patch)]) });
  }
  for (const [item, { next, keys }] of made) {
    const to = item as Record<string, unknown>;
    const from = next as Record<string, unknown>;
    // Compare once, against the final box: settle can name a line twice.
    const saw = seen?.[item.id];
    if (saw) {
      const changed = (key: string) => conflicts(to[key], saw[key], keys.has(key) ? from[key] ?? null : undefined);
      const moved = geometry.some(changed) || conflicts(freeEnds(item), freeSeen(saw), freeEnds(next));
      const refit = keys.has("text") ? fittedFields(item) : [];
      let skipped = false;
      for (const key of keys) {
        if (key === "id" || key === "text") continue;
        if (geometry.includes(key) ? moved : changed(key)) {
          keys.delete(key);
          if (!refit.includes(key)) skipped = true;
        }
      }
      if (skipped) kept.push(item.id);
    }
    if (detaching && item.kind === "line") {
      // Of what is gone it lets go wherever it is by now, and of what stayed it doesn't.
      for (const end of ["from", "to"] as const) if (!from[end] && item[end]) keys[byId.has(item[end]) ? "delete" : "add"](end);
      if (!keys.has("from") && !keys.has("to")) for (const key of geometry) keys.delete(key);
    }
    if (saw && keys.size === 1 && keys.has("id")) {
      made.delete(item);
      continue;
    }
    for (const key of keys) {
      if (key === "id" || key === "kind") continue;
      if (Object.hasOwn(from, key)) to[key] = from[key];
      else delete to[key];
    }
  }
  pile(state);
  return { items: [...made.keys()], below, kept };
}

/**
 * `op` with the lines it leaves behind kept true: a line joined to something that moves keeps where its ends came to,
 * and one joined to something removed lets go of it and stays where it was.
 */
export function settle<T extends { change?: Patch[]; remove?: string[]; saw?: Record<string, string>; marks?: Record<string, string> }>(op: T, items: readonly Item[], byId: ById): T & { change?: Patch[] } {
  // One somebody changed since stays, with the lines joined to it.
  const removed = new Set(op.remove?.filter((id) => {
    const item = byId.get(id);
    return item ? !stays(item, op.saw, op.marks) : op.saw?.[id] === undefined;
  }));
  const after = new Map(byId);
  const moved = new Set<string>();
  for (const patch of op.change ?? []) {
    const item = after.get(patch.id);
    if (!item) continue;
    after.set(patch.id, { ...item, ...patch } as Item);
    // Leave a stationary item's lines as stored, which need not be where they are drawn.
    if (box.some((key) => key in patch && patch[key] !== item[key])) moved.add(patch.id);
  }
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

/** Takes away unchanged items. Older pages name only the words they saw. Answers the ids that went. */
export function removeItems(state: State, ids: string[], saw: Record<string, string> = {}, marks?: Record<string, string>): string[] {
  const gone = new Set(ids);
  for (const item of state.items) if (gone.has(item.id) && stays(item, saw, marks)) gone.delete(item.id);
  const removed = state.items.filter((i) => gone.has(i.id)).map((i) => i.id);
  if (removed.length) put(state.items, state.items.filter((i) => !gone.has(i.id)));
  return removed;
}
