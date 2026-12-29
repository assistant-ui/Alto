// The work on single pixels that a canvas can't do: a background taken away (cutOut), and a hole closed over from what is
// around it (fillIn). It runs in a worker (pixels-worker.ts). The same picture and settings give the same pixels on
// every page, so only the settings are kept in the file.
import type { Cut, Points } from "../shared/picture";

export type Pixels = { data: Uint8ClampedArray<ArrayBuffer>; w: number; h: number };

// A background taken away
//
// 1. The colors in the upper corners are the background's, and the ones along the edges that go on from them, as a sky
//    does. What else is at an edge is often the subject.
// 2. From the edges in, a pixel that is near enough to the ones beside it, and to those colors, is background too, so it
//    follows a shadow or a gradient and stops at the subject.
// 3. Along the line between both a pixel is part one, part the other: how much of each is worked out from the colors on
//    either side, and what it had of the background goes from its color as well, so no pale rim is left.
// The first two look at the picture in at most this many pixels, the last at all of it.
const LOOKED_AT = 1_000_000;

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
/** Colors as far apart as they look (OKLab), three numbers each. */
function seen(rgba: Uint8ClampedArray): Float32Array {
  const out = new Float32Array((rgba.length / 4) * 3);
  for (let i = 0, o = 0; i < rgba.length; i += 4, o += 3) {
    const [r, g, b] = [LINEAR[rgba[i]!]!, LINEAR[rgba[i + 1]!]!, LINEAR[rgba[i + 2]!]!];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    out[o] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    out[o + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    out[o + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  }
  return out;
}

/** The picture in fewer pixels, each the mean of those it stands for. */
function smaller({ data, w, h }: Pixels, to: number): Pixels {
  const by = Math.min(1, Math.sqrt(to / (w * h)));
  if (by === 1) return { data, w, h };
  const [sw, sh] = [Math.max(1, Math.round(w * by)), Math.max(1, Math.round(h * by))];
  const out = new Uint8ClampedArray(sw * sh * 4);
  for (let y = 0; y < sh; y++) {
    const [y0, y1] = [Math.floor((y * h) / sh), Math.max(Math.floor((y * h) / sh) + 1, Math.floor(((y + 1) * h) / sh))];
    for (let x = 0; x < sw; x++) {
      const [x0, x1] = [Math.floor((x * w) / sw), Math.max(Math.floor((x * w) / sw) + 1, Math.floor(((x + 1) * w) / sw))];
      let [r, g, b, a, n] = [0, 0, 0, 0, 0];
      for (let v = y0; v < y1; v++)
        for (let u = x0; u < x1; u++, n++) {
          const i = (v * w + u) * 4;
          const alpha = data[i + 3]!;
          r += data[i]! * alpha;
          g += data[i + 1]! * alpha;
          b += data[i + 2]! * alpha;
          a += alpha;
        }
      const o = (y * sw + x) * 4;
      if (a) [out[o], out[o + 1], out[o + 2]] = [r / a, g / a, b / a];
      out[o + 3] = a / n;
    }
  }
  return { data: out, w: sw, h: sh };
}

const FAR = 0.055;
const CLEAR = 16;

/** `plain`: its background is one color, which goes cleanly. `gone`: the share of the picture that went. */
export function cutOut(whole: Pixels, { reach, inside }: Cut): { data: Uint8ClampedArray<ArrayBuffer>; plain: boolean; gone: number } {
  const small = smaller(whole, LOOKED_AT);
  const { w, h } = small;
  const count = w * h;
  const lab = seen(small.data);
  const clear = (p: number) => small.data[p * 4 + 3]! < CLEAR;
  const apart = (p: number, l: number, a: number, b: number) => Math.hypot(lab[p * 3]! - l, lab[p * 3 + 1]! - a, lab[p * 3 + 2]! - b);

  // The background's colors.
  type Found = { l: number; a: number; b: number; n: number };
  const colors = (of: number[]): Found[] => {
    const found: Found[] = [];
    for (const p of of) {
      if (clear(p)) continue;
      const near = found.find((c) => apart(p, c.l, c.a, c.b) < FAR);
      if (!near) found.length < 64 && found.push({ l: lab[p * 3]!, a: lab[p * 3 + 1]!, b: lab[p * 3 + 2]!, n: 1 });
      else {
        near.n++;
        near.l += (lab[p * 3]! - near.l) / near.n;
        near.a += (lab[p * 3 + 1]! - near.a) / near.n;
        near.b += (lab[p * 3 + 2]! - near.b) / near.n;
      }
    }
    return found.sort((a, b) => b.n - a.n);
  };
  const [corners, rim]: [number[], number[]] = [[], []];
  const thick = Math.max(1, Math.round(Math.min(w, h) * 0.008));
  for (let i = 0; i < thick; i++) {
    for (let x = 0; x < w; x++) (x < w * 0.14 || x >= w * 0.86 ? corners : rim).push(i * w + x);
    for (let y = thick; y < h; y++) (y < h * 0.14 ? corners : rim).push(y * w + i, y * w + w - 1 - i);
  }
  const solid = corners.filter((p) => !clear(p)).length;
  // See-through there, it was cut out before: only what is see-through is background.
  const grounds = solid < corners.length / 2 ? [] : colors(corners).filter((c) => c.n > solid * 0.12);
  if (grounds.length) {
    const others = colors(rim).filter((c) => c.n > rim.length * 0.02);
    for (let i = 0; i < grounds.length; i++) for (const c of others) if (!grounds.includes(c) && Math.hypot(c.l - grounds[i]!.l, c.a - grounds[i]!.a, c.b - grounds[i]!.b) < 0.09) grounds.push(c);
  }
  const all = [...corners, ...rim];
  const plain = all.filter((p) => clear(p) || (grounds[0] && apart(p, grounds[0].l, grounds[0].a, grounds[0].b) < FAR)).length > all.length * 0.9;
  const near = 0.02 + (reach / 100) ** 1.5 * 0.28;
  /** How far each pixel is from the background's colors. */
  const off = new Float32Array(count);
  for (let p = 0; p < count; p++) off[p] = clear(p) ? 0 : grounds.reduce((least, c) => Math.min(least, apart(p, c.l, c.a, c.b)), 9);

  // From the edges in. `ref`: the color the background had on the way to each pixel.
  const ground = new Uint8Array(count);
  const ref = new Float32Array(count * 3);
  const queue = new Int32Array(count);
  let [head, tail] = [0, 0];
  const enter = (p: number, l: number, a: number, b: number) => {
    ground[p] = 1;
    [ref[p * 3], ref[p * 3 + 1], ref[p * 3 + 2]] = [l, a, b];
    queue[tail++] = p;
  };
  const seed = (p: number) => !ground[p] && off[p]! < near * 1.2 && enter(p, lab[p * 3]!, lab[p * 3 + 1]!, lab[p * 3 + 2]!);
  for (let x = 0; x < w; x++) (seed(x), seed((h - 1) * w + x));
  for (let y = 0; y < h; y++) (seed(y * w), seed(y * w + w - 1));
  while (head < tail) {
    const p = queue[head++]!;
    const x = p % w;
    const [l, a, b] = [ref[p * 3]!, ref[p * 3 + 1]!, ref[p * 3 + 2]!];
    for (const q of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
      if (q < 0 || q >= count || ground[q]) continue;
      if (clear(q)) enter(q, l, a, b);
      else if (off[q]! < near * 2.2 && apart(q, l, a, b) < near && (clear(p) || apart(q, lab[p * 3]!, lab[p * 3 + 1]!, lab[p * 3 + 2]!) < near * 0.8 + 0.01)) enter(q, l * 0.92 + lab[q * 3]! * 0.08, a * 0.92 + lab[q * 3 + 1]! * 0.08, b * 0.92 + lab[q * 3 + 2]! * 0.08);
    }
  }
  /** Goes over each group of touching pixels that `are` something. */
  const groups = (are: (p: number) => boolean, each: (group: Int32Array) => void) => {
    const been = new Uint8Array(count);
    for (let start = 0; start < count; start++) {
      if (been[start] || !are(start)) continue;
      let [from, to] = [0, 1];
      queue[0] = start;
      been[start] = 1;
      while (from < to) {
        const p = queue[from++]!;
        const x = p % w;
        for (const q of [x ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
          if (q >= 0 && q < count && !been[q] && are(q)) {
            been[q] = 1;
            queue[to++] = q;
          }
      }
      each(queue.subarray(0, to));
    }
  };
  // Inside, only what is as even as the background: a light spot on the subject isn't.
  if (inside) groups((p) => !ground[p] && off[p]! < near * 0.5, (group) => group.length >= Math.max(6, count * 0.00001) && group.reduce((sum, p) => sum + off[p]!, 0) < group.length * near * 0.2 && group.forEach((p) => void (ground[p] = 1)));
  // Specks that are hardly another color were noise in the background.
  groups((p) => !ground[p], (group) => group.length < Math.max(5, count * 0.00003) && group.every((p) => off[p]! < near * 2.5) && group.forEach((p) => void (ground[p] = 1)));

  // The line between both.
  const around = (p: number, r: number, each: (q: number, far: number) => void) => {
    const [x, y] = [p % w, Math.floor(p / w)];
    for (let v = Math.max(0, y - r); v <= Math.min(h - 1, y + r); v++) for (let u = Math.max(0, x - r); u <= Math.min(w - 1, x + r); u++) each(v * w + u, Math.hypot(u - x, v - y));
  };
  const rgb = small.data;
  /** 1 where a pixel can be part of both, and 2 where its color is surely the subject's: inside it, or as far from the background as a thin line gets. */
  const kind = new Uint8Array(count);
  let gone = 0;
  for (let p = 0; p < count; p++) {
    gone += ground[p]!;
    let mixed = false;
    around(p, 2, (q) => {
      if (ground[q] !== ground[p]) mixed = true;
    });
    if (mixed) kind[p] = 1;
    if (ground[p]) continue;
    let [touches, most] = [false, true];
    around(p, 1, (q) => {
      if (ground[q]) touches = true;
      if (off[q]! > off[p]! + 0.004) most = false;
    });
    if (!touches || most) kind[p]! |= 2;
  }

  const data = new Uint8ClampedArray(whole.data);
  const [kx, ky] = [w / whole.w, h / whole.h];
  let last = -1;
  /** The background's color by the pixel, and the subject's it can be. */
  const back = [0, 0, 0];
  let fronts: { r: number; g: number; b: number; far: number }[] = [];
  for (let y = 0, i = 0; y < whole.h; y++) {
    for (let x = 0; x < whole.w; x++, i += 4) {
      const p = Math.min(h - 1, Math.floor((y + 0.5) * ky)) * w + Math.min(w - 1, Math.floor((x + 0.5) * kx));
      if (!(kind[p]! & 1)) {
        if (ground[p]) data[i + 3] = 0;
        continue;
      }
      if (p !== last) {
        last = p;
        let n = 0;
        back.fill(0);
        fronts = [];
        around(p, 4, (q, far) => {
          if (ground[q] && !clear(q)) {
            const weight = kind[q]! & 1 ? 1 : 6;
            n += weight;
            for (let c = 0; c < 3; c++) back[c]! += rgb[q * 4 + c]! * weight;
          } else if (kind[q]! & 2) fronts.push({ r: rgb[q * 4]!, g: rgb[q * 4 + 1]!, b: rgb[q * 4 + 2]!, far });
        });
        if (n) for (let c = 0; c < 3; c++) back[c]! /= n;
        else fronts = [];
      }
      if (!fronts.length) {
        if (ground[p]) data[i + 3] = 0;
        continue;
      }
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      const [br, bg, bb] = back as [number, number, number];
      let [share, cost] = [ground[p] ? 0 : 1, Infinity];
      let front = fronts[0]!;
      for (const f of fronts) {
        const [dr, dg, db] = [f.r - br, f.g - bg, f.b - bb];
        const long = dr * dr + dg * dg + db * db;
        if (long < 150) continue;
        const part = Math.min(1, Math.max(0, ((r - br) * dr + (g - bg) * dg + (b - bb) * db) / long));
        const rest = Math.hypot(r - br - part * dr, g - bg - part * dg, b - bb - part * db);
        const price = rest / 12 + f.far * 0.35 + (1 - part) * 0.8;
        if (price < cost) [share, cost, front] = [part, price, f];
      }
      share = Math.min(1, Math.max(0, (share - 0.07) / 0.86));
      data[i + 3] = Math.round(data[i + 3]! * share);
      if (!share || share === 1) continue;
      const solid = Math.max(share, 0.25);
      data[i] = Math.min(255, Math.max(0, (r - (1 - solid) * br) / solid)) * 0.7 + front.r * 0.3;
      data[i + 1] = Math.min(255, Math.max(0, (g - (1 - solid) * bg) / solid)) * 0.7 + front.g * 0.3;
      data[i + 2] = Math.min(255, Math.max(0, (b - (1 - solid) * bb) / solid)) * 0.7 + front.b * 0.3;
    }
  }
  return { data, plain, gone: gone / count };
}

// A hole closed over
//
// In a small picture, piece after piece from the rim in, first where a line runs into the hole, so that it goes on
// (Criminisi's way): each is the piece of the rest that goes best with what is there. Then in larger ones, where each
// pixel looks for a better place to come from near the one it had (PatchMatch). All of it is copied and not mixed, which
// keeps it as sharp as the rest. Where all around the hole is smooth, the colors simply run into each other.

/** The most pixels a side of what is worked on has. The copying is done at full size. */
const WORKED = 300;
const FIRST = 150;
const R = 3;

/** The pixels a round brush goes over, and how far beyond them the new ones run into the old. */
function brushed({ w, h }: Pick<Pixels, "w" | "h">, points: Points, size: number): Float32Array {
  const far = new Float32Array(w * h).fill(Infinity);
  const r = size / 2;
  for (let i = 0; i < points.length; i += 2) {
    const [ax, ay] = [points[Math.max(0, i - 2)]!, points[Math.max(1, i - 1)]!];
    const [bx, by] = [points[i]!, points[i + 1]!];
    const long = (bx - ax) ** 2 + (by - ay) ** 2;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r - 4)); y <= Math.min(h - 1, Math.max(ay, by) + r + 4); y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r - 4)); x <= Math.min(w - 1, Math.max(ax, bx) + r + 4); x++) {
        const t = long ? Math.min(1, Math.max(0, ((x + 0.5 - ax) * (bx - ax) + (y + 0.5 - ay) * (by - ay)) / long)) : 0;
        const d = Math.hypot(x + 0.5 - ax - t * (bx - ax), y + 0.5 - ay - t * (by - ay)) - r;
        if (d < far[y * w + x]!) far[y * w + x] = d;
      }
  }
  return far;
}

