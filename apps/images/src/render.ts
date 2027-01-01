// The picture from its original and what was done to it. In this order: what was filled in, the background taken away,
// what was erased and brought back (Painter, in the original's pixels, which changes only as those do); then crop, turn and
// size, the colors, and a color behind it (compose, which can be done again for every move of a slider); then the marks.
import { colorMatrix, isPlainColor, LINE, MARKER, markPath, measure, scaled, scaleOf, at, strokePath, type Cut, type Look, type Mark, type Matrix, type Size, type Stroke } from "../shared/picture";
import { work } from "./work";

type Drawn = HTMLCanvasElement | ImageBitmap;

export function canvasOf({ w, h }: Size): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This picture is too large for the browser.");
  // To make it smaller: "high" is as rough as "low" in Safari, and the same as this in Chromium.
  ctx.imageSmoothingQuality = "medium";
  return [canvas, ctx];
}
const copyOf = (drawn: CanvasImageSource, full: Size) => {
  const [canvas, ctx] = canvasOf(full);
  ctx.drawImage(drawn, 0, 0, full.w, full.h);
  return [canvas, ctx] as const;
};
function brush(ctx: CanvasRenderingContext2D, stroke: Stroke, style: string | CanvasPattern) {
  [ctx.lineCap, ctx.lineJoin, ctx.lineWidth, ctx.strokeStyle] = ["round", "round", stroke.size, style];
  ctx.stroke(new Path2D(strokePath(stroke, [1, 0, 0, 1, 0, 0])));
}

/** `plain`, `gone`: of the background that was taken away (cutOut). */
export type Painted = { picture: Drawn; key: string; plain?: boolean; gone?: number };
/** What was asked of a Painter. `stays`: somebody waits for it, so it is finished whatever is asked for after it. */
type Asked = { stays?: true; painted?: Promise<Painted | undefined> };

/** One original with its strokes and without its background. It keeps what it made, so that one more stroke is only that stroke. */
export class Painter {
  readonly full: Size;
  readonly #original: ImageBitmap;
  /** What each filled stroke put there, by all that was filled up to it. */
  #patches = new Map<string, { canvas: HTMLCanvasElement; x: number; y: number } | null>();
  #filled: { key: string; canvas: HTMLCanvasElement } | undefined;
  #cut: { key: string; canvas: HTMLCanvasElement; plain?: boolean; gone?: number } | undefined;
  #brushed: { key: string; ids: string[]; canvas: HTMLCanvasElement } | undefined;
  #turn: Promise<unknown> = Promise.resolve();
  #last: Asked | undefined;

  constructor(original: ImageBitmap, full: Size) {
    this.#original = original;
    this.full = full;
  }
  get original(): ImageBitmap {
    return this.#original;
  }

