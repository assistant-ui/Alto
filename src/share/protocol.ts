// Shared frames: the wire format between the owner's canvas, the cloud's
// ShareRoom and guests' viewers, and the rules the room enforces. Pure, so
// the cloud worker and the dashboard use the same code.
//
// The owner's canvas is the only source of truth. The room stores no canvas
// content: it relays the owner's scene, window previews and cursor to
// guests, and guests' cursors (and, with "write" access, their edits) back
// to the owner, who applies edits only inside the shared frame.
import type { Note } from "../canvas/notes";

export type Access = "read" | "write";
export const isAccess = (a: unknown): a is Access => a === "read" || a === "write";

/** A share's public name: 16 random bytes, base64url. */
export const SHARE_ID_RE = /^[A-Za-z0-9_-]{22}$/;
/** The link's secret (in the #fragment, never the path): 32 random bytes, base64url. */
export const SHARE_KEY_RE = /^[A-Za-z0-9_-]{43}$/;
/** The WebSocket subprotocol a room answers with. */
export const SHARE_PROTOCOL = "appos-share";
/** The subprotocol prefix that carries the key (browsers can't set headers on WebSockets). */
export const KEY_PROTOCOL = "appos.share-key.";

export const MAX_GUESTS = 20;
/** Guests only send cursors, names and small edits. */
export const GUEST_MESSAGE_BYTES = 32 * 1024;
/** The owner sends window previews (JPEG data URLs). */
export const OWNER_MESSAGE_BYTES = 4 * 1024 * 1024;

/** Cursor colours, in join order. */
export const COLORS = ["#e5484d", "#0090ff", "#30a46c", "#f76b15", "#8e4ec6", "#d6409f", "#12a594", "#ffb224"];

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const randomToken = (n: number) => base64url(crypto.getRandomValues(new Uint8Array(n)));

export async function hashKey(key: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))));
}

/** The key a WebSocket request offers in its subprotocols. */
export function keyFromProtocols(header: string | null): string | undefined {
  for (const p of (header ?? "").split(",").map((s) => s.trim())) {
    if (p.startsWith(KEY_PROTOCOL)) return p.slice(KEY_PROTOCOL.length);
  }
  return undefined;
}

export interface Peer {
  id: string;
  name: string;
  color: string;
  role: "owner" | "guest";
  /** A simulated guest the owner's canvas runs (demo mode). */
  ghost?: boolean;
}

export type WindowKind = "app" | "browser" | "terminal" | "store";

/** A window in the frame: its app area (the title bar sits above it, 30 px). */
export interface SceneWindow {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  order: number;
  name: string;
  icon?: string;
  appKey: string;
  kind: WindowKind;
  focused: boolean;
}

export interface Scene {
  frame: { id: string; x: number; y: number; w: number; h: number };
  notes: Note[];
  windows: SceneWindow[];
  background: string;
}

/** A window's preview: a picture, or a terminal's visible text. */
export type Shot = { kind: "image"; src: string } | { kind: "text"; text: string; dark: boolean };

/** What a guest with write access may change on the owner's canvas. */
export type GuestOp =
  | { k: "note.add"; note: Note }
  | { k: "note.move"; id: string; dx: number; dy: number }
  | { k: "window.focus"; id: string }
  | { k: "window.move"; id: string; dx: number; dy: number };

/** Guest → room. A cursor with x null has left the frame. */
export type GuestMessage =
  | { t: "cursor"; x: number | null; y: number | null; click?: boolean }
  | { t: "name"; name: string }
  | { t: "op"; op: GuestOp };

/** Owner → room. */
export type OwnerMessage =
  | { t: "scene"; scene: Scene }
  | { t: "shot"; id: string; shot: Shot | null }
  /** An image note's picture (a downscaled data URL), by its blob id. */
  | { t: "image"; blob: string; src: string }
  | { t: "cursor"; x: number | null; y: number | null; click?: boolean; ghost?: { id: string; name: string; color: string } }
  | { t: "ghost-leave"; id: string }
  | { t: "name"; name: string }
  | { t: "access"; access: Access }
  | { t: "stop" };

/** Room → owner and guests. */
export type RoomMessage =
  | { t: "welcome"; you: Peer; access: Access; peers: Peer[] }
  | { t: "peers"; peers: Peer[] }
  | { t: "cursor"; from: string; name: string; color: string; x: number | null; y: number | null; click?: boolean }
  | { t: "scene"; scene: Scene }
  | { t: "shot"; id: string; shot: Shot | null }
  | { t: "image"; blob: string; src: string }
  | { t: "access"; access: Access }
  /** To the owner only: a guest with write access asked for this. */
  | { t: "op"; from: string; op: GuestOp }
  /** To the owner only: someone joined, so send them the scene. */
  | { t: "joined"; peer: Peer }
  | { t: "ended" }
  | { t: "error"; code: string; message: string };

// --- Validation (everything a peer sends is checked before it's relayed or applied)

const LIMIT = 1_000_000;
const num = (v: unknown, lo = -LIMIT, hi = LIMIT): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (v: unknown): v is string => typeof v === "string" && ID_RE.test(v);
const MAX_TEXT = 2000;
const MAX_POINTS = 2000;

