// A board drawn by Alto's AI (alto.LanguageModel, within the person's AI budget): what the model is asked, and what
// comes of each line it writes, as it writes it. The model answers a board a line an item, on a grid of equal places
// whose size it says first, so where everything goes is settled before anything is drawn, nothing moves afterwards, and
// an item is whole the moment its line is. Each goes through itemOf(). How they appear is the Drawer's.
import { cut } from "../../../packages/protocol/src/cut";
import { alto } from "@alto-os/sdk";
import { COLORS, itemOf, SHAPES, type Color, type Item, type LineItem, type Shape } from "../shared/board";
import { middle, moveBox, touches, type Box, type Pt } from "../shared/geometry";

const SYSTEM = `You draw boards on Canvas, a whiteboard. You answer with the board only, one item per line, in the order a person would draw them. No other words, no blank lines, no code fences.

The board is a grid of equal places. These lines come first:
board COLS ROWS
title TEXT
heads TEXT | TEXT | TEXT
COLS is 1 to 6, ROWS is 1 to 5, the rows of notes counted too, and neither changes later. heads names the columns, one name for each, when each column is a group, a phase or a step. Leave the line out when it isn't, as in a flow or a tree.

Then the items, each in a place of its own:
box ID COL ROW SHAPE COLOR TEXT
note COL ROW COLOR TEXT
arrow FROM TO

COL and ROW count from 1, under the title and the heads. COL may end in .5, to put a box in the middle above two others.
SHAPE: round for most things, diamond for a decision, ellipse for a start or an end, hexagon for something outside.
COLOR: blue, teal, purple, green, yellow, orange, pink or gray. Things of one kind share a color. Use two to four colors.
ID is short, such as a or b2. Write an arrow right after the second of its two boxes.

What makes a good board:
- 8 to 20 boxes and notes, chosen for what this board is about. Specific words, never placeholders such as "Idea 1". A short or vague request still gets a full, useful board.
- A box has 1 to 4 words, a note 3 to 9 words.
- Flows, systems and trees are boxes with arrows. Ideas, feelings, risks and owners are notes, with no arrows.
- An arrow joins two boxes that are next to each other, across, down or diagonally, and never passes over another. In a tree, the arrows go from each parent to the row below it, and children sit right under their parent.
- What belongs to a column stays in that column. Fill the grid evenly, with no empty column, and make the board wider than it is tall.

Two examples.

Password reset flow:
board 4 2
title Password reset
box a 1 1 ellipse gray Forgot password
box b 2 1 round blue Enter email
arrow a b
box c 3 1 diamond yellow Account found?
arrow b c
box d 4 1 round blue Send reset link
arrow c d
box e 3 2 round pink Offer sign up
arrow c e
box f 4 2 ellipse green Set new password
arrow d f

Moving house:
board 3 3
title Moving house in June
heads Before | Moving day | After
note 1 1 blue Book the van by May 10
note 2 1 yellow Keys at the agent, 9 am
note 3 1 green Change address at bank and work
note 1 2 blue Give away the old sofa
note 2 2 yellow Sam drives, Ana packs the kitchen
note 3 2 green Read the meters, send photos
note 1 3 pink Risk: the lift is out of order
note 2 3 pink Risk: rain, bring plastic covers
note 3 3 green Dinner for everyone who helped`;

/** From one place of the grid to the next, and what stands in one. */
const PITCH = { x: 244, y: 136 };
const BOX = { w: 188, h: 84 };
const NOTE = { w: 204, h: 104 };
const TITLE = { size: 32, h: 53 };
const HEAD = { size: 18, h: 33 };
/** The most a board takes of one answer. */
const MOST = 60;

/** The items a board's lines make, as they come. `idOf`: the id for the next one; `z`: the pile's top. */
class Layout {
  /** Where the whole board goes: settled by its first line, and taller only for an item under the rows it said. */
  area?: Box;
  readonly #at: (size: { w: number; h: number }) => Pt;
  readonly #idOf: () => string;
  #z: number;
  #cols = 4;
  #heads = false;
  #count = 0;
  readonly #placed: Exclude<Item, LineItem>[] = [];
  /** The boxes by the names the model gave them. */
  readonly #named = new Map<string, Exclude<Item, LineItem>>();
  /** Arrows written before both of their boxes. */
  #waiting: [string, string][] = [];
  readonly #joined = new Set<string>();

  constructor(at: (size: { w: number; h: number }) => Pt, idOf: () => string, z: number) {
    this.#at = at;
    this.#idOf = idOf;
    this.#z = z;
  }