/** `grain`: how rough the picture is around each pixel, and in the hole about as rough as around that. */
type Plane = { rgb: Float32Array; hole: Uint8Array; grain?: Float32Array; w: number; h: number };
/** What a piece as rough as the place it goes to is worth. Without it smooth ones win: they are never far off. */
const GRAIN = 5;
const rougher = (grain: Float32Array | undefined, p: number, q: number) => (grain ? GRAIN * (grain[p]! - grain[q]!) ** 2 : 0);
/** Half as large. A pixel is of the hole when most of what it stands for is. */
function half({ rgb, hole, grain, w, h }: Plane): Plane {
  const [sw, sh] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
  const to: Plane = { rgb: new Float32Array(sw * sh * 3), hole: new Uint8Array(sw * sh), grain: grain && new Float32Array(sw * sh), w: sw, h: sh };
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      const o = y * sw + x;
      let n = 0;
      for (const p of [y * 2 * w + x * 2, y * 2 * w + Math.min(w - 1, x * 2 + 1), Math.min(h - 1, y * 2 + 1) * w + x * 2, Math.min(h - 1, y * 2 + 1) * w + Math.min(w - 1, x * 2 + 1)]) {
        if (hole[p]) continue;
        n++;
        for (let c = 0; c < 3; c++) to.rgb[o * 3 + c]! += rgb[p * 3 + c]!;
      }
      if (n < 2) to.hole[o] = 1;
      if (grain) to.grain![o] = grain[y * 2 * w + x * 2]!;
      if (n) for (let c = 0; c < 3; c++) to.rgb[o * 3 + c]! /= n;
    }
  return to;
}
/** Fills the hole with what is around it, running into each other. */
function smooth(plane: Plane): void {
  if (!plane.hole.includes(1)) return;
  if (Math.min(plane.w, plane.h) <= 2) {
    const mean = [0, 0, 0];
    const known = plane.hole.reduce((n, is) => n + (is ? 0 : 1), 0);
    plane.hole.forEach((is, p) => !is && mean.forEach((_, c) => void (mean[c]! += plane.rgb[p * 3 + c]! / known)));
    plane.hole.forEach((is, p) => is && mean.forEach((m, c) => void (plane.rgb[p * 3 + c] = m)));
    return;
  }
  const under = half(plane);
  smooth(under);
  const { rgb, hole, w, h } = plane;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (hole[y * w + x]) for (let c = 0; c < 3; c++) rgb[(y * w + x) * 3 + c] = between(under.rgb, under.w, under.h, (x + 0.5) / 2 - 0.5, (y + 0.5) / 2 - 0.5, c);
  // Without steps where one large pixel met the next.
  const holes: number[] = [];
  hole.forEach((is, p) => is && holes.push(p));
  for (let round = 0; round < 6; round++)
    for (const p of holes) {
      const x = p % w;
      const beside = [x ? p - 1 : p, x < w - 1 ? p + 1 : p, p >= w ? p - w : p, p < w * (h - 1) ? p + w : p];
      for (let c = 0; c < 3; c++) rgb[p * 3 + c] = beside.reduce((sum, q) => sum + rgb[q * 3 + c]!, 0) / 4;
    }
}
function between(rgb: Float32Array, w: number, h: number, x: number, y: number, c: number): number {
  const [x0, y0] = [Math.min(w - 1, Math.max(0, Math.floor(x))), Math.min(h - 1, Math.max(0, Math.floor(y)))];
  const [x1, y1] = [Math.min(w - 1, x0 + 1), Math.min(h - 1, y0 + 1)];
  const [u, v] = [Math.min(1, Math.max(0, x - x0)), Math.min(1, Math.max(0, y - y0))];
  const get = (px: number, py: number) => rgb[(py * w + px) * 3 + c]!;
  return (get(x0, y0) * (1 - u) + get(x1, y0) * u) * (1 - v) + (get(x0, y1) * (1 - u) + get(x1, y1) * u) * v;
}

