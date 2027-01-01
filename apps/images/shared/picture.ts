// What a picture is in Images, for its file and its page: the original as it was put here, which nothing changes, and
// what was done to it, kept beside it. So anything done comes off again, and everyone sees it as it is done.
//
// Every point is in the original's own pixels, whatever is cropped, turned or resized since: a stroke, a mark or a
// comment stays on what it was put on. measure() says where that is in the picture as it shows.

import { fromTable } from "alto-ui/from-table";

export type Size = { w: number; h: number };
export type Rect = Size & { x: number; y: number };
/** Points one after another: x, y, x, y. */
export type Points = number[];

/** Each from -100 to 100, 0 for as it was. */
export type Color = { light: number; contrast: number; color: number; warmth: number };
/** The background gone. `reach`: how far from its colors still counts as background, 0 to 100. `inside`: also where the subject closes around it, as in a ring. */
export type Cut = { reach: number; inside: boolean };
/** What was done to the whole picture. It is mirrored (`flip`) before it is turned, by quarters to the right. `size`: as it shows, null for as large as what is left of the original. `behind`: a color under it, #rrggbb. */
export type Look = { crop: Rect | null; turn: 0 | 1 | 2 | 3; flip: boolean; size: Size | null; color: Color; cut: Cut | null; behind: string | null };

export const STROKES = ["fill", "erase", "restore"] as const;
/** `fill`: what is under it goes and what is around it closes over. `erase`: it is see-through there. `restore`: the original is back there. */
export type Stroke = { id: string; kind: (typeof STROKES)[number]; size: number; points: Points };

export const MARKS = ["pen", "marker", "arrow", "line", "rect", "ellipse", "text"] as const;
/** Something drawn on the picture. `size`: how thick its line is, or how high its letters are. Words stand around their one point, upright however the picture is turned. */
export type Mark = { id: string; kind: (typeof MARKS)[number]; color: string; size: number; points: Points; text?: string };
/** What an edit changes of a mark that is there, and nothing else: a whole mark is none, since the rest of it may have changed since. */
export type MarkEdit = Partial<Pick<Mark, "color" | "size" | "points" | "text">> & { id?: never };

export type Note = { id: string; by: { user: string; agent: boolean }; at: number; edited?: true; text: string; reactions: { emoji: string; users: string[] }[] };
/** A comment and its answers, on a point of the picture or on a part of it (`w`, `h`). */
export type Thread = { id: string; x: number; y: number; w?: number; h?: number; resolved: boolean; notes: Note[] };

/** The most pixels a picture has, as it is put here and as it goes out: what every phone still draws. */
export const MAX_PIXELS = 16_000_000;
export const MAX_SIDE = 8192;
/** A size no larger than a picture may be, with its shape kept. */
export function fitted({ w, h }: Size): Size {
  const by = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)));
  return { w: Math.max(1, Math.floor(w * by + 1e-6)), h: Math.max(1, Math.floor(h * by + 1e-6)) };
}
/** The kinds of picture every browser shows, which the file keeps as they came. */
export const KEPT = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];
/** The most characters of a comment and of words on the picture. */
export const MAX_TEXT = 2000;
export const MAX_WORDS = 500;
export const MAX_POINTS = 4000;

export const PLAIN_COLOR: Color = { light: 0, contrast: 0, color: 0, warmth: 0 };
export const PLAIN: Look = { crop: null, turn: 0, flip: false, size: null, color: PLAIN_COLOR, cut: null, behind: null };
export const isPlainColor = (c: Color): boolean => !c.light && !c.contrast && !c.color && !c.warmth;

/** The colors marks are offered in. */
export const INKS = { red: "#e5322d", orange: "#f2811d", yellow: "#f7c600", green: "#2fa84f", blue: "#2463eb", purple: "#8e4ec6", black: "#171717", white: "#ffffff" } as const;
export type Ink = keyof typeof INKS;

// As the file keeps them. The page sends them so, and so knows what a step of Undo left there (src/history.ts); the file's
// check (backend/src/check.ts) says what is allowed and keeps them by the same rule.