  #settle(cols: number, rows: number) {
    if (this.area) return;
    this.#cols = Math.min(Math.max(cols, 1), 6);
    const size = { w: this.#cols * PITCH.x - 40, h: TITLE.h + 24 + HEAD.h + 12 + Math.min(Math.max(rows, 1), 6) * PITCH.y - 32 };
    this.area = { ...this.#at(size), ...size };
  }

  #item(raw: Record<string, unknown>): Item[] {
    if (this.#count >= MOST) return [];
    const item = itemOf({ ...raw, id: this.#idOf(), z: ++this.#z });
    if (typeof item === "string") return [];
    this.#count++;
    return [item];
  }

  /** An item of `size` in the middle of a place, or of the next free one under it. */
  #place(col: number, row: number, size: { w: number; h: number }, raw: Record<string, unknown>): Item[] {
    this.#settle(4, 3);
    const top = this.area!.y + TITLE.h + 24 + (this.#heads ? HEAD.h + 12 : 0);
    const c = Math.min(Math.max(Math.round(col * 2) / 2, 1), this.#cols);
    const r = Math.min(Math.max(Math.floor(row), 1), 6);
    for (let down = r; down < r + 6; down++) {
      const box = { x: this.area!.x + (c - 1) * PITCH.x + (PITCH.x - 40 - size.w) / 2, y: top + (down - 1) * PITCH.y + (PITCH.y - 32 - size.h) / 2, ...size };
      if (this.#placed.some((i) => touches(i, box))) continue;
      const made = this.#item({ ...raw, ...box }) as Exclude<Item, LineItem>[];
      this.area = { ...this.area!, h: Math.max(this.area!.h, box.y + box.h - this.area!.y) };
      this.#placed.push(...made);
      return made;
    }
    return [];
  }

  #arrow(from: string, to: string): Item[] {
    const a = this.#named.get(from);
    const b = this.#named.get(to);
    if (!a || !b) {
      this.#waiting.push([from, to]);
      return [];
    }
    if (a === b || this.#joined.has(`${b.id} ${a.id}`) || this.#joined.has(`${a.id} ${b.id}`)) return [];
    this.#joined.add(`${a.id} ${b.id}`);
    const p = middle(a);
    const q = middle(b);
    // One that would pass over something else says less than none.
    if (this.#placed.some((i) => i !== a && i !== b && crosses(p, q, i))) return [];
    return this.#item({ kind: "line", from: a.id, to: b.id, ...moveBox({ a: p, b: q }), route: "straight", end: "arrow", color: "gray", sw: 2 });
  }

  /** What one line of the answer puts on the board: nothing for one that isn't a board's. */
  line(text: string): Item[] {
    const [, word = "", rest = ""] = /^\s*(\w+)\s+(.*?)\s*$/.exec(text) ?? [];
    if (word === "board") {
      const [cols, rows] = rest.split(/\s+/).map(Number);
      this.#settle(cols || 4, rows || 3);
      return [];
    }
    if (word === "title" && !this.#placed.length) {
      this.#settle(4, 3);
      return this.#item({ kind: "text", x: this.area!.x, y: this.area!.y, w: this.area!.w, h: TITLE.h, text: cut(rest, 80), size: TITLE.size, bold: true, align: "center", color: "ink" });
    }
    if (word === "heads" && !this.#placed.length) {
      this.#settle(4, 3);
      this.#heads = true;
      return rest.split("|").slice(0, this.#cols).flatMap((head, i) => (head.trim() ? this.#item({ kind: "text", x: this.area!.x + i * PITCH.x, y: this.area!.y + TITLE.h + 24, w: NOTE.w, h: HEAD.h, text: cut(head.trim(), 40), size: HEAD.size, bold: true, align: "center", color: "ink" }) : []));
    }
    if (word === "box") {
      const m = /^(\S+)\s+([\d.]+)\s+([\d.]+)\s+(.+)$/.exec(rest);
      if (!m) return [];
      const { shape = "round", color = "blue", words } = look(m[4]!);
      const made = this.#place(Number(m[2]), Number(m[3]), BOX, { kind: "shape", shape, text: words, size: 16, bold: true, align: "center", fill: `${color}-soft`, stroke: color, sw: 1.5 });
      if (!made[0] || made[0].kind === "line") return made;
      this.#named.set(m[1]!, made[0]);
      const due = this.#waiting;
      this.#waiting = [];
      return [...made, ...due.flatMap(([a, b]) => this.#arrow(a, b))];
    }
    if (word === "note") {
      const m = /^([\d.]+)\s+([\d.]+)\s+(.+)$/.exec(rest);
      if (!m) return [];
      const { color = "yellow", words } = look(m[3]!);
      return this.#place(Number(m[1]), Number(m[2]), NOTE, { kind: "note", text: words, size: 15, fill: `${color}-soft` });
    }
    if (word === "arrow") {
      const [from, to] = rest.split(/\s+/);
      return from && to ? this.#arrow(from, to) : [];
    }
    return [];
  }
}

/** The shape and the color an item's words begin with, where they do. */
function look(text: string): { shape?: Shape; color?: Color; words: string } {
  const words = text.split(/\s+/);
  const shape = words.length > 1 && SHAPES.includes(words[0] as Shape) ? (words.shift() as Shape) : undefined;
  const color = words.length > 1 && COLORS.includes(words[0] as Color) ? (words.shift() as Color) : undefined;
  return { shape, color, words: cut(words.join(" "), 120) };
}

/** Whether the way from `a` to `b` passes over `box`. */
function crosses(a: Pt, b: Pt, box: Box): boolean {
  let from = 0;
  let to = 1;
  for (const [p, d, min, max] of [[a.x, b.x - a.x, box.x, box.x + box.w], [a.y, b.y - a.y, box.y, box.y + box.h]] as const) {
    if (!d) {
      if (p <= min || p >= max) return false;
      continue;
    }
    const [near, far] = [(min - p) / d, (max - p) / d].sort((m, n) => m - n) as [number, number];
    from = Math.max(from, near);
    to = Math.min(to, far);
  }
  return from < to;
}

/** A board's answer in a page with no Alto around it (pnpm app:stub canvas). */
const SAMPLE = (asked: string) => `board 3 2
title ${asked.slice(0, 48)}
box a 1 1 round blue Input
box b 2 1 round teal Process
arrow a b
box c 3 1 round purple Output
arrow b c
note 2 2 yellow Made outside Alto, with no AI`;

/** Why an answer came to nothing, or stopped short. */
export class Broken extends Error {}

/**
 * Asks for a board of `prompt`, and hands over each item the moment its line is written: `onArea` first, with where the
 * whole board goes (and again should it need more), then `onItem`. `at`: where a board of a size goes; `idOf`: the id for the next item. Alto asks the
 * person for a budget the first time. Rejects when nothing usable came, or the answer broke off; what was handed over
 * is whole either way.
 */
export async function generateBoard(prompt: string, { at, idOf, z, signal, onArea, onItem }: { at: (size: { w: number; h: number }) => Pt; idOf: () => string; z: number; signal: AbortSignal; onArea: (area: Box) => void; onItem: (item: Item) => void }): Promise<void> {
  const layout = new Layout(at, idOf, z);
  let some = false;
  const take = (line: string) => {
    const known = layout.area;
    const items = layout.line(line);
    if (layout.area && layout.area.h !== known?.h) onArea(layout.area);
    for (const item of items) onItem(item);
    some ||= items.length > 0;
  };
  let available = false;
  try {
    available = (await alto.LanguageModel.availability()) !== "unavailable";
  } catch {
    // Outside Alto.
  }
  signal.throwIfAborted();
  if (!available) {
    if (!import.meta.env.DEV) throw new Error("AI isn't available. Turn it on for Canvas in Alto Settings.");
    return SAMPLE(prompt).split("\n").forEach(take);
  }
  const session = await alto.LanguageModel.create({
    initialPrompts: [{ role: "system", content: SYSTEM }],
    model: "claude-sonnet-5-5",
    // The board is the thinking: a model that thinks first writes nothing for 5 to 10 seconds.
    thinkingEffort: "none",
    maxOutputTokens: 2000,
    signal,
  });
  let cut = false;
  session.addEventListener("usage", (e) => (cut = e.usage.finishReason !== "stop"));
  try {
    const reader = session.promptStreaming(prompt, { signal }).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      const lines = (rest + value).split("\n");
      rest = lines.pop()!;
      lines.forEach(take);
    }
    // The last line has no end of its own; in an answer cut short it is half an item.
    if (!cut) take(rest);
  } finally {
    session.destroy();
  }
  if (!some) throw new Broken("Nothing usable came back from the assistant. Try a more specific prompt.");
  if (cut) throw new Broken("The assistant's answer was cut short.");
}
