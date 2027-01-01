// How an agent speaks of the picture, over MCP and as Alto's assistant: it sees the
// picture as it shows, so every place and size is a share of that, 0 to 1 from its top left corner. Here are what its
// tools take, and the ways from there to the original's pixels and back.
import { markOf } from "alto-ui/as-seen";
import { at, backTo, flipped, INKS, inverse, MARKS, measure, natural, PLAIN, placed, scaleOf, STROKES, turned, type Color, type Look, type Mark, type Rect, type Size, type Stroke, type Thread } from "./picture";

type Picture = { look: Look; full: Size };
type Pair = [number, number];

const SHARE = { type: "number", minimum: 0, maximum: 1 } as const;
const TONE = { type: "integer", minimum: -100, maximum: 100 } as const;
const COLORS = `${Object.keys(INKS).join(", ")}, or #rrggbb`;
const BRUSH = { type: "number", minimum: 0.001, maximum: 1 } as const;
const POINTS = { type: "array", minItems: 1, maxItems: 2000, items: { type: "array", minItems: 2, maxItems: 2, items: { type: "number" } } } as const;

/** Refuses a number outside of the range its schema gives it, which toolport doesn't check: a brush of 5 would be five pictures wide. */
function check(schema: object, sent: object, of = "") {
  for (const [name, n] of Object.entries(sent)) {
    const { minimum, maximum = Infinity } = (schema as Record<string, { minimum?: number; maximum?: number } | undefined>)[name] ?? {};
    // To four places, as agents are told them: 1 - 0.7 - 0.3 is a little under 0.
    if (minimum !== undefined && n !== null && !(share(n) >= minimum && share(n) <= maximum)) throw new Error(`${of}${name} is ${maximum === Infinity ? `at least ${minimum}` : `from ${minimum} to ${maximum}`}, not ${n}.`);
  }
}

export const WHERE = "Places and sizes are shares of the picture as it shows now, 0 to 1 from its top left corner.";
export const EDIT = {
  description: `Changes the whole picture: crops it to a part, turns it, mirrors it, makes it larger or smaller, changes its light and colors, and takes its background away. Only what is named changes, and it all comes off again: the original stays. ${WHERE}`,
  schema: {
    type: "object",
    properties: {
      original: { type: "boolean", description: "True: first back to the original, without crop, turn, size, colors or a background taken away." },
      crop: { type: ["object", "null"] as string[], description: "The part to keep. null: all of the picture again.", properties: { x: SHARE, y: SHARE, width: SHARE, height: SHARE }, required: ["x", "y", "width", "height"], additionalProperties: false },
      turn: { type: "integer", enum: [90, 180, 270], description: "To the right, in degrees." },
      flip: { type: "string", enum: ["sideways", "down"] },
      width: { type: "integer", minimum: 1, description: "In pixels. With only one of width and height the other follows." },
      height: { type: "integer", minimum: 1 },
      light: TONE,
      contrast: TONE,
      color: { ...TONE, description: "How strong its colors are: -100 is black and white." },
      warmth: TONE,
      background: { type: "string", enum: ["keep", "remove"], description: "remove: see-through where the background was, found by its colors from the edges in. Best on a plain one." },
      reach: { type: "integer", minimum: 0, maximum: 100, description: "With background remove: how far from the background's colors still goes. 35 unless given. More where some of it stays, less where the subject goes too." },
      inside: { type: "boolean", description: "With background remove: also where the subject closes around it, as in a ring or an o." },
      behind: { type: ["string", "null"] as string[], description: `A color under what is see-through: ${COLORS}. null for none.` },
    },
    additionalProperties: false,
  },
} as const;
export type EditAsk = { original?: boolean; crop?: { x: number; y: number; width: number; height: number } | null; turn?: 90 | 180 | 270; flip?: "sideways" | "down"; width?: number; height?: number; background?: "keep" | "remove"; reach?: number; inside?: boolean; behind?: string | null } & Partial<Color>;

