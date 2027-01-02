// How a board the AI makes appears: an agent's cursor draws each item, dragging a box or a note open, writing its words
// and pulling an arrow from one box to the next. Only the drawing is here: the items are on the board whole from the
// moment each is begun, so a page that closes halfway leaves nothing half made.
//
// It costs the board no messages. An item the AI made says so in its id (madeId), and every page draws the ones it sees
// arrive with a cursor of its own, so everyone on the board, by the file or by a link, sees the agent at work.
//
// The drawing keeps up with the model. Each stroke has a natural time; with more waiting than LAG_MS of it the cursor
// goes faster, and once the model is done the rest is spread over LAST_MS.
import type { Item } from "../shared/board";
import { endsOf, linePath, type ById, type Pt } from "../shared/geometry";
import { newId } from "./ops";

/** How far behind the model the cursor may be, and how long after its last word the board is finished (ms). */
const LAG_MS = 700;
const LAST_MS = 1000;
/** A cursor with nothing left to draw stays this long. */
const REST_MS = 700;
/** The natural time of the way to an item, of its stroke, and of a letter of its words (ms). Words go on while the cursor moves on. */
const WAY_MS = 170;
const STROKE_MS = { shape: 260, note: 260, text: 260, line: 210 };
const LETTER_MS = 12;

const MADE = /^ai-[0-9a-f]{16}-\d+$/;
/** Names for the items of one board the AI makes. */
export function madeIds(): () => string {
  const run = newId();
  let n = 0;
  return () => `ai-${run}-${++n}`;
}
const isMade = (id: string) => MADE.test(id);

const CALM = matchMedia("(prefers-reduced-motion: reduce)");
/** Whether items just appear: for a person who asked for less motion, and in a page nobody sees, which draws no frames. */
export const still = () => CALM.matches || document.hidden;

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
const strokeMs = (item: Item) => STROKE_MS[item.kind as keyof typeof STROKE_MS] ?? 260;
const naturalMs = (item: Item) => WAY_MS + strokeMs(item);
const wordsOf = (item: Item) => ("text" in item ? item.text : "");

/** The agent's cursor, and how much there is of each item being drawn: its stroke from 0 to 1, and its letters. */
export type Drawing = { cursor?: Pt; parts: ReadonlyMap<string, { stroke: number; letters: number }> };
export const NOTHING: Drawing = { parts: new Map() };

const pen = document.createElementNS("http://www.w3.org/2000/svg", "path");
/** Where the cursor is on an item, `t` of its stroke done: on its corner as it is dragged open, along its words, or along the line. */
function along(item: Item, t: number, byId: ById): Pt {
  if (item.kind === "line") {
    const { a, b, flat } = endsOf(item, byId);
    pen.setAttribute("d", linePath(a, b, item.route, flat).d);
    return pen.getPointAtLength(pen.getTotalLength() * t);
  }
  if (item.kind !== "text") return { x: item.x + item.w * t, y: item.y + item.h * t };
  // Words are about half as wide as they are tall, and stand in the middle of a title.
  const w = Math.min(item.w, item.text.length * item.size * 0.52);
  const x = item.align === "center" ? item.x + (item.w - w) / 2 : item.x;
  return { x: x + w * t, y: item.y + item.h * 0.7 };
}

/** The agent at work on one page. */
export class Drawer {
  /** Items this page has no more drawing to do for: there when it opened, or drawn. */
  readonly #settled: Set<string>;
  readonly #waiting: Item[] = [];
  #now?: { item: Item; from: Pt; at: number };
  /** Items whose stroke is done and whose words are still being written. */
  readonly #writing = new Map<string, { item: Item; letters: number }>();
  /** Every item it was given, for one the page has yet to hear is on the board. */
  readonly #given = new Map<string, Item>();
  #cursor?: Pt;
  #restSince = 0;
  #last = 0;
  /** On the page that asks: what the model has written and isn't on the board yet. Taken one at a time, as the cursor gets to it. */
  #source?: { left: () => readonly Item[]; next: () => Item | undefined; by?: number };

  constructor(there: readonly Item[]) {
    this.#settled = new Set(there.map((i) => i.id));
  }

  /** Whether an item is on the board and its drawing hasn't come to it: it isn't shown yet. */
  unseen(id: string): boolean {
    return isMade(id) && !this.#settled.has(id) && !still();
  }

