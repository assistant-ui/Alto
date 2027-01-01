// Ambient occlusion for one map tile from Mapterhorn's elevation: how much of the sky each spot of ground sees, found by
// sweeping lines across the tile in 8 directions and keeping the hull of the ground behind (Timonen's line-sweep
// ambient obscurance, which rreusser's notebook runs on these same tiles). Valleys and the feet of slopes come out
// darker, open ground and ridges white, so drawn with "multiply" it shades only what the sky can't reach.
import { DEM_TILES } from "./sources";

/** What the page asks for, and what it gets back. */
export type Ask = { id: number; z: number; x: number; y: number };
/** `ms`: the work alone, without fetching the ground; none for a tile worked out before. */
export type Answer = { id: number; image: ImageBitmap; ms?: number } | { id: number; problem: string };

/** Worked at half the tiles' 512px: the shading is broad, and it's a quarter of the work. */
const SIZE = 256;
/** The neighbors' ground taken in around the tile, so a ridge just past its edge still shades it. */
const PAD = 32;
const N = SIZE + 2 * PAD;
/** How much darker shade gets: 1 is the sky's share as it is, which barely shows. */
const STRENGTH = 2.5;
const DIRECTIONS = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [dx, dy])).filter(([dx, dy]) => dx || dy);

/** Kept most recent last: elevation for neighbors that come up again, and the tiles worked out. */
const ground = new Map<string, Promise<Float32Array | undefined>>();
const done = new Map<string, ImageData>();
const keep = <T>(cache: Map<string, T>, key: string, value: T, most: number) => {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > most) cache.delete(cache.keys().next().value!);
  return value;
};

/** A tile's elevation in meters at SIZE px, or nothing where there's no tile. Terrarium packs meters in red, green and blue. */
function elevation(z: number, x: number, y: number) {
  const key = `${z}/${x}/${y}`;
  const had = ground.get(key);
  if (had) return keep(ground, key, had, 48);
  const made = (async () => {
    const got = await fetch(DEM_TILES.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
    if (!got.ok) return undefined;
    const bitmap = await createImageBitmap(await got.blob());
    const full = bitmap.width;
    const canvas = new OffscreenCanvas(full, full).getContext("2d", { willReadFrequently: true })!;
    canvas.drawImage(bitmap, 0, 0);
    const { data } = canvas.getImageData(0, 0, full, full);
    // Decoded first, then averaged: averaging the colors would mix bytes that mean different things.
    const out = new Float32Array(SIZE * SIZE);
    const by = full / SIZE;
    for (let i = 0; i < full * full; i++) {
      const p = i * 4;
      out[Math.floor(Math.floor(i / full) / by) * SIZE + Math.floor((i % full) / by)] += (data[p]! * 256 + data[p + 1]! + data[p + 2]! / 256 - 32768) / (by * by);
    }
    return out;
  })().catch(() => undefined);
  return keep(ground, key, made, 48);
}

/** Adds what each spot sees of the sky along direction (dx, dy) into `sky`: 1 for open, less behind a rise. */
function sweep(height: Float32Array, step: number, dx: number, dy: number, sky: Float32Array, at: Float64Array, top: Float64Array) {
  for (let b = 0; b < 4 * N; b++) {
    const side = b % 4;
    const along = Math.floor(b / 4);
    const [x0, y0] = side === 0 ? [along, 0] : side === 1 ? [along, N - 1] : side === 2 ? [0, along] : [N - 1, along];
    // Only where a line enters the grid.
    const bx = x0 - dx;
    const by = y0 - dy;
    if (bx >= 0 && bx < N && by >= 0 && by < N) continue;
    let n = 0;
    for (let x = x0, y = y0, t = 0; x >= 0 && x < N && y >= 0 && y < N; x += dx, y += dy, t += step) {
      const k = y * N + x;
      const h = height[k]!;
      // The hull point that rises most steeply from here is the horizon; the ones before it never will be again.
      while (n >= 2 && (top[n - 2]! - h) * (t - at[n - 1]!) >= (top[n - 1]! - h) * (t - at[n - 2]!)) n--;
      const rise = n ? top[n - 1]! - h : 0;
      const run = n ? t - at[n - 1]! : 1;
      // cos² of the horizon's angle: the share of this slice of sky that lights the ground.
      sky[k]! += rise > 0 ? (run * run) / (rise * rise + run * run) : 1;
      at[n] = t;
      top[n] = h;
      n++;
    }
  }
}

async function occlusion(z: number, x: number, y: number): Promise<[ImageData, number?]> {
  const key = `${z}/${x}/${y}`;
  const had = done.get(key);
  if (had) return [keep(done, key, had, 256)];
  const tiles = 2 ** z;
  const near = await Promise.all([-1, 0, 1].flatMap((ty) => [-1, 0, 1].map((tx) => (y + ty < 0 || y + ty >= tiles ? undefined : elevation(z, (x + tx + tiles) % tiles, y + ty)))));
  const center = near[4];
  if (!center) throw new Error(`no elevation for ${key}`);
  const start = performance.now();
  const height = new Float32Array(N * N);
  for (let my = 0; my < N; my++)
    for (let mx = 0; mx < N; mx++) {
      const gx = mx - PAD;
      const gy = my - PAD;
      const tx = Math.floor(gx / SIZE);
      const ty = Math.floor(gy / SIZE);
      const tile = near[(ty + 1) * 3 + tx + 1];
      // A missing neighbor (the poles, or a tile that failed) repeats this tile's edge.
      height[my * N + mx] = tile ? tile[(gy - ty * SIZE) * SIZE + gx - tx * SIZE]! : center[Math.min(SIZE - 1, Math.max(0, gy)) * SIZE + Math.min(SIZE - 1, Math.max(0, gx))]!;
    }
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / tiles)));
  const meters = (40075016.686 * Math.cos(lat)) / (SIZE * tiles);
  const sky = new Float32Array(N * N);
  const at = new Float64Array(N);
  const top = new Float64Array(N);
  for (const [dx, dy] of DIRECTIONS) sweep(height, meters * Math.hypot(dx!, dy!), dx!, dy!, sky, at, top);
  const image = new ImageData(SIZE, SIZE);
  for (let py = 0; py < SIZE; py++)
    for (let px = 0; px < SIZE; px++) {
      const open = sky[(py + PAD) * N + px + PAD]! / DIRECTIONS.length;
      const p = (py * SIZE + px) * 4;
      image.data[p] = image.data[p + 1] = image.data[p + 2] = 255 * Math.max(0, 1 - STRENGTH * (1 - open));
      image.data[p + 3] = 255;
    }
  return [keep(done, key, image, 256), performance.now() - start];
}

self.onmessage = async ({ data: { id, z, x, y } }: MessageEvent<Ask>) => {
  try {
    const [data, ms] = await occlusion(z, x, y);
    const image = await createImageBitmap(data);
    self.postMessage({ id, image, ms } satisfies Answer, { transfer: [image] });
  } catch (e) {
    self.postMessage({ id, problem: e instanceof Error ? e.message : String(e) } satisfies Answer);
  }
};