/** What an edit changes of the look. */
export function editOf(ask: EditAsk, { look: now, full }: Picture): Partial<Look> {
  check(EDIT.schema.properties, ask);
  let look = ask.original ? PLAIN : now;
  if (ask.crop === null) look = { ...look, ...placed(look, full, { crop: null }) };
  else if (ask.crop) {
    const { size, matrix } = measure(look, full);
    const { x, y, width, height } = ask.crop;
    check(EDIT.schema.properties.crop.properties, { x, y, width, height }, "crop.");
    look = { ...look, ...placed(look, full, { crop: backTo(matrix, { x: x * size.w, y: y * size.h, w: width * size.w, h: height * size.h }) }) };
  }
  if (ask.turn) look = { ...look, ...placed(look, full, turned(look, (ask.turn / 90) as 1 | 2 | 3)) };
  if (ask.flip) look = { ...look, ...placed(look, full, flipped(look, ask.flip)) };
  if (ask.width || ask.height) {
    const is = natural(look, full);
    look = { ...look, size: { w: Math.max(1, Math.round(ask.width ?? (ask.height! * is.w) / is.h)), h: Math.max(1, Math.round(ask.height ?? (ask.width! * is.h) / is.w)) } };
  }
  const { light, contrast, color, warmth } = { ...look.color, ...Object.fromEntries(Object.entries(ask).filter(([key]) => key in look.color)) };
  look = { ...look, color: { light, contrast, color, warmth } };
  if (ask.background === "keep") look = { ...look, cut: null };
  else if (ask.background === "remove" || (look.cut && (ask.reach !== undefined || ask.inside !== undefined))) look = { ...look, cut: { reach: ask.reach ?? look.cut?.reach ?? REACH, inside: ask.inside ?? look.cut?.inside ?? true } };
  if (ask.behind !== undefined) look = { ...look, behind: ask.behind };
  return Object.fromEntries(Object.entries(look).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(now[key as keyof Look])));
}
/** How far a background taken away reaches unless somebody says. */
export const REACH = 35;

export const DRAW = {
  description: `Draws on the picture, over everything: a pen's or a marker's line through its points, an arrow (its second point is its head), a line, a box or an ellipse between two corners, or words around one point. Up to 50 at a time. ${WHERE} Answers their ids, which undraw takes.`,
  schema: {
    type: "object",
    properties: {
      marks: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: MARKS },
            points: { ...POINTS, description: "[x, y] each." },
            color: { type: "string", description: `${COLORS}. Red unless given.` },
            size: { type: "number", minimum: 0.0005, maximum: 0.5, description: "How thick its line is, or how high its letters are, as a share of the picture's width. 0.005 and 0.045 unless given." },
            text: { type: "string", description: "Only for text: the words." },
          },
          required: ["kind", "points"],
          additionalProperties: false,
        },
      },
    },
    required: ["marks"],
    additionalProperties: false,
  },
} as const;
export type DrawAsk = { kind: Mark["kind"]; points: Pair[]; color?: string; size?: number; text?: string };
const back = (points: Pair[], { look, full }: Picture) => {
  const { size, matrix } = measure(look, full);
  const to = inverse(matrix);
  return { points: points.flatMap(([x, y]) => at(to, x * size.w, y * size.h)), long: (share: number) => (share * size.w) / scaleOf(matrix) };
};
export function drawnOf({ kind, points, color = "red", size = kind === "text" ? 0.045 : 0.005, text }: DrawAsk, picture: Picture, id: string): Mark {
  if (kind !== "text" && text?.trim()) throw new Error(`A mark of kind ${kind} has no words, and nothing was drawn. Send its text as a mark of its own, of kind text.`);
  const { points: to, long } = back(points, picture);
  const { properties } = DRAW.schema.properties.marks.items;
  // After a crop or a turn info can list a larger share than that: it is still no more than that of the original.
  if (long(size) > properties.size.maximum * Math.max(picture.full.w, picture.full.h)) check(properties, { size });
  return { id, kind, color, size: Math.max(0.5, long(size)), points: to, ...(kind === "text" && { text: text ?? "" }) };
}

