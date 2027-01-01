// Lightbox's model, no DOM: the scene source's registry (lightbox.json), the
// frames each scene gets, the canvas layout (a section per surface), the
// camera (pan and zoom around the pointer), which frames are on screen, and
// the pins. Ported from nomOS's first Lightbox (nomos docs/specs/lightbox.md).

type Device = "desktop" | "phone";
export type Scheme = "light" | "dark";

/** A device's frame, in CSS pixels: a 1440×900 Mac window and a 390×844 iPhone. */
export const DEVICES: Record<Device, { width: number; height: number; label: string }> = {
  desktop: { width: 1440, height: 900, label: "Desktop" },
  phone: { width: 390, height: 844, label: "Phone" },
};
const ALL_DEVICES: Device[] = ["desktop", "phone"];
const ALL_SCHEMES: Scheme[] = ["light", "dark"];

/** One scene: a page of the source (relative to it) in one state. */
interface Scene {
  id: string;
  surface: string;
  title: string;
  /** `harness/board.html?item=LIFE-767`: the frame adds `phoneQuery` on a phone, then `scheme`. */
  page: string;
  phoneQuery?: string;
  devices?: Device[];
  schemes?: Scheme[];
  note?: string;
}

/** A scene source's lightbox.json. `feedback` and `pins` are URLs relative to the source; without them, no pins. */
export interface Registry {
  name: string;
  scenes: Scene[];
  feedback?: string;
  pins?: string;
}

const str = (v: unknown, max: number) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);
const subset = <T extends string>(v: unknown, all: T[]): T[] | undefined =>
  Array.isArray(v) ? (v.filter((x): x is T => all.includes(x as T)) as T[]) : undefined;

/**
 * A registry as the source at `base` sent it, checked: scenes without an id, surface, title or page are dropped, ids
 * once. A page, `feedback` or `pins` that resolves off the source's origin goes too: a `javascript:` page would run
 * on Lightbox's origin, and another host would get the person's local network access and pins.
 */
export function parseRegistry(raw: unknown, base: string): Registry {
  const origin = new URL(base).origin;
  const onSource = (path: string | undefined) => {
    try {
      return path !== undefined && new URL(path, base).origin === origin ? path : undefined;
    } catch {
      return undefined;
    }
  };
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(r.scenes)) throw new Error("That source has no scenes (lightbox.json needs a scenes list).");
  const seen = new Set<string>();
  const scenes: Scene[] = [];
  for (const s of r.scenes.slice(0, 2000) as Record<string, unknown>[]) {
    const id = str(s?.id, 200);
    const surface = str(s?.surface, 100);
    const title = str(s?.title, 200);
    const page = onSource(str(s?.page, 2000));
    if (!id || !surface || !title || !page || seen.has(id)) continue;
    seen.add(id);
    const devices = subset(s.devices, ALL_DEVICES);
    const schemes = subset(s.schemes, ALL_SCHEMES);
    const phoneQuery = str(s.phoneQuery, 500);
    const note = str(s.note, 500);
    scenes.push({ id, surface, title, page, ...(phoneQuery && { phoneQuery }), ...(devices?.length && { devices }), ...(schemes?.length && { schemes }), ...(note && { note }) });
  }
  const feedback = onSource(str(r.feedback, 500));
  const pins = onSource(str(r.pins, 500));
  return { name: str(r.name, 100) ?? "Scenes", scenes, ...(feedback && { feedback }), ...(pins && { pins }) };
}

/** A frame's page: the scene's page on the source, with the phone's query and the scheme. None for a page off the source's origin. */
export function frameSrc(source: string, scene: Scene, device: Device, scheme: Scheme): string | undefined {
  // The parsed URL is checked, not the page as written: the parser drops spaces, tabs and newlines, so " javascript:…"
  // parses as javascript:, which a frame runs as Lightbox. http(s) too, since a blob: URL has its maker's origin.
  const base = new URL(source);
  if (!URL.canParse(scene.page, base)) return undefined;
  const url = new URL(scene.page, base);
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.origin !== base.origin) return undefined;
  const extra = [device === "phone" ? scene.phoneQuery : undefined, `scheme=${scheme}`].filter(Boolean).join("&");
  url.search = url.search ? `${url.search}&${extra}` : `?${extra}`;
  return url.href;
}

/** A frame: a scene on one device in one scheme. */
interface Frame {
  id: string;
  scene: Scene;
  device: Device;
  scheme: Scheme;
  width: number;
  height: number;
}

export const frameId = (scene: string, device: Device, scheme: Scheme) => `${scene}@${device}-${scheme}`;

