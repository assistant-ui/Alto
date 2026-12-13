// Pinch from inside a canvas window. A trackpad pinch is a ctrl+wheel (Chrome,
// Electron) or a gesture (Safari), and over a cross-origin app frame or a
// Browser view it goes there, never to the canvas. In the canvas layout the
// sandbox runtime (workers/sandbox/src/inject.ts) and the Browser's preload
// (apps/desktop) catch it and hand it to the shell; the shell maps it into
// page coordinates and dispatches CANVAS_PINCH, which the canvas zooms by.

export const CANVAS_PINCH = "appos:canvas-pinch";

/** A pinch at a point in the shell page's CSS pixels. Either a wheel delta
 * (deltaY, deltaMode) or a gesture's scale change since the last one. */
export interface CanvasPinch {
  clientX: number;
  clientY: number;
  deltaY?: number;
  deltaMode?: number;
  scale?: number;
}

/** What a frame or view sends: the same, in its own CSS pixels. */
interface InnerPinch {
  x: number;
  y: number;
  deltaY?: number;
  deltaMode?: number;
  scale?: number;
}

/** How much a pinch zooms by. Matches the canvas's own wheel zoom. */
export function pinchFactor(p: { deltaY?: number; deltaMode?: number; scale?: number }): number {
  if (p.scale !== undefined) return p.scale;
  const line = p.deltaMode === 1 ? 16 : 1;
  return Math.exp(-(p.deltaY ?? 0) * line * 0.01);
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** A pinch message from a frame, checked, or null. */
export function readInnerPinch(data: unknown): InnerPinch | null {
  const d = data as Record<string, unknown> | null;
  if (!d || !finite(d.x) || !finite(d.y)) return null;
  if (finite(d.scale) && d.scale > 0 && d.scale < 10) return { x: d.x, y: d.y, scale: d.scale };
  if (finite(d.deltaY) && Math.abs(d.deltaY) < 10_000) {
    return { x: d.x, y: d.y, deltaY: d.deltaY, deltaMode: d.deltaMode === 1 ? 1 : 0 };
  }
  return null;
}

/** Maps a pinch inside `el` (laid out at its own size, then scaled by the
 * canvas) to page coordinates. */
export function pinchInPage(el: Element, p: InnerPinch): CanvasPinch {
  const r = el.getBoundingClientRect();
  const w = (el as HTMLElement).offsetWidth;
  const k = w ? r.width / w : 1;
  return { clientX: r.left + p.x * k, clientY: r.top + p.y * k, deltaY: p.deltaY, deltaMode: p.deltaMode, scale: p.scale };
}

/** Hands a pinch to the canvas (a no-op when no canvas listens). */
export function forwardPinch(p: CanvasPinch) {
  window.dispatchEvent(new CustomEvent<CanvasPinch>(CANVAS_PINCH, { detail: p }));
}