/** Where each pixel in and right around the hole takes its own from: a pixel's number, or -1. */
function matched(plane: Plane, was: Int32Array, wasW: number, chance: () => number): Int32Array | undefined {
  const { rgb, hole, grain, w, h } = plane;
  const near = (p: number) => {
    const [x, y] = [p % w, Math.floor(p / w)];
    for (let v = Math.max(0, y - R); v <= Math.min(h - 1, y + R); v++) for (let u = Math.max(0, x - R); u <= Math.min(w - 1, x + R); u++) if (hole[v * w + u]) return true;
    return false;
  };
  const targets: number[] = [];
  const sources: number[] = [];
  const good = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const [x, y] = [p % w, Math.floor(p / w)];
    if (near(p)) targets.push(p);
    else if (x >= R && y >= R && x < w - R && y < h - R) (sources.push(p), (good[p] = 1));
  }
  if (sources.length < 20) return undefined;
  // What is known counts for more than what is still a guess, and that for less the further in it is.
  const sure = new Float32Array(w * h).fill(1);
  for (let deep = 1, edge = targets.filter((p) => hole[p]), left = new Set(edge); left.size; deep++) {
    edge = [...left].filter((p) => [p % w ? p - 1 : p, p % w < w - 1 ? p + 1 : p, p - w, p + w].some((q) => q >= 0 && q < w * h && !left.has(q)));
    if (!edge.length) break;
    for (const p of edge) sure[p] = Math.max(0.02, 0.55 * 0.8 ** deep);
    for (const p of edge) left.delete(p);
  }
  const from = new Int32Array(w * h).fill(-1);
  const price = new Float32Array(w * h);
  /** How unlike the pieces around two pixels are, or more than `most`. */
  const unlike = (p: number, q: number, most: number): number => {
    const [x, y] = [p % w, Math.floor(p / w)];
    let [sum, n] = [0, 0];
    for (let v = -R; v <= R; v++) {
      if (y + v < 0 || y + v >= h) continue;
      for (let u = -R; u <= R; u++) {
        if (x + u < 0 || x + u >= w) continue;
        const [a, b] = [p + v * w + u, q + v * w + u];
        const weight = sure[a]!;
        n += weight;
        sum += weight * ((rgb[a * 3]! - rgb[b * 3]!) ** 2 + (rgb[a * 3 + 1]! - rgb[b * 3 + 1]!) ** 2 + (rgb[a * 3 + 2]! - rgb[b * 3 + 2]!) ** 2);
      }
      if (sum > most * (2 * R + 1) ** 2) return Infinity;
    }
    return sum / n + rougher(grain, p, q);
  };
  const any = () => sources[Math.floor(chance() * sources.length)]!;
  const holes = targets.filter((p) => hole[p]);
  for (const p of targets) {
    const [x, y] = [p % w, Math.floor(p / w)];
    const old = was[Math.min(was.length / wasW - 1, y >> 1) * wasW + Math.min(wasW - 1, x >> 1)]!;
    const q = old < 0 ? -1 : (Math.floor(old / wasW) * 2 + (y & 1)) * w + (old % wasW) * 2 + (x & 1);
    from[p] = q >= 0 && good[q] ? q : any();
  }
  for (const p of holes) for (let c = 0; c < 3; c++) rgb[p * 3 + c] = rgb[from[p]! * 3 + c]!;
  for (let round = 0; round < 3; round++) {
    for (const p of targets) price[p] = unlike(p, from[p]!, Infinity);
    for (let pass = 0; pass < 4; pass++) {
      const back = pass % 2 === 1;
      for (let i = 0; i < targets.length; i++) {
        const p = targets[back ? targets.length - 1 - i : i]!;
        const step = back ? 1 : -1;
        const attempt = (q: number) => {
          if (q < 0 || q >= w * h || !good[q] || q === from[p]) return;
          const cost = unlike(p, q, price[p]!);
          if (cost < price[p]!) [price[p], from[p]] = [cost, q];
        };
        const x = p % w;
        if (x + step >= 0 && x + step < w && from[p + step]! >= 0) attempt(from[p + step]! - step);
        if (p + step * w >= 0 && p + step * w < w * h && from[p + step * w]! >= 0) attempt(from[p + step * w]! - step * w);
        for (let wide = Math.max(w, h); wide >= 1; wide /= 2) {
          const q = from[p]!;
          const u = Math.min(w - 1 - R, Math.max(R, (q % w) + Math.round((chance() * 2 - 1) * wide)));
          const v = Math.min(h - 1 - R, Math.max(R, Math.floor(q / w) + Math.round((chance() * 2 - 1) * wide)));
          attempt(v * w + u);
        }
      }
    }
    for (const p of holes) for (let c = 0; c < 3; c++) rgb[p * 3 + c] = rgb[from[p]! * 3 + c]!;
  }
  return from;
}

