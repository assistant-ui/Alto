// Where things are on the board: boxes and turns, the outline of each shape, how a line gets from one end to the other
// and where it meets what it is joined to, and what moving, lining up and spreading out make of a set of items.
import type { Item, LineItem, Patch, Route, Shape } from "./board";

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type ById = ReadonlyMap<string, Item>;

export const R = (n: number) => Math.round(n * 100) / 100;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export const middle = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** `p` turned about `c` by `deg` degrees, clockwise as the board is seen. */
export function turn(p: Pt, c: Pt, deg: number): Pt {
  if (!deg) return p;
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return { x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos };
}

/** The box around points. */
export function around(points: Pt[]): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** An item's corners as it is turned, from its top left, clockwise. */
function corners(item: Box & { rot?: number }): Pt[] {
  const c = middle(item);
  return [
    { x: item.x, y: item.y },
    { x: item.x + item.w, y: item.y },
    { x: item.x + item.w, y: item.y + item.h },
    { x: item.x, y: item.y + item.h },
  ].map((p) => turn(p, c, item.rot ?? 0));
}

/** The upright box an item takes on the board: a line's is between its ends as they are now. */
export function boundsOf(item: Item, byId: ById): Box {
  if (item.kind === "line") {
    const { a, b } = endsOf(item, byId);
    return around([a, b]);
  }
  return item.rot ? around(corners(item)) : { x: item.x, y: item.y, w: item.w, h: item.h };
}

export const union = (boxes: Box[]): Box => around(boxes.flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]));
export const touches = (a: Box, b: Box) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;

// Shapes

/** A polygon of `n` corners, the first at the top, with `inner` every other corner pulled in (a star), spread to fill 0..1 each way. */
function polygon(n: number, inner?: number): Pt[] {
  const count = inner ? n * 2 : n;
  const raw = Array.from({ length: count }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const r = inner && i % 2 ? inner : 1;
    return { x: Math.cos(a) * r, y: Math.sin(a) * r };
  });
  const box = around(raw);
  return raw.map((p) => ({ x: (p.x - box.x) / box.w, y: (p.y - box.y) / box.h }));
}
const POLYGONS: Partial<Record<Shape, Pt[]>> = {
  triangle: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }],
  diamond: [{ x: 0.5, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }],
  pentagon: polygon(5),
  hexagon: polygon(6),
  star: polygon(5, 0.5),
};