export const tenth = (n: number): number => Math.round(n * 10) / 10;
/** A color by its name or as #rrggbb. Nothing else is one: it goes into styles as it is, and a page shows a mark before the file has checked it. */
export function inkOf(color: unknown): string {
  const ink = typeof color === "string" && (fromTable(INKS, color) ?? (/^#[0-9a-f]{6}$/i.test(color) && color.toLowerCase()));
  if (!ink) throw new Error(`A color is one of ${Object.keys(INKS).join(", ")}, or #rrggbb.`);
  return ink;
}
export const strokeKept = ({ id, kind, size, points }: Stroke): Stroke => ({ id, kind, size: tenth(size), points: points.map(tenth) });
export function markKept({ id, kind, color, size, points, text }: Mark): Mark {
  const mark = { id, kind, color: inkOf(color), size: tenth(size), points: points.map(tenth) };
  return kind === "text" ? { ...mark, text: (text ?? "").trim() } : mark;
}
/** The part to keep, inside the original. Null where that is all of it. It may come out with nothing in it. */
export function cropKept(crop: Rect | null, full: Size): Rect | null {
  if (!crop) return null;
  const [x, y] = [Math.max(0, Math.round(crop.x)), Math.max(0, Math.round(crop.y))];
  const to = { x, y, w: Math.min(full.w - x, Math.round(crop.w)), h: Math.min(full.h - y, Math.round(crop.h)) };
  return to.w === full.w && to.h === full.h ? null : to;
}
/** The parts of a look that are given. */
export function lookKept(change: Partial<Look>, full: Size): Partial<Look> {
  const to: Partial<Look> = {};
  if (change.crop !== undefined) to.crop = cropKept(change.crop, full);
  if (change.turn !== undefined) to.turn = change.turn;
  if (change.flip !== undefined) to.flip = change.flip === true;
  if (change.size !== undefined) to.size = change.size && { w: Math.round(change.size.w), h: Math.round(change.size.h) };
  if (change.color !== undefined) to.color = isPlainColor(change.color) ? PLAIN_COLOR : { light: change.color.light, contrast: change.color.contrast, color: change.color.color, warmth: change.color.warmth };
  if (change.cut !== undefined) to.cut = change.cut && { reach: Math.round(change.cut.reach), inside: change.cut.inside === true };
  if (change.behind !== undefined) to.behind = change.behind && inkOf(change.behind);
  return to;
}

// Where things are

/** x' = a·x + c·y + e, y' = b·x + d·y + f, as a canvas and an SVG have it. */
export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];
/** `second` after `first`. */
const then = (first: Matrix, second: Matrix): Matrix => {
  const [a, b, c, d, e, f] = first;
  const [g, h, i, j, k, l] = second;
  return [a * g + b * i, a * h + b * j, c * g + d * i, c * h + d * j, e * g + f * i + k, e * h + f * j + l];
};
export const at = ([a, b, c, d, e, f]: Matrix, x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];
export const inverse = ([a, b, c, d, e, f]: Matrix): Matrix => {
  const n = a * d - b * c;
  return [d / n, -b / n, -c / n, a / n, (c * f - d * e) / n, (b * e - a * f) / n];
};
/** How much larger things get. */
export const scaleOf = ([a, b, c, d]: Matrix): number => Math.sqrt(Math.abs(a * d - b * c));
export const scaled = (m: Matrix, by: number): Matrix => then(m, [by, 0, 0, by, 0, 0]);

type Placed = Pick<Look, "crop" | "turn" | "flip" | "size">;
/** How large what is left of the original is, turned but not resized. */
export function natural({ crop, turn }: Pick<Look, "crop" | "turn">, full: Size): Size {
  const { w, h } = crop ?? full;
  return turn % 2 ? { w: h, h: w } : { w, h };
}
/** The picture's size as it shows, and the way there from the original's pixels. */
export function measure(look: Placed, full: Size): { size: Size; matrix: Matrix } {
  const { x, y, w, h } = look.crop ?? { x: 0, y: 0, ...full };
  let m: Matrix = [1, 0, 0, 1, -x, -y];
  if (look.flip) m = then(m, [-1, 0, 0, 1, w, 0]);
  if (look.turn === 1) m = then(m, [0, 1, -1, 0, h, 0]);
  if (look.turn === 2) m = then(m, [-1, 0, 0, -1, w, h]);
  if (look.turn === 3) m = then(m, [0, -1, 1, 0, 0, w]);
  const is = natural(look, full);
  const size = look.size ?? { w: Math.max(1, Math.round(is.w)), h: Math.max(1, Math.round(is.h)) };
  return { size, matrix: then(m, [size.w / is.w, 0, 0, size.h / is.h, 0, 0]) };
}

/** What is on a picture, put where it shows on another one, which is `to` large and shows as `as` says: whole, where it was made out of this one. */
export function carried(look: Placed, full: Size, to: Size, as: Placed = PLAIN) {
  const [was, is] = [measure(look, full), measure(as, to)];
  const m = then(then(was.matrix, [is.size.w / was.size.w, 0, 0, is.size.h / was.size.h, 0, 0]), inverse(is.matrix));
  return {
    mark: (mark: Mark): Mark => ({ ...mark, size: Math.max(0.5, mark.size * scaleOf(m)), points: moved(mark.points, m) }),
    thread: (thread: Thread): Thread => {
      const [x1, y1] = at(m, thread.x, thread.y);
      if (thread.w === undefined || thread.h === undefined) return { ...thread, x: x1, y: y1 };
      const [x2, y2] = at(m, thread.x + thread.w, thread.y + thread.h);
      return { ...thread, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    },
  };
}

/** A part of the picture as it shows, in the original's pixels. */
export function backTo(matrix: Matrix, { x, y, w, h }: Rect): Rect {
  const back = inverse(matrix);
  const [x1, y1] = at(back, x, y);
  const [x2, y2] = at(back, x + w, y + h);
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}

/** The look with another crop or turn, which keeps how much larger or smaller the picture was made, up to as large as one may be. */
export function placed(look: Look, full: Size, next: Partial<Pick<Look, "crop" | "turn" | "flip">>): Pick<Look, "crop" | "turn" | "flip" | "size"> {
  const to = { crop: look.crop, turn: look.turn, flip: look.flip, ...next };
  if (!look.size) return { ...to, size: null };
  const [was, is] = [natural(look, full), natural(to, full)];
  const [x, y] = [look.size.w / was.w, look.size.h / was.h];
  const swapped = (look.turn + to.turn) % 2 === 1;
  return { ...to, size: fitted({ w: Math.max(1, Math.round(is.w * (swapped ? y : x))), h: Math.max(1, Math.round(is.h * (swapped ? x : y))) }) };
}
/** Turned a quarter to the right as it shows. */
export const turned = (look: Pick<Look, "turn">, by: 1 | 2 | 3 = 1) => ({ turn: ((look.turn + by) % 4) as Look["turn"] });
/** Mirrored as it shows: sideways, or upside down. */
export const flipped = (look: Pick<Look, "turn" | "flip">, way: "sideways" | "down") => ({ turn: (((way === "down" ? 2 : 4) - look.turn + 4) % 4) as Look["turn"], flip: !look.flip });

// What is drawn

/** A smooth line through points, as an SVG's and a canvas' path have it. */
function through(p: Points): string {
  const f = (n: number) => String(Math.round(n * 100) / 100);
  if (p.length === 2) return `M${f(p[0]!)} ${f(p[1]!)}h0.01`;
  let d = `M${f(p[0]!)} ${f(p[1]!)}`;
  for (let i = 2; i < p.length - 2; i += 2) d += `Q${f(p[i]!)} ${f(p[i + 1]!)} ${f((p[i]! + p[i + 2]!) / 2)} ${f((p[i + 1]! + p[i + 3]!) / 2)}`;
  return `${d}L${f(p[p.length - 2]!)} ${f(p[p.length - 1]!)}`;
}
const moved = (points: Points, m: Matrix): Points => {
  const out: Points = [];
  for (let i = 0; i < points.length; i += 2) out.push(...at(m, points[i]!, points[i + 1]!));
  return out;
};
export const strokePath = (stroke: Pick<Stroke, "points">, m: Matrix): string => through(moved(stroke.points, m));

/** A marker is this much wider than a pen of its size, and this much of what is under it shows. */
export const MARKER = { wider: 4, opacity: 0.4 };
/** A mark's line where `m` puts it, and how wide that is there. Words have none. */
export function markPath({ kind, size, points }: Mark, m: Matrix): { d: string; width: number } {
  const p = moved(points, m);
  const width = size * scaleOf(m) * (kind === "marker" ? MARKER.wider : 1);
  const [x1, y1, x2 = x1, y2 = y1] = p as [number, number, number?, number?];
  if (kind === "text") return { d: "", width };
  if (kind === "pen" || kind === "marker") return { d: through(p), width };
  if (kind === "line") return { d: `M${x1} ${y1}L${x2} ${y2}`, width };
  if (kind === "arrow") {
    const way = Math.atan2(y2 - y1, x2 - x1);
    const long = Math.min(width * 4.5, Math.hypot(x2 - x1, y2 - y1) * 0.6);
    const barb = (turn: number) => `${x2 - long * Math.cos(way + turn)} ${y2 - long * Math.sin(way + turn)}`;
    return { d: `M${x1} ${y1}L${x2} ${y2}M${barb(0.52)}L${x2} ${y2}L${barb(-0.52)}`, width };
  }
  const [l, t, w, h] = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
  if (kind === "rect") return { d: `M${l} ${t}h${w}v${h}h${-w}Z`, width };
  return { d: `M${l} ${t + h / 2}a${w / 2} ${h / 2} 0 1 0 ${w} 0a${w / 2} ${h / 2} 0 1 0 ${-w} 0Z`, width };
}
/** How far apart lines of words are, in letters' heights. */
export const LINE = 1.25;

/** What the four sliders come to: for each of red, green and blue what it takes of each, and what is added. */
export function colorMatrix({ light, contrast, color, warmth }: Color): number[] {
  const s = 1 + (color / 100) * (color > 0 ? 1.2 : 1);
  const k = 1 + (contrast / 100) * (contrast > 0 ? 0.8 : 0.6);
  const l = 1 + (light / 100) * 0.12;
  const add = 128 * (1 - k) * l + (light / 100) * 56;
  const warm = [1 + (warmth / 100) * 0.16, 1 + (warmth / 100) * 0.02, 1 - (warmth / 100) * 0.2];
  const luma = [0.2126, 0.7152, 0.0722];
  return [0, 1, 2].flatMap((row) => [...[0, 1, 2].map((from) => (luma[from]! * (1 - s) + (row === from ? s : 0)) * warm[from]! * k * l), add]);
}