/** What goes over the picture where the brush went, see-through elsewhere. `points` and `size` in its pixels. */
export function fillIn(whole: Pixels, points: Points, size: number): Uint8ClampedArray<ArrayBuffer> {
  const { w, h } = whole;
  const far = brushed(whole, points, size);
  const by = Math.min(1, WORKED / Math.max(w, h));
  const plane: Plane = { w: Math.max(8, Math.round(w * by)), h: Math.max(8, Math.round(h * by)), rgb: new Float32Array(), hole: new Uint8Array() };
  plane.rgb = new Float32Array(plane.w * plane.h * 3);
  plane.hole = new Uint8Array(plane.w * plane.h);
  const [kx, ky] = [w / plane.w, h / plane.h];
  for (let y = 0; y < plane.h; y++)
    for (let x = 0; x < plane.w; x++) {
      const o = y * plane.w + x;
      let n = 0;
      for (let v = Math.floor(y * ky); v < Math.max(Math.floor(y * ky) + 1, Math.floor((y + 1) * ky)); v++)
        for (let u = Math.floor(x * kx); u < Math.max(Math.floor(x * kx) + 1, Math.floor((x + 1) * kx)); u++) {
          const p = Math.min(h - 1, v) * w + Math.min(w - 1, u);
          if (far[p]! <= 2) plane.hole[o] = 1;
          n++;
          for (let c = 0; c < 3; c++) plane.rgb[o * 3 + c]! += whole.data[p * 4 + c]!;
        }
      for (let c = 0; c < 3; c++) plane.rgb[o * 3 + c]! /= n;
    }

  plane.grain = grainOf(whole, far, plane);
  smooth(plane);
  const from = isSmooth(plane) ? undefined : worked(plane);
  // Where a copied piece is lighter or darker than what it meets, that runs out over the hole.
  const step: Plane = { ...plane, rgb: new Float32Array(plane.rgb.length), hole: new Uint8Array(plane.hole.length).fill(1) };
  if (from) {
    from.forEach((q, p) => {
      if (q < 0 || plane.hole[p]) return;
      step.hole[p] = 0;
      for (let c = 0; c < 3; c++) step.rgb[p * 3 + c] = Math.min(24, Math.max(-24, plane.rgb[p * 3 + c]! - plane.rgb[q * 3 + c]!));
    });
    smooth(step);
  }

  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (far[p]! >= 2) continue;
      const [px, py] = [(x + 0.5) / kx - 0.5, (y + 0.5) / ky - 0.5];
      const at = Math.min(plane.h - 1, Math.max(0, Math.round(py))) * plane.w + Math.min(plane.w - 1, Math.max(0, Math.round(px)));
      const source = from?.[at] ?? -1;
      let copy = -1;
      if (source >= 0) {
        const u = Math.round(x + ((source % plane.w) - (at % plane.w)) * kx);
        const v = Math.round(y + (Math.floor(source / plane.w) - Math.floor(at / plane.w)) * ky);
        if (u >= 0 && v >= 0 && u < w && v < h && far[v * w + u]! > 2) copy = v * w + u;
      }
      for (let c = 0; c < 3; c++) out[p * 4 + c] = copy >= 0 ? whole.data[copy * 4 + c]! + between(step.rgb, plane.w, plane.h, px, py, c) : between(plane.rgb, plane.w, plane.h, px, py, c);
      out[p * 4 + 3] = far[p]! <= 0 ? 255 : 255 * (1 - far[p]! / 2);
    }
  return out;
}