/** A shape's outline in a box `w` by `h`, as an SVG path. */
export function shapePath(shape: Shape, w: number, h: number): string {
  if (shape === "ellipse") return `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 1 0 ${h / 2}Z`;
  if (shape === "rect") return `M0 0H${w}V${h}H0Z`;
  if (shape === "round") {
    const r = Math.min(16, w / 2, h / 2);
    return `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
  }
  return `M${POLYGONS[shape]!.map((p) => `${R(p.x * w)} ${R(p.y * h)}`).join("L")}Z`;
}

/** A pen stroke's path through its points (each a part of its box), rounded through the middles between them. */
export function strokePath(points: number[], w: number, h: number): string {
  const at = (i: number) => ({ x: R(points[i]! * w), y: R(points[i + 1]! * h) });
  const first = at(0);
  if (points.length === 2) return `M${first.x} ${first.y}l0.01 0`;
  let d = `M${first.x} ${first.y}`;
  for (let i = 2; i < points.length - 2; i += 2) {
    const p = at(i);
    const next = at(i + 2);
    d += `Q${p.x} ${p.y} ${R((p.x + next.x) / 2)} ${R((p.y + next.y) / 2)}`;
  }
  const last = at(points.length - 2);
  return `${d}L${last.x} ${last.y}`;
}

// Lines

/** The room between a joined line's end and what it is joined to. */
const GAP = 6;

/** Whether a line from `a` to `b` leaves sideways: an elbow or a curve starts along the longer way. */
const sideways = (a: Pt, b: Pt) => Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);

/** Where a line joined to `item` meets it, on its way to `toward`: a straight one on its outline, an elbow or a curve at the middle of the side it leaves by. */
function meet(item: Exclude<Item, LineItem>, toward: Pt, route: Route): Pt {
  const c = middle(item);
  // In the item's own frame, where it is upright.
  const t = turn(toward, c, -item.rot);
  const dx = t.x - c.x;
  const dy = t.y - c.y;
  const hw = item.w / 2 + GAP;
  const hh = item.h / 2 + GAP;
  if (!dx && !dy) return c;
  let p: Pt;
  if (route !== "straight") p = sideways(c, t) ? { x: c.x + Math.sign(dx) * hw, y: c.y } : { x: c.x, y: c.y + Math.sign(dy) * hh };
  else {
    const round = item.kind === "shape" && item.shape === "ellipse";
    const k = round ? 1 / Math.hypot(dx / hw, dy / hh) : Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
    p = { x: c.x + dx * Math.min(k, 1), y: c.y + dy * Math.min(k, 1) };
  }
  return turn(p, c, item.rot);
}

/** Whether `p` is in `item`, or nearer than a joined line keeps from it: a line joined to it has no way from it to there. */
export function holds(item: Item, p: Pt): boolean {
  const c = middle(item);
  const t = turn(p, c, -item.rot);
  const x = (t.x - c.x) / (item.w / 2 + GAP);
  const y = (t.y - c.y) / (item.h / 2 + GAP);
  return (item.kind === "shape" && item.shape === "ellipse" ? Math.hypot(x, y) : Math.max(Math.abs(x), Math.abs(y))) <= 1;
}

/** What a line's end is joined to, if it is still on the board. */
const joined = (id: string | undefined, byId: ById) => {
  const item = id ? byId.get(id) : undefined;
  return item && item.kind !== "line" ? item : undefined;
};

/** Where a line between `outer` and `inner`, which is in it, meets `outer`: on its outline beyond `inner`, or across from there where a line `sw` wide would be shorter than two of its arrowheads. */
function meetAround(outer: Exclude<Item, LineItem>, inner: Exclude<Item, LineItem>, sw: number): Pt {
  const c = middle(outer);
  const t = turn(middle(inner), c, -outer.rot);
  const dy = t.y - c.y;
  const dx = t.x - c.x || (dy ? 0 : 1);
  const x = dx / (outer.w / 2);
  const y = dy / (outer.h / 2);
  const k = 1 / (outer.kind === "shape" && outer.shape === "ellipse" ? Math.hypot(x, y) : Math.max(Math.abs(x), Math.abs(y)));
  const at = (k: number) => turn({ x: c.x + dx * k, y: c.y + dy * k }, c, outer.rot);
  const near = at(k);
  const end = meet(inner, near, "straight");
  return Math.hypot(end.x - near.x, end.y - near.y) < 2 * headOf(sw) ? at(-k) : near;
}

/**
 * A line's two ends as they are now: where it was put, or where it meets what it is joined to. One joined to an item that
 * holds its other end stays where it was put, or is on the item's outline when the other is joined to an item in there.
 * `flat`: an elbow or a curve leaves sideways, judged as its ends are (meet), so it leaves an item by the side it meets it at.
 */
export function endsOf(line: LineItem, byId: ById): { a: Pt; b: Pt; flat: boolean } {
  let from = joined(line.from, byId);
  let to = joined(line.to, byId);
  let a = { x: line.x, y: line.y };
  let b = { x: line.x + line.w, y: line.y + line.h };
  if (from && to) {
    // Of two that each hold the other's middle, the larger is the one around.
    const inTo = holds(to, middle(from));
    if (holds(from, middle(to)) && (!inTo || from.w * from.h >= to.w * to.h)) [a, from] = [meetAround(from, to, line.sw), undefined];
    else if (inTo) [b, to] = [meetAround(to, from, line.sw), undefined];
  } else if (from && holds(from, b)) from = undefined;
  else if (to && holds(to, a)) to = undefined;
  const start = from ? middle(from) : a;
  const end = to ? middle(to) : b;
  return { a: from ? meet(from, end, line.route) : a, b: to ? meet(to, start, line.route) : b, flat: sideways(start, end) };
}

/** A line moves as a whole box. Its width and height can change under a drag when a joined item moves. */
export function moveBox(item: Box | { a: Pt; b: Pt }): Box;
export function moveBox(item: Item, by: { dx: number; dy: number }): Pt & Partial<Box>;
export function moveBox(item: (Box & { kind?: string }) | { a: Pt; b: Pt }, by?: { dx: number; dy: number }) {
  if ("a" in item) {
    // Round the ends first. Rounding the start and length separately can move a free end by a hundredth.
    const x = R(item.a.x);
    const y = R(item.a.y);
    return { x, y, w: R(R(item.b.x) - x), h: R(R(item.b.y) - y) };
  }
  const x = by ? R(item.x + by.dx) : item.x;
  const y = by ? R(item.y + by.dy) : item.y;
  return by && item.kind !== "line" ? { x, y } : { x, y, w: item.w, h: item.h };
}

/** Where a line is, as its ends are now: what is kept of it, for when what it is joined to is gone. */
export const lineBox = (line: LineItem, byId: ById) => {
  const { a, b } = endsOf(line, byId);
  if (line.from && !line.to) return moveBox({ a, b });
  const start = line.to && !line.from ? a : { x: R(a.x), y: R(a.y) };
  return moveBox({ ...start, w: R(b.x - a.x), h: R(b.y - a.y) });
};

/** A line's path from `a` to `b`, and the way it points as it arrives at each end. `flat`: an elbow or a curve leaves sideways. */
export function linePath(a: Pt, b: Pt, route: Route, flat: boolean): { d: string; intoA: Pt; intoB: Pt } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  if (route === "straight" || !dx || !dy) return { d: `M${R(a.x)} ${R(a.y)}L${R(b.x)} ${R(b.y)}`, intoA: { x: -dx / len, y: -dy / len }, intoB: { x: dx / len, y: dy / len } };
  const into = flat ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
  const mx = R(a.x + dx / 2);
  const my = R(a.y + dy / 2);
  const d =
    route === "elbow"
      ? flat
        ? `M${R(a.x)} ${R(a.y)}H${mx}V${R(b.y)}H${R(b.x)}`
        : `M${R(a.x)} ${R(a.y)}V${my}H${R(b.x)}V${R(b.y)}`
      : flat
        ? `M${R(a.x)} ${R(a.y)}C${mx} ${R(a.y)} ${mx} ${R(b.y)} ${R(b.x)} ${R(b.y)}`
        : `M${R(a.x)} ${R(a.y)}C${R(a.x)} ${my} ${R(b.x)} ${my} ${R(b.x)} ${R(b.y)}`;
  return { d, intoA: { x: -into.x, y: -into.y }, intoB: into };
}

/** How long the arrowhead of a line `sw` wide is. */
const headOf = (sw: number) => 7 + sw * 2;

/** An open arrowhead at `tip`, pointing along `into`, for a line `sw` wide. */
export function arrowPath(tip: Pt, into: Pt, sw: number): string {
  const len = headOf(sw);
  const back = { x: tip.x - into.x * len, y: tip.y - into.y * len };
  const out = { x: -into.y * len * 0.55, y: into.x * len * 0.55 };
  return `M${R(back.x + out.x)} ${R(back.y + out.y)}L${R(tip.x)} ${R(tip.y)}L${R(back.x - out.x)} ${R(back.y - out.y)}`;
}

// Moving, lining up, spreading out

/** A line where two things line up: upright along `x`, or level along `y`, at `at`, from `from` to `to`. */
export type Guide = { axis: "x" | "y"; at: number; from: number; to: number };

/**
 * How far to nudge a box being moved so it lines up: with an edge or the middle of one of `others`, within `near`, and
 * the guides that show it; else, with `grid`, so its top left is on the grid.
 */
export function snap(box: Box, others: Box[], { near, grid, guides }: { near: number; grid?: number; guides: boolean }): { dx: number; dy: number; lines: Guide[] } {
  const lines: Guide[] = [];
  const along = (x: "x" | "y") => {
    const w = x === "x" ? "w" : "h";
    const y = x === "x" ? "y" : "x";
    const h = x === "x" ? "h" : "w";
    let best: { d: number; at: number; other: Box } | undefined;
    if (guides)
      for (const other of others)
        for (const mine of [box[x], box[x] + box[w] / 2, box[x] + box[w]])
          for (const theirs of [other[x], other[x] + other[w] / 2, other[x] + other[w]]) {
            const d = theirs - mine;
            if (Math.abs(d) <= near && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: theirs, other };
          }
    if (best) {
      lines.push({ axis: x, at: best.at, from: Math.min(box[y], best.other[y]), to: Math.max(box[y] + box[h], best.other[y] + best.other[h]) });
      return best.d;
    }
    return grid ? Math.round(box[x] / grid) * grid - box[x] : 0;
  };
  return { dx: along("x"), dy: along("y"), lines };
}

/** Items that are picked and moved as one: a group, or an item by itself. A line joined at both ends is none: it goes with what it is joined to. */
function units(items: Item[], byId: ById): { items: Item[]; box: Box }[] {
  const by = new Map<string, Item[]>();
  for (const item of items) {
    if (item.kind === "line" && joined(item.from, byId) && joined(item.to, byId)) continue;
    by.set(item.group ?? item.id, [...(by.get(item.group ?? item.id) ?? []), item]);
  }
  return [...by.values()].map((unit) => ({ items: unit, box: union(unit.map((i) => boundsOf(i, byId))) }));
}

const moved = (unit: { items: Item[] }, dx: number, dy: number): Patch[] => (dx || dy ? unit.items.map((i) => ({ id: i.id, ...moveBox(i, { dx, dy }) })) : []);

export type Edge = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** The moves that line `items` up along one edge, or the middle, of the box around them all. */
export function align(items: Item[], byId: ById, edge: Edge): Patch[] {
  const all = units(items, byId);
  const whole = union(all.map((u) => u.box));
  return all.flatMap((u) => {
    if (edge === "left") return moved(u, whole.x - u.box.x, 0);
    if (edge === "right") return moved(u, whole.x + whole.w - u.box.x - u.box.w, 0);
    if (edge === "center") return moved(u, whole.x + whole.w / 2 - u.box.x - u.box.w / 2, 0);
    if (edge === "top") return moved(u, 0, whole.y - u.box.y);
    if (edge === "bottom") return moved(u, 0, whole.y + whole.h - u.box.y - u.box.h);
    return moved(u, 0, whole.y + whole.h / 2 - u.box.y - u.box.h / 2);
  });
}

/** The moves that leave the same room between each of `items` and the next, across or down, the first and last staying. */
export function distribute(items: Item[], byId: ById, way: "across" | "down"): Patch[] {
  const x = way === "across" ? "x" : "y";
  const w = way === "across" ? "w" : "h";
  const all = units(items, byId).sort((p, q) => p.box[x] + p.box[w] / 2 - q.box[x] - q.box[w] / 2);
  if (all.length < 3) return [];
  const first = all[0]!.box;
  const last = all.at(-1)!.box;
  const room = (last[x] + last[w] - first[x] - all.reduce((n, u) => n + u.box[w], 0)) / (all.length - 1);
  let at = first[x];
  return all.flatMap((u) => {
    const d = at - u.box[x];
    at += u.box[w] + room;
    return way === "across" ? moved(u, d, 0) : moved(u, 0, d);
  });
}