/** Each scene on each of its devices, in the schemes asked for that it has; a scene with none of them keeps its own. */
function framesFor(scenes: Scene[], schemes: Scheme[]): Frame[] {
  const of = (scene: Scene, want: Scheme[]) =>
    want
      .filter((s) => !scene.schemes || scene.schemes.includes(s))
      .flatMap((scheme) => (scene.devices ?? ALL_DEVICES).map((device): Frame => ({ id: frameId(scene.id, device, scheme), scene, device, scheme, ...DEVICES[device] })));
  return scenes.flatMap((scene) => {
    const own = of(scene, schemes);
    return own.length ? own : of(scene, scene.schemes ?? []);
  });
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Placed = Frame & Rect;
export interface Section extends Rect {
  surface: string;
  frames: Placed[];
}

/** Canvas pixels: between frames, between scenes, a frame's label, a section's header, between rows and sections. */
export const LAYOUT = { gap: 40, sceneGap: 160, label: 44, header: 400, rowGap: 200, sectionGap: 360, rowWidth: 15000 };

/** A section per surface, top to bottom; in one, each scene's frames side by side, scenes left to right, wrapping. */
export function layout(scenes: Scene[], schemes: Scheme[]): Section[] {
  const sections: Section[] = [];
  let y = 0;
  for (const surface of [...new Set(scenes.map((s) => s.surface))]) {
    const placed: Placed[] = [];
    let x = 0;
    let rowY = y + LAYOUT.header;
    let rowHeight = 0;
    let width = 0;
    for (const scene of scenes.filter((s) => s.surface === surface)) {
      const frames = framesFor([scene], schemes);
      if (!frames.length) continue;
      const groupWidth = frames.reduce((w, f) => w + f.width, 0) + LAYOUT.gap * (frames.length - 1);
      if (x > 0 && x + groupWidth > LAYOUT.rowWidth) {
        x = 0;
        rowY += rowHeight + LAYOUT.rowGap;
        rowHeight = 0;
      }
      for (const f of frames) {
        placed.push({ ...f, x, y: rowY + LAYOUT.label });
        x += f.width + LAYOUT.gap;
        rowHeight = Math.max(rowHeight, LAYOUT.label + f.height);
      }
      width = Math.max(width, x - LAYOUT.gap);
      x += LAYOUT.sceneGap - LAYOUT.gap;
    }
    if (!placed.length) continue;
    const height = rowY + rowHeight - y;
    sections.push({ surface, x: 0, y, width, height, frames: placed });
    y += height + LAYOUT.sectionGap;
  }
  return sections;
}

export function bounds(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}

/** The canvas point at the screen's top left, and screen pixels per canvas pixel. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}
const ZOOM = { min: 0.02, max: 4 };
const clampZoom = (z: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, z));

const toCanvas = (c: Camera, sx: number, sy: number) => ({ x: c.x + sx / c.zoom, y: c.y + sy / c.zoom });

/** Zooms by `factor`, keeping the canvas point under (sx, sy) where it is. */
export function zoomAt(c: Camera, sx: number, sy: number, factor: number): Camera {
  const zoom = clampZoom(c.zoom * factor);
  const p = toCanvas(c, sx, sy);
  return { x: p.x - sx / zoom, y: p.y - sy / zoom, zoom };
}

export const panBy = (c: Camera, dx: number, dy: number): Camera => ({ ...c, x: c.x - dx / c.zoom, y: c.y - dy / c.zoom });

/** A wheel delta in screen pixels: Firefox counts a mouse wheel's in lines (deltaMode 1). */
export const wheelPixels = (delta: number, deltaMode: number) => delta * (deltaMode === 1 ? 16 : deltaMode === 2 ? 800 : 1);

/** How much a ctrl+wheel zooms by: a trackpad pinch (Chrome, Firefox) or ⌘/Ctrl-scroll. Chrome's pinch deltas are 100·ln(scale), so this follows the fingers. */
export const wheelZoom = (deltaY: number, deltaMode = 0) => Math.exp(-wheelPixels(deltaY, deltaMode) * 0.01);

export interface Point {
  x: number;
  y: number;
}

/**
 * Two fingers moved from `from` to `to` (screen points): zooms by how far
 * apart they moved and pans with their midpoint, so the canvas point between
 * them stays between them.
 */
export function pinchBy(c: Camera, from: [Point, Point], to: [Point, Point]): Camera {
  const mid = ([a, b]: [Point, Point]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const apart = ([a, b]: [Point, Point]) => Math.hypot(a.x - b.x, a.y - b.y);
  const m0 = mid(from);
  const m1 = mid(to);
  const d0 = apart(from);
  const zoomed = zoomAt(c, m0.x, m0.y, d0 > 0 ? apart(to) / d0 : 1);
  return panBy(zoomed, m1.x - m0.x, m1.y - m0.y);
}

/** The camera that shows `r` whole in a `vw`×`vh` screen, centred, `pad` screen pixels around it. */
export function fit(r: Rect, vw: number, vh: number, pad = 48): Camera {
  const zoom = clampZoom(Math.min((vw - 2 * pad) / Math.max(1, r.width), (vh - 2 * pad) / Math.max(1, r.height)));
  return { x: r.x + r.width / 2 - vw / 2 / zoom, y: r.y + r.height / 2 - vh / 2 / zoom, zoom };
}

/** The rects on a `vw`×`vh` screen, or within `margin` screen pixels of it. */
export function visible<T extends Rect>(c: Camera, vw: number, vh: number, rects: T[], margin = 200): T[] {
  const left = c.x - margin / c.zoom;
  const top = c.y - margin / c.zoom;
  const right = c.x + (vw + margin) / c.zoom;
  const bottom = c.y + (vh + margin) / c.zoom;
  return rects.filter((r) => r.x < right && r.x + r.width > left && r.y < bottom && r.y + r.height > top);
}

/** Below this zoom a frame is a placeholder: a whole section of live pages at once is too heavy. */
export const LIVE_ZOOM = 0.08;

/** Which frames keep their page: those on screen, then the most recently seen (newest first), up to `cap`. */
export function keepLoaded(onScreen: string[], recent: string[], cap: number): string[] {
  return [...new Set([...onScreen, ...recent])].slice(0, Math.max(cap, onScreen.length));
}

/** A pin as the source lists it: where it is, the comment, and its thread's state. */
export interface PinState {
  id: string;
  scene: string;
  device: Device;
  scheme: Scheme;
  x: number;
  y: number;
  comment: string;
  at?: string;
  state: "open" | "done";
  label: string;
  url?: string;
}

/** Pins as the source sent them, checked (a pin this canvas can't place is dropped). */
export function parsePins(raw: unknown): PinState[] {
  const list = (raw as { pins?: unknown })?.pins;
  if (!Array.isArray(list)) return [];
  return list.slice(0, 5000).flatMap((p: Record<string, unknown>): PinState[] => {
    const id = str(p?.id, 100);
    const scene = str(p?.scene, 200);
    // A long one is cut, not dropped: the source keeps it, and Send has already said it went.
    const comment = str(p?.comment, Infinity)?.slice(0, 8000);
    if (!id || !scene || !comment || !ALL_DEVICES.includes(p.device as Device) || !ALL_SCHEMES.includes(p.scheme as Scheme)) return [];
    if (typeof p.x !== "number" || typeof p.y !== "number") return [];
    const url = str(p.url, 2000);
    return [
      {
        id,
        scene,
        device: p.device as Device,
        scheme: p.scheme as Scheme,
        x: p.x,
        y: p.y,
        comment,
        ...(str(p.at, 40) && { at: p.at as string }),
        state: p.state === "done" ? "done" : "open",
        label: str(p.label, 60) ?? (p.state === "done" ? "Done" : "Open"),
        ...(url && /^https?:\/\//.test(url) && { url }),
      },
    ];
  });
}

/** The pins of each scene, in the registry's order, newest first in each; then those of scenes it no longer lists, by id. */
export function pinsByScene(scenes: Scene[], pins: PinState[]): { scene: Pick<Scene, "id" | "title" | "surface">; pins: PinState[] }[] {
  const listed = new Set(scenes.map((s) => s.id));
  const gone = [...new Set(pins.map((p) => p.scene))].filter((id) => !listed.has(id));
  return [...scenes, ...gone.map((id) => ({ id, title: id, surface: "Not on the canvas" }))]
    .map((scene) => ({ scene, pins: pins.filter((p) => p.scene === scene.id).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")) }))
    .filter((g) => g.pins.length);
}

/** A new pin's id: the source dedupes on it, so a retry is harmless. */
export const newPinId = () => `lbx_${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

/** A point on a frame's box on screen, in the frame's own pixels: the pixel it falls in, so always one of the page's. */
export function framePoint(box: { left: number; top: number; width: number; height: number }, frame: { width: number; height: number }, clientX: number, clientY: number) {
  const pixel = (at: number, size: number) => Math.min(size - 1, Math.max(0, Math.floor(at * size)));
  return { x: pixel((clientX - box.left) / box.width, frame.width), y: pixel((clientY - box.top) / box.height, frame.height) };
}

/** A source URL as typed: http(s) only, ending in "/" (a lightbox.json URL means its folder). */
export function normalizeUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.hash = "";
  url.search = "";
  if (url.pathname.endsWith("/lightbox.json")) url.pathname = url.pathname.slice(0, -"lightbox.json".length);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}