/** How rough the picture is around each pixel of `plane`: how much its own pixels, one beside the other, differ. */
function grainOf({ data, w, h }: Pixels, far: Float32Array, plane: Plane): Float32Array {
  const [kx, ky] = [w / plane.w, h / plane.h];
  const count = plane.w * plane.h;
  const [sum, n] = [new Float32Array(count), new Float32Array(count)];
  const light = (p: number) => data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11;
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const p = y * w + x;
      if (far[p]! <= 3) continue;
      const o = Math.min(plane.h - 1, Math.floor(y / ky)) * plane.w + Math.min(plane.w - 1, Math.floor(x / kx));
      // A line's edge says little about how rough the rest is.
      sum[o]! += Math.min(40, Math.abs(light(p) - light(p + 1)) + Math.abs(light(p) - light(p + w)));
      n[o]!++;
    }
  const wide = 4;
  const all: Plane = { rgb: new Float32Array(count * 3), hole: new Uint8Array(count), w: plane.w, h: plane.h };
  for (let y = 0; y < plane.h; y++)
    for (let x = 0; x < plane.w; x++) {
      const o = y * plane.w + x;
      let [total, of] = [0, 0];
      for (let v = Math.max(0, y - wide); v <= Math.min(plane.h - 1, y + wide); v++) for (let u = Math.max(0, x - wide); u <= Math.min(plane.w - 1, x + wide); u++) (total += sum[v * plane.w + u]!), (of += n[v * plane.w + u]!);
      if (n[o]) all.rgb[o * 3] = total / of;
      else all.hole[o] = 1;
    }
  smooth(all);
  return Float32Array.from({ length: count }, (_, o) => all.rgb[o * 3]!);
}