export const TOUCH = {
  description: `Paints over a part of the picture with a round brush, along points. fill: takes a thing out and closes the picture over it, from what is around it: cover all of the thing, its shadow too, and little else. erase: see-through there. restore: the original back there. ${WHERE} Answers its id, which untouch takes.`,
  schema: {
    type: "object",
    properties: { kind: { type: "string", enum: STROKES }, points: POINTS, size: { ...BRUSH, description: "How wide the brush is, as a share of the picture's width." } },
    required: ["kind", "points", "size"],
    additionalProperties: false,
  },
} as const;
export type TouchAsk = { kind: Stroke["kind"]; points: Pair[]; size: number };
export function touchOf({ kind, points, size }: TouchAsk, picture: Picture, id: string): Stroke {
  check(TOUCH.schema.properties, { size });
  const { points: to, long } = back(points, picture);
  return { id, kind, size: Math.max(0.5, long(size)), points: to };
}

export const PLACE = { x: SHARE, y: SHARE, width: { ...SHARE, description: "With height: it is about this part of the picture, not a point." }, height: SHARE } as const;
export function placeIn({ x, y, width = 0, height = 0 }: { x: number; y: number; width?: number; height?: number }, { look, full }: Picture): Rect {
  // After a crop comments can list an area that goes over the edges.
  if (x > 1 || y > 1 || x + width < 0 || y + height < 0) check(PLACE, { x, y, width, height });
  const { size, matrix } = measure(look, full);
  return backTo(matrix, { x: x * size.w, y: y * size.h, w: width * size.w, h: height * size.h });
}

// What an agent is told

const share = (n: number) => Math.round(n * 10_000) / 10_000;
/** The picture and what was done to it, in an agent's words. */
export function tell({ look, full }: Picture, { strokes, marks, threads }: { strokes: Stroke[]; marks: Mark[]; threads: Thread[] }) {
  const { size, matrix } = measure(look, full);
  return {
    width: size.w,
    height: size.h,
    original: { width: full.w, height: full.h },
    edits: { cropped: !!look.crop, turned: look.turn * 90, mirrored: look.flip, resized: !!look.size, ...look.color, background: look.cut ? { removed: true, ...look.cut } : "kept", behind: look.behind },
    touches: strokes.map(({ id, kind }) => ({ id, kind })),
    marks: marks.map(({ id, kind, color, size: thick, points, text }) => ({
      id,
      kind,
      color,
      size: share((thick * scaleOf(matrix)) / size.w),
      // A line drawn by hand has hundreds: where it starts and ends says enough.
      points: pairs(points).filter((_, i, all) => all.length <= 4 || i === 0 || i === all.length - 1).map(([x, y]) => shown(matrix, size, x, y)),
      ...(text !== undefined && { text }),
    })),
    open_comments: threads.filter((thread) => !thread.resolved).length,
  };
}
const pairs = (points: number[]): Pair[] => Array.from({ length: points.length / 2 }, (_, i) => [points[i * 2]!, points[i * 2 + 1]!]);
const shown = (matrix: Parameters<typeof at>[0], size: Size, x: number, y: number): Pair => {
  const [left, top] = at(matrix, x, y);
  return [share(left / size.w), share(top / size.h)];
};
/** The comments, each with where it is in the picture as it shows. */
export function tellThreads(threads: Thread[], { look, full }: Picture) {
  const { size, matrix } = measure(look, full);
  return threads.map(({ id, x, y, w, h, resolved, notes }) => {
    const [left, top] = shown(matrix, size, x, y);
    const [right, bottom] = shown(matrix, size, x + (w ?? 0), y + (h ?? 0));
    return { thread: id, x: Math.min(left, right), y: Math.min(top, bottom), ...(w !== undefined && { width: share(Math.abs(right - left)), height: share(Math.abs(bottom - top)) }), resolved, notes: notes.map(({ id, by, at, text }) => ({ id, by, at, text })) };
  });
}

/** A mark of the picture as it shows, comments aside: a page draws it for agents once for each. */
export const drawnAs = (id: string, look: Look, strokes: Stroke[], marks: Mark[]): string => markOf([id, look, strokes, marks]);
