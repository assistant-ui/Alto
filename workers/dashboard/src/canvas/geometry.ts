// Pure camera math for the canvas window manager. World coordinates are
// CSS pixels at zoom 1; the screen shows world point p at p * z + (x, y).

export interface Camera {
  x: number;
  y: number;
  z: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2.5;
/** Below this zoom, frames never take pointer input (the canvas pans). */
export const INTERACTIVE_ZOOM = 0.5;

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Zooms by `factor` keeping the screen point (sx, sy) fixed. */
export function zoomAt(cam: Camera, factor: number, sx: number, sy: number): Camera {
  const z = clampZoom(cam.z * factor);
  const k = z / cam.z;
  return { x: sx - (sx - cam.x) * k, y: sy - (sy - cam.y) * k, z };
}

/** The camera that shows `rect` centred in a viewport, with `pad` screen px around it. */
export function fitRect(rect: Rect, vw: number, vh: number, pad = 48, maxZoom = 1): Camera {
  const z = clampZoom(Math.min((vw - pad * 2) / rect.w, (vh - pad * 2) / rect.h, maxZoom));
  return {
    x: vw / 2 - (rect.x + rect.w / 2) * z,
    y: vh / 2 - (rect.y + rect.h / 2) * z,
    z,
  };
}

/** The smallest rect holding all of `rects`. */
export function bounds(rects: Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const r = Math.max(...rects.map((r) => r.x + r.w));
  const b = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: r - x, h: b - y };
}

export function overlaps(a: Rect, b: Rect, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

/**
 * Where a new window of size w×h goes: the first free slot in a grid
 * `cols` wide right of `anchor`, row by row, so windows tile out from Home.
 */
export function placeWindow(anchor: Rect, taken: Rect[], w: number, h: number, gap = 40, cols = 2): Rect {
  for (let row = 0; row < 24; row++) {
    for (let col = 0; col < cols; col++) {
      const r = { x: anchor.x + anchor.w + gap + col * (w + gap), y: anchor.y + row * (h + gap), w, h };
      if (!taken.some((t) => overlaps(r, t, gap / 2))) return r;
    }
  }
  return { x: anchor.x + anchor.w + gap, y: anchor.y + anchor.h + gap, w, h };
}

/** How much of `rect` the camera shows, 0–1. */
export function visibleFraction(rect: Rect, cam: Camera, vw: number, vh: number): number {
  const sx = rect.x * cam.z + cam.x;
  const sy = rect.y * cam.z + cam.y;
  const sw = rect.w * cam.z;
  const sh = rect.h * cam.z;
  const ix = Math.max(0, Math.min(vw, sx + sw) - Math.max(0, sx));
  const iy = Math.max(0, Math.min(vh, sy + sh) - Math.max(0, sy));
  return sw * sh > 0 ? (ix * iy) / (sw * sh) : 0;
}