/** A note from a peer, or undefined. Copies only known fields. */
export function parseNote(v: unknown): Note | undefined {
  if (!v || typeof v !== "object") return undefined;
  const n = v as Record<string, unknown>;
  if (!isId(n.id)) return undefined;
  const sw = n.sw === undefined ? undefined : num(n.sw, 0.5, 60) ? n.sw : null;
  if (sw === null) return undefined;
  const withSw = <T extends object>(o: T) => (sw === undefined ? o : { ...o, sw });
  switch (n.type) {
    case "text":
      if (!num(n.x) || !num(n.y) || !num(n.size, 8, 400) || typeof n.text !== "string") return undefined;
      if (!n.text.trim() || n.text.length > MAX_TEXT) return undefined;
      return { id: n.id, type: "text", x: n.x, y: n.y, text: n.text, size: n.size };
    case "rect":
      if (!num(n.x) || !num(n.y) || !num(n.w, 0) || !num(n.h, 0)) return undefined;
      return withSw({ id: n.id, type: "rect" as const, x: n.x, y: n.y, w: n.w, h: n.h });
    case "arrow":
      if (![n.x1, n.y1, n.x2, n.y2].every((c) => num(c))) return undefined;
      return withSw({ id: n.id, type: "arrow" as const, x1: n.x1 as number, y1: n.y1 as number, x2: n.x2 as number, y2: n.y2 as number });
    case "pen": {
      if (!Array.isArray(n.points) || n.points.length === 0 || n.points.length > MAX_POINTS) return undefined;
      const points: number[][] = [];
      for (const p of n.points) {
        if (!Array.isArray(p) || p.length < 2 || p.length > 3 || !num(p[0]) || !num(p[1])) return undefined;
        if (p.length === 3 && !num(p[2], 0, 1)) return undefined;
        points.push(p.slice() as number[]);
      }
      return withSw({ id: n.id, type: "pen" as const, points });
    }
  }
  return undefined;
}

export function parseGuestOp(v: unknown): GuestOp | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  switch (o.k) {
    case "note.add": {
      const note = parseNote(o.note);
      return note && { k: "note.add", note };
    }
    case "note.move":
    case "window.move":
      if (!isId(o.id) || !num(o.dx, -10_000, 10_000) || !num(o.dy, -10_000, 10_000)) return undefined;
      return { k: o.k, id: o.id, dx: o.dx, dy: o.dy };
    case "window.focus":
      return isId(o.id) ? { k: "window.focus", id: o.id } : undefined;
  }
  return undefined;
}

export const cleanName = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 40);
  return s || undefined;
};

/** A guest's message, checked; undefined if it is not one. */
export function parseGuestMessage(raw: string): GuestMessage | undefined {
  if (raw.length > GUEST_MESSAGE_BYTES) return undefined;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!m || typeof m !== "object") return undefined;
  switch (m.t) {
    case "cursor":
      if (m.x === null && m.y === null) return { t: "cursor", x: null, y: null };
      if (!num(m.x) || !num(m.y)) return undefined;
      return { t: "cursor", x: m.x, y: m.y, ...(m.click === true ? { click: true } : {}) };
    case "name": {
      const name = cleanName(m.name);
      return name ? { t: "name", name } : undefined;
    }
    case "op": {
      const op = parseGuestOp(m.op);
      return op && { t: "op", op };
    }
  }
  return undefined;
}

/**
 * What the room does with a guest's message: cursors and names go to
 * everyone; edits go to the owner only with write access, and are refused
 * otherwise.
 */
export function guestPolicy(access: Access, msg: GuestMessage): "broadcast" | "rename" | "to-owner" | "refuse" {
  if (msg.t === "cursor") return "broadcast";
  if (msg.t === "name") return "rename";
  return access === "write" ? "to-owner" : "refuse";
}

/** The owner's message, checked loosely (the owner is trusted, but bounded). */
export function parseOwnerMessage(raw: string): OwnerMessage | undefined {
  if (raw.length > OWNER_MESSAGE_BYTES) return undefined;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!m || typeof m !== "object") return undefined;
  switch (m.t) {
    case "scene":
      return m.scene && typeof m.scene === "object" ? { t: "scene", scene: m.scene as Scene } : undefined;
    case "shot":
      return isId(m.id) ? { t: "shot", id: m.id, shot: (m.shot ?? null) as Shot | null } : undefined;
    case "cursor": {
      const g = m.ghost as Record<string, unknown> | undefined;
      const ghost =
        g && isId(g.id) && cleanName(g.name) && typeof g.color === "string" && /^#[0-9a-f]{6}$/i.test(g.color)
          ? { id: g.id, name: cleanName(g.name)!, color: g.color }
          : undefined;
      if (m.x === null && m.y === null) return { t: "cursor", x: null, y: null, ...(ghost ? { ghost } : {}) };
      if (!num(m.x) || !num(m.y)) return undefined;
      return { t: "cursor", x: m.x, y: m.y, ...(m.click === true ? { click: true } : {}), ...(ghost ? { ghost } : {}) };
    }
    case "image":
      return isId(m.blob) && typeof m.src === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(m.src)
        ? { t: "image", blob: m.blob, src: m.src }
        : undefined;
    case "ghost-leave":
      return isId(m.id) ? { t: "ghost-leave", id: m.id } : undefined;
    case "name": {
      const name = cleanName(m.name);
      return name ? { t: "name", name } : undefined;
    }
    case "access":
      return isAccess(m.access) ? { t: "access", access: m.access } : undefined;
    case "stop":
      return { t: "stop" };
  }
  return undefined;
}