/** Whether there is nothing around the hole but smooth color. */
function isSmooth({ rgb, hole, w, h }: Plane): boolean {
  let [sum, n] = [0, 0];
  for (let p = 0; p < w * h; p++) {
    if (hole[p]) continue;
    const [x, y] = [p % w, Math.floor(p / w)];
    let by = false;
    for (let v = Math.max(0, y - 5); v <= Math.min(h - 1, y + 5) && !by; v++) for (let u = Math.max(0, x - 5); u <= Math.min(w - 1, x + 5); u++) if (hole[v * w + u]) by = true;
    if (!by || !x || !y) continue;
    n++;
    for (let c = 0; c < 3; c++) sum += Math.abs(rgb[p * 3 + c]! - rgb[(p - 1) * 3 + c]!) + Math.abs(rgb[p * 3 + c]! - rgb[(p - w) * 3 + c]!);
  }
  return !n || sum / n < 5;
}

/** Closes the hole from small to large, and says where each pixel of it comes from. */
function worked(plane: Plane): Int32Array | undefined {
  // The same picture is closed over the same way on every page.
  let state = 7;
  const chance = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const sizes = [plane];
  while (Math.max(sizes[0]!.w, sizes[0]!.h) > FIRST) sizes.unshift(half(sizes[0]!));
  let from = begun(sizes[0]!);
  for (let i = 1; i < sizes.length && from; i++) from = matched(sizes[i]!, from, sizes[i - 1]!.w, chance);
  return from;
}

