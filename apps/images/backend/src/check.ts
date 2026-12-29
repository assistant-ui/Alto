// What a page or an agent may put in the file: each part checked, and refused in words a person can act on.
import { StatewireReject } from "statewire/host";
import { cropKept, INKS, inkOf, lookKept, markKept, MARKS, MAX_PIXELS, MAX_POINTS, MAX_SIDE, MAX_TEXT, MAX_WORDS, strokeKept, STROKES, tenth, type Color, type Cut, type Look, type Mark, type Points, type Rect, type Size, type Stroke } from "../../shared/picture";

export const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};

const ID = /^[\w-]{4,64}$/;
export const idOf = (id: unknown): string => (typeof id === "string" && ID.test(id) ? id : reject("An id is 4 to 64 letters, digits or dashes.", "bad-id"));
export const idsOf = (ids: unknown): string[] => (Array.isArray(ids) && ids.length <= 1000 ? ids.map(idOf) : reject("Send at most 1000 ids.", "bad-id"));

const within = (value: unknown, min: number, max: number, what: string): number => (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : reject(`${what} is from ${min} to ${max}.`, "invalid"));

function pointsOf(points: unknown, least: number, most = MAX_POINTS * 2): Points {
  if (!Array.isArray(points) || points.length % 2 || points.length < least * 2) return reject("Points come as x, y, x, y.", "invalid");
  if (points.length > most) reject("This line is too long. Draw it in parts.", "too-long");
  return points.map((n) => tenth(within(n, -100_000, 100_000, "A point")));
}

function colorOf(color: unknown): string {
  return typeof color === "string" && (Object.hasOwn(INKS, color) || /^#[0-9a-f]{6}$/i.test(color)) ? inkOf(color) : reject(`A color is one of ${Object.keys(INKS).join(", ")}, or #rrggbb.`, "invalid");
}

export function sizeOf(size: unknown): Size {
  const { w, h } = (size ?? {}) as Partial<Size>;
  const to = { w: Math.round(within(w, 1, MAX_SIDE, "A width")), h: Math.round(within(h, 1, MAX_SIDE, "A height")) };
  if (to.w * to.h > MAX_PIXELS) reject(`A picture is at most ${MAX_PIXELS / 1_000_000} million pixels.`, "too-big");
  return to;
}

/** The part to keep, inside the original. Null where that is all of it. */
function cropOf(crop: unknown, full: Size): Rect | null {
  if (crop === null) return null;
  const { x, y, w, h } = (crop ?? {}) as Partial<Rect>;
  const to = cropKept({ x: within(x, -MAX_SIDE, 100_000, "A crop's x"), y: within(y, -MAX_SIDE, 100_000, "A crop's y"), w: within(w, 1, 100_000, "A crop's width"), h: within(h, 1, 100_000, "A crop's height") }, full);
  if (to && (to.w < 1 || to.h < 1)) reject("Nothing of the picture is in this crop.", "invalid");
  return to;
}
const toneOf = (color: unknown): Color => {
  const { light = 0, contrast = 0, color: strength = 0, warmth = 0 } = (color ?? {}) as Partial<Color>;
  const to = { light, contrast, color: strength, warmth };
  for (const [name, value] of Object.entries(to)) within(value, -100, 100, name[0]!.toUpperCase() + name.slice(1));
  return to;
};
const cutOf = (cut: unknown): Cut | null => {
  if (cut === null) return null;
  const { reach, inside } = (cut ?? {}) as Partial<Cut>;
  return { reach: within(reach, 0, 100, "How far it reaches"), inside: inside === true };
};

/** The parts of a look that were sent, checked, and as they are kept. */
export function lookOf(sent: unknown, full: Size): Partial<Look> {
  if (typeof sent !== "object" || !sent) return reject("Say what to change.", "invalid");
  const from = sent as Partial<Record<keyof Look, unknown>>;
  const to: Partial<Look> = {};
  if ("crop" in from) to.crop = cropOf(from.crop, full);
  if ("turn" in from) to.turn = [0, 1, 2, 3].includes(from.turn as number) ? (from.turn as Look["turn"]) : reject("A picture turns by quarters: 0, 1, 2 or 3.", "invalid");
  if ("flip" in from) to.flip = from.flip === true;
  if ("size" in from) to.size = from.size === null ? null : sizeOf(from.size);
  if ("color" in from) to.color = toneOf(from.color);
  if ("cut" in from) to.cut = cutOf(from.cut);
  if ("behind" in from) to.behind = from.behind === null ? null : colorOf(from.behind);
  return lookKept(to, full);
}

const isStrokeKind = (kind: unknown): kind is Stroke["kind"] => typeof kind === "string" && (STROKES as readonly string[]).includes(kind);

export function strokeOf(sent: unknown): Stroke {
  const { id, kind, size, points } = (sent ?? {}) as Partial<Stroke>;
  if (!isStrokeKind(kind)) return reject("A stroke is fill, erase or restore.", "invalid");
  return strokeKept({ id: idOf(id), kind, size: within(size, 0.5, MAX_SIDE, "How wide it is"), points: pointsOf(points, 1) });
}

export function markOf(sent: unknown): Mark {
  const { id, kind, color, size, points, text } = (sent ?? {}) as Partial<Mark>;
  if (!MARKS.includes(kind as Mark["kind"])) return reject(`A mark is one of ${MARKS.join(", ")}.`, "invalid");
  const [least, most] = kind === "pen" || kind === "marker" ? [1] : kind === "text" ? [1, 2] : [2, 4];
  const mark = { id: idOf(id), kind: kind!, color: colorOf(color), size: within(size, 0.5, MAX_SIDE, "A mark's size"), points: pointsOf(points, least!, most) };
  return markKept(kind === "text" ? { ...mark, text: wordsOf(text, MAX_WORDS, "Words on a picture") } : mark);
}

export function wordsOf(text: unknown, most = MAX_TEXT, what = "A comment"): string {
  const words = typeof text === "string" ? text.trim() : "";
  if (!words) return reject("Send some text.", "empty");
  if (words.length > most) reject(`${what} is at most ${most} characters.`, "too-long");
  return words;
}

/** Where a comment is: a point, or a part of the picture. */
export function placeOf(x: unknown, y: unknown, w: unknown, h: unknown): { x: number; y: number; w?: number; h?: number } {
  const [left, top] = pointsOf([x, y], 1) as [number, number];
  if (!w || !h) return { x: left, y: top };
  return { x: left, y: top, w: tenth(within(w, 0, 100_000, "Its width")), h: tenth(within(h, 0, 100_000, "Its height")) };
}
