export interface Vec {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  /** Screen offset of the world origin, in CSS px. */
  x: number;
  y: number;
  zoom: number;
}

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 256;
/** Zoom factor per Cmd/Ctrl +/- press. */
export const ZOOM_STEP = 2;

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function screenToWorld(v: Viewport, p: Vec): Vec {
  return { x: (p.x - v.x) / v.zoom, y: (p.y - v.y) / v.zoom };
}

export function worldToScreen(v: Viewport, p: Vec): Vec {
  return { x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y };
}

/** Zooms to `zoom`, keeping the world point under screen point `anchor` fixed. */
export function zoomAround(v: Viewport, anchor: Vec, zoom: number): Viewport {
  const z = clampZoom(zoom);
  const world = screenToWorld(v, anchor);
  return { zoom: z, x: anchor.x - world.x * z, y: anchor.y - world.y * z };
}

/** A viewport showing `rect` centered in a `size` screen with `padding` px around it, at most 100% for small content. */
export function fitRect(rect: Rect, size: { width: number; height: number }, padding: number, maxZoom = 1): Viewport {
  const availableW = Math.max(1, size.width - padding * 2);
  const availableH = Math.max(1, size.height - padding * 2);
  const zoom = clampZoom(Math.min(maxZoom, availableW / Math.max(rect.width, 1e-6), availableH / Math.max(rect.height, 1e-6)));
  return { zoom, x: size.width / 2 - (rect.x + rect.width / 2) * zoom, y: size.height / 2 - (rect.y + rect.height / 2) * zoom };
}