/** Closes the hole piece after piece, and says where each pixel of it comes from. Undefined where there is too little to take from. */
function begun({ rgb, hole, grain, w, h }: Plane): Int32Array | undefined {
  const from = new Int32Array(w * h).fill(-1);
  /** How sure each pixel is: known, or as much as what it was put beside. */
  const sure = Float32Array.from(hole, (is) => (is ? 0 : 1));
  const left = new Set<number>();
  hole.forEach((is, p) => is && left.add(p));
  const sources: number[] = [];
  for (let y = R; y < h - R; y++)
    for (let x = R; x < w - R; x++) {
      let whole = true;
      for (let v = -R; v <= R && whole; v++) for (let u = -R; u <= R; u++) if (hole[(y + v) * w + x + u]) whole = false;
      if (whole) sources.push(y * w + x);
    }
  if (sources.length < 20) return undefined;
  // The colors right around the hole. A piece with others would bring back what was just taken out, or something else like it.
  const rim: number[][] = [];
  hole.forEach((is, p) => {
    if (is) return;
    const [x, y] = [p % w, Math.floor(p / w)];
    for (let v = Math.max(0, y - 4); v <= Math.min(h - 1, y + 4); v++)
      for (let u = Math.max(0, x - 4); u <= Math.min(w - 1, x + 4); u++) {
        if (!hole[v * w + u]) continue;
        const near = rim.find(([r, g, b]) => Math.hypot(rgb[p * 3]! - r!, rgb[p * 3 + 1]! - g!, rgb[p * 3 + 2]! - b!) < 30);
        if (near) near[3]!++;
        else rim.push([rgb[p * 3]!, rgb[p * 3 + 1]!, rgb[p * 3 + 2]!, 1]);
        return;
      }
  });
  const usual = rim.filter(([, , , n]) => n! > 2);
  const strange = Float32Array.from(hole, (_, p) => Math.max(0, Math.min(...usual.map(([r, g, b]) => Math.hypot(rgb[p * 3]! - r!, rgb[p * 3 + 1]! - g!, rgb[p * 3 + 2]! - b!))) - 30) ** 2);
  const light = (p: number) => rgb[p * 3]! * 0.3 + rgb[p * 3 + 1]! * 0.59 + rgb[p * 3 + 2]! * 0.11;
  /** The pixels of the piece around `p` that the picture has. */
  const piece = (p: number): number[] => {
    const [x, y] = [p % w, Math.floor(p / w)];
    const all: number[] = [];
    for (let v = -R; v <= R; v++) for (let u = -R; u <= R; u++) if (x + u >= 0 && x + u < w && y + v >= 0 && y + v < h) all.push(v * w + u);
    return all;
  };
  /** How much a piece is next: how much of it is known, and how strongly a line runs into the hole there. */
  const due = (p: number): number => {
    const x = p % w;
    const [l, r, t, b] = [x ? p - 1 : p, x < w - 1 ? p + 1 : p, p >= w ? p - w : p, p < w * (h - 1) ? p + w : p];
    const [nx, ny] = [Number(left.has(r)) - Number(left.has(l)), Number(left.has(b)) - Number(left.has(t))];
    const long = Math.hypot(nx, ny) || 1;
    const all = piece(p);
    let [known, line] = [0, 0];
    for (const d of all) {
      const q = p + d;
      known += sure[q]!;
      const qx = q % w;
      if (left.has(q) || !qx || qx === w - 1 || q < w || q >= w * (h - 1) || left.has(q - 1) || left.has(q + 1) || left.has(q - w) || left.has(q + w)) continue;
      const [gx, gy] = [light(q + 1) - light(q - 1), light(q + w) - light(q - w)];
      line = Math.max(line, Math.abs(-gy * (nx / long) + gx * (ny / long)));
    }
    return (known / all.length) * (line + 4);
  };
  while (left.size) {
    let [next, most] = [-1, -1];
    for (const p of left) {
      const x = p % w;
      if (!((x && !left.has(p - 1)) || (x < w - 1 && !left.has(p + 1)) || (p >= w && !left.has(p - w)) || (p < w * (h - 1) && !left.has(p + w)))) continue;
      const is = due(p);
      if (is > most) [next, most] = [p, is];
    }
    if (next < 0) return undefined;
    const all = piece(next);
    const known = all.filter((d) => !left.has(next + d));
    const missing = all.filter((d) => left.has(next + d));
    const [x, y] = [next % w, Math.floor(next / w)];
    let [best, least] = [sources[0]!, Infinity];
    for (const q of sources) {
      // Of two that are as good, the nearer one.
      let sum = known.length * (Math.hypot((q % w) - x, Math.floor(q / w) - y) * 0.6 + rougher(grain, next, q));
      for (const d of known) {
        const [a, b] = [(next + d) * 3, (q + d) * 3];
        sum += sure[next + d]! * ((rgb[a]! - rgb[b]!) ** 2 + (rgb[a + 1]! - rgb[b + 1]!) ** 2 + (rgb[a + 2]! - rgb[b + 2]!) ** 2);
        if (sum >= least) break;
      }
      if (sum < least) for (const d of missing) sum += strange[q + d]!;
      if (sum < least) [best, least] = [q, sum];
    }
    const now = known.reduce((sum, d) => sum + sure[next + d]!, 0) / all.length;
    for (const d of all) {
      const p = next + d;
      if (!left.delete(p)) continue;
      from[p] = best + d;
      sure[p] = now;
      for (let c = 0; c < 3; c++) rgb[p * 3 + c] = rgb[(best + d) * 3 + c]!;
    }
  }
  return from;
}