  /** One at a time. Undefined when it was asked for something else meanwhile. */
  paint(strokes: readonly Stroke[], cut: Cut | null): Promise<Painted | undefined> {
    const mine: Asked = (this.#last = {});
    const wanted = () => mine.stays || mine === this.#last;
    mine.painted = this.#turn.then(() => (wanted() ? this.#paint(strokes, cut, wanted) : undefined));
    this.#turn = mine.painted.catch(() => {});
    return mine.painted;
  }
  /** What it was asked for last, for whoever waits for that. */
  whole(): Promise<Painted | undefined> | undefined {
    if (this.#last) this.#last.stays = true;
    return this.#last?.painted;
  }
  /** What it was asked for isn't wanted any more: the worker is free for what is. */
  stop() {
    this.#last = undefined;
  }

  async #paint(strokes: readonly Stroke[], cut: Cut | null, wanted: () => boolean): Promise<Painted | undefined> {
    const filled = await this.#fill(strokes.filter((one) => one.kind === "fill"), wanted);
    if (!filled) return undefined;
    let base: Painted = filled;
    if (cut) {
      const key = `${filled.key}|${JSON.stringify(cut)}`;
      if (this.#cut?.key !== key) {
        const [canvas, ctx] = copyOf(filled.picture, this.full);
        const { w, h } = this.full;
        const answer = await work({ data: ctx.getImageData(0, 0, w, h).data, w, h }, { cut });
        ctx.putImageData(new ImageData(answer.data, w, h), 0, 0);
        this.#cut = { key, canvas, plain: answer.plain, gone: answer.gone };
      }
      base = { picture: this.#cut.canvas, key, plain: this.#cut.plain, gone: this.#cut.gone };
    }
    const brushed = strokes.filter((one) => one.kind !== "fill");
    if (!brushed.length) return base;
    const ids = brushed.map((one) => one.id);
    const was = this.#brushed;
    const goesOn = was?.key === base.key && was.ids.every((id, i) => ids[i] === id);
    // A copy each time, so that whoever shows the one before sees another one come.
    const [canvas, ctx] = copyOf(goesOn ? was.canvas : base.picture, this.full);
    const original = ctx.createPattern(this.#original, "no-repeat")!;
    for (const stroke of brushed.slice(goesOn ? was.ids.length : 0)) {
      ctx.globalCompositeOperation = "destination-out";
      brush(ctx, stroke, "#000");
      ctx.globalCompositeOperation = "source-over";
      if (stroke.kind === "restore") brush(ctx, stroke, original);
    }
    this.#brushed = { key: base.key, ids, canvas };
    return { ...base, picture: canvas, key: `${base.key}|${ids.join()}` };
  }

  async #fill(fills: Stroke[], wanted: () => boolean): Promise<Painted | undefined> {
    const key = fills.map((one) => one.id).join();
    if (!key) return { picture: this.#original, key };
    if (this.#filled?.key === key) return { picture: this.#filled.canvas, key };
    const [canvas, ctx] = copyOf(this.#original, this.full);
    let upTo = "";
    let more = false;
    for (const stroke of fills) {
      upTo += `,${stroke.id}`;
      if (!this.#patches.has(upTo)) {
        this.#patches.set(upTo, await this.#patch(ctx, stroke));
        more = true;
      }
      if (!wanted()) return undefined;
      const patch = this.#patches.get(upTo);
      if (patch) ctx.drawImage(patch.canvas, patch.x, patch.y);
      else {
        ctx.globalCompositeOperation = "destination-out";
        brush(ctx, stroke, "#000");
        ctx.globalCompositeOperation = "source-over";
      }
    }
    // With a new one, what led elsewhere can't come back by a Redo: only what leads here is kept.
    if (more) for (const led of this.#patches.keys()) if (led !== upTo && !upTo.startsWith(`${led},`)) this.#patches.delete(led);
    this.#filled = { key, canvas };
    return { picture: canvas, key };
  }
  /** What goes over a stroke, worked out from as much around it as it is long, and kept only where the stroke is. Null where there is nothing around it but see-through. */
  async #patch(ctx: CanvasRenderingContext2D, { points, size }: Stroke) {
    const { w, h } = this.full;
    const [xs, ys] = [points.filter((_, i) => i % 2 === 0), points.filter((_, i) => i % 2 === 1)];
    const [l, t, r, b] = [Math.min(...xs) - size / 2, Math.min(...ys) - size / 2, Math.max(...xs) + size / 2, Math.max(...ys) + size / 2];
    const room = Math.max(48, r - l, b - t);
    const [x, y] = [Math.max(0, Math.floor(l - room)), Math.max(0, Math.floor(t - room))];
    const is = { w: Math.min(w, Math.ceil(r + room)) - x, h: Math.min(h, Math.ceil(b + room)) - y };
    // Farther than 2 pixels from the brush it is see-through (fillIn).
    const [left, top] = [Math.max(0, Math.floor(l - 2) - x), Math.max(0, Math.floor(t - 2) - y)];
    const own = { w: Math.min(is.w, Math.ceil(r + 2) - x) - left, h: Math.min(is.h, Math.ceil(b + 2) - y) - top };
    // A stroke beside the picture.
    if (is.w < 8 || is.h < 8 || own.w < 1 || own.h < 1) return null;
    const { data } = ctx.getImageData(x, y, is.w, is.h);
    let clear = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i]! < 16) clear++;
      if (data[i]! < 255) for (let c = 1; c <= 3; c++) data[i - c] = data[i - c]! + ((255 - data[i - c]!) * (255 - data[i]!)) / 255;
    }
    if (clear > (is.w * is.h) / 2) return null;
    const answer = await work({ data, ...is }, { fill: { points: points.map((n, i) => n - (i % 2 ? y : x)), size } });
    const [canvas, patch] = canvasOf(own);
    patch.putImageData(new ImageData(answer.data, is.w, is.h), -left, -top, left, top, own.w, own.h);
    return { canvas, x: x + left, y: y + top };
  }
}

/** The picture as it was placed, before its colors: a slider changes only those, many times a second. */
type Placed = { key: string; pixels: ImageData };
const placedOn = new WeakMap<HTMLCanvasElement, Placed>();

/** Draws the picture on a canvas, `detail` times as large as it shows (1 or less on screen). */
export function compose(canvas: HTMLCanvasElement, painted: Painted, look: Look, full: Size, detail: number): void {
  const { size, matrix } = measure(look, full);
  const [w, h] = [Math.max(1, Math.round(size.w * detail)), Math.max(1, Math.round(size.h * detail))];
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This picture is too large for the browser.");
  const place = () => {
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    else ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.imageSmoothingQuality = scaleOf(matrix) * detail < 1 ? "medium" : "high";
    ctx.setTransform(...scaled(matrix, detail));
    ctx.drawImage(painted.picture, 0, 0, full.w, full.h);
    ctx.restore();
  };
  if (isPlainColor(look.color)) {
    placedOn.delete(canvas);
    place();
  } else {
    const key = JSON.stringify([painted.key, look.crop, look.turn, look.flip, look.size, detail]);
    let from = placedOn.get(canvas);
    if (from?.key !== key) {
      place();
      from = { key, pixels: ctx.getImageData(0, 0, w, h) };
      placedOn.set(canvas, from);
    }
    ctx.putImageData(colored(from.pixels, look.color), 0, 0);
  }
  if (!look.behind) return;
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = look.behind;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
function colored({ data, width, height }: ImageData, color: Look["color"]): ImageData {
  const [a, b, c, d, e, f, g, h, i, j, k, l] = colorMatrix(color) as [number, number, number, number, number, number, number, number, number, number, number, number];
  const out = new ImageData(width, height);
  const to = out.data;
  for (let p = 0; p < data.length; p += 4) {
    const [red, green, blue] = [data[p]!, data[p + 1]!, data[p + 2]!];
    to[p] = a * red + b * green + c * blue + d;
    to[p + 1] = e * red + f * green + g * blue + h;
    to[p + 2] = i * red + j * green + k * blue + l;
    to[p + 3] = data[p + 3]!;
  }
  return out;
}

const FACE = '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
/** Where each line of a mark's words stands: the middle of its foot. */
export function linesOf(mark: Mark, m: Matrix): { size: number; lines: { text: string; x: number; y: number }[] } {
  const [x, y] = at(m, mark.points[0]!, mark.points[1]!);
  const size = mark.size * scaleOf(m);
  const lines = (mark.text ?? "").split("\n");
  return { size, lines: lines.map((text, i) => ({ text, x, y: y + (i - (lines.length - 1) / 2) * size * LINE + size * 0.35 })) };
}
function drawMarks(ctx: CanvasRenderingContext2D, marks: readonly Mark[], m: Matrix) {
  [ctx.lineCap, ctx.lineJoin, ctx.textAlign] = ["round", "round", "center"];
  for (const mark of marks) {
    ctx.globalAlpha = mark.kind === "marker" ? MARKER.opacity : 1;
    if (mark.kind === "text") {
      const { size, lines } = linesOf(mark, m);
      ctx.font = `500 ${size}px ${FACE}`;
      ctx.fillStyle = mark.color;
      for (const { text, x, y } of lines) ctx.fillText(text, x, y);
    } else {
      const { d, width } = markPath(mark, m);
      [ctx.strokeStyle, ctx.lineWidth] = [mark.color, width];
      ctx.stroke(new Path2D(d));
    }
  }
  ctx.globalAlpha = 1;
}

export type Kind = "png" | "jpeg" | "webp";
/** The picture as a file, `by` times as large as it shows. A JPEG has white where the others are see-through. */
export async function fileOf(painted: Painted, look: Look, full: Size, marks: readonly Mark[], { by, kind, quality = 0.92 }: { by: number; kind: Kind; quality?: number }): Promise<Blob> {
  if (marks.some((mark) => mark.kind === "text")) await document.fonts.load(`500 20px ${FACE}`).catch(() => []);
  const [canvas, ctx] = canvasOf({ w: 1, h: 1 });
  compose(canvas, painted, kind === "jpeg" && !look.behind ? { ...look, behind: "#ffffff" } : look, full, by);
  drawMarks(ctx, marks, scaled(measure(look, full).matrix, by));
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, `image/${kind}`, quality));
  if (!blob) throw new Error("This picture is too large for the browser.");
  return blob;
}
/** The picture in at most `most` pixels a side, for an agent to look at: a JPEG's data: address. */
export async function glance(painted: Painted, look: Look, full: Size, marks: readonly Mark[], most = 1280): Promise<string> {
  const { size } = measure(look, full);
  const blob = await fileOf(painted, look, full, marks, { by: Math.min(1, most / Math.max(size.w, size.h)), kind: "jpeg", quality: 0.8 });
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}