  /** The board as it is now: what the AI made and this page hasn't seen waits its turn. */
  see(items: readonly Item[]) {
    for (const item of items) {
      if (!isMade(item.id) || this.#settled.has(item.id) || this.#now?.item.id === item.id || this.#writing.has(item.id)) continue;
      if (still()) this.#settled.add(item.id);
      else if (!this.#given.has(item.id)) this.#waiting.push(item);
      this.#given.set(item.id, item);
    }
  }

  /** The cursor waits at `cursor` for what the model writes. */
  start(cursor: Pt, left: () => readonly Item[], next: () => Item | undefined) {
    this.#source = { left, next };
    if (!still()) this.#cursor = cursor;
  }
  /** The model is done: the rest is drawn within LAST_MS. */
  finish() {
    if (this.#source) this.#source.by = performance.now() + LAST_MS;
  }
  /** Nothing more is drawn: the stroke in hand is whole at once. */
  stop() {
    this.#source = undefined;
    this.#settle();
  }
  #settle() {
    for (const item of [...(this.#now ? [this.#now.item] : []), ...[...this.#writing.values()].map((w) => w.item), ...this.#waiting]) this.#settled.add(item.id);
    this.#now = undefined;
    this.#writing.clear();
    this.#waiting.length = 0;
    this.#cursor = undefined;
  }

  /** Whether the board this page asked for is still being written or drawn. */
  get making() {
    return !!this.#source;
  }
  get busy() {
    return !!(this.#source || this.#now || this.#waiting.length || this.#writing.size || this.#cursor);
  }

  /** One frame, at `now` (performance.now). `board`: its items, whole. */
  frame(now: number, board: ById, unseen = still()): Drawing {
    const passed = Math.min(now - (this.#last || now), 100);
    this.#last = now;
    if (unseen) {
      // Whatever is written goes on the board as it is.
      for (let item = this.#source?.next(); item; item = this.#source?.next()) this.#settled.add(item.id);
      if (this.#source?.by) this.#source = undefined;
      this.#settle();
      return NOTHING;
    }
    const byId = { get: (id: string) => board.get(id) ?? this.#given.get(id) } as ById;
    const left = [...this.#waiting, ...(this.#source?.left() ?? [])].reduce((ms, item) => ms + naturalMs(item), this.#now ? naturalMs(this.#now.item) - this.#now.at : 0);
    const by = this.#source?.by;
    const speed = Math.max(1, left / (by ? Math.max(by - now, 50) : LAG_MS));
    let time = passed * speed;
    while (time > 0) {
      if (!this.#now) {
        const item = this.#waiting.shift() ?? this.#source?.next();
        if (!item) break;
        this.#given.set(item.id, item);
        this.#now = { item, from: this.#cursor ?? along(item, 0, byId), at: 0 };
        this.#restSince = 0;
      }
      const { item } = this.#now;
      const spent = Math.min(time, naturalMs(item) - this.#now.at);
      this.#now.at += spent;
      time -= spent;
      if (this.#now.at < naturalMs(item)) break;
      // Taken off the board, or moved, by someone meanwhile: it is drawn where it is now.
      this.#cursor = along(byId.get(item.id) ?? item, 1, byId);
      if (item.kind === "shape" || item.kind === "note") this.#writing.set(item.id, { item, letters: 0 });
      else this.#settled.add(item.id);
      this.#now = undefined;
    }
    const parts = new Map<string, { stroke: number; letters: number }>();
    for (const [id, w] of this.#writing) {
      w.letters += (passed * Math.max(1, speed / 2)) / LETTER_MS;
      if (w.letters >= wordsOf(w.item).length) {
        this.#writing.delete(id);
        this.#settled.add(id);
      } else parts.set(id, { stroke: 1, letters: Math.floor(w.letters) });
    }
    if (this.#now) {
      const { from, at } = this.#now;
      const item = byId.get(this.#now.item.id) ?? this.#now.item;
      const stroke = at < WAY_MS ? 0 : ease((at - WAY_MS) / strokeMs(item));
      if (stroke) this.#cursor = along(item, stroke, byId);
      else {
        const to = along(item, 0, byId);
        const t = ease(at / WAY_MS);
        this.#cursor = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      }
      parts.set(item.id, { stroke, letters: Math.round(wordsOf(item).length * stroke) });
    } else if (!this.#writing.size) {
      if (by) this.#source = undefined;
      this.#restSince ||= now;
      if (!this.#source && now - this.#restSince > REST_MS) this.#cursor = undefined;
    }
    return { cursor: this.#cursor, parts };
  }
}

/** An item as far as it is drawn; undefined before its stroke begins. A line is drawn whole, and shown up to `stroke`. */
export function drawn<T extends Item>(item: T, { stroke, letters }: { stroke: number; letters: number }): T | undefined {
  if (!stroke) return undefined;
  if (item.kind === "line") return item;
  const words = "text" in item ? { text: item.text.slice(0, item.kind === "text" || stroke === 1 ? letters : 0) } : {};
  return { ...item, ...words, ...(item.kind === "text" ? {} : { w: Math.max(1, item.w * stroke), h: Math.max(1, item.h * stroke) }) };
}
