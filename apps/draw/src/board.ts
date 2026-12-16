// What the board's backend and its UI share.

/** One stroke. Points are flat [x0, y0, x1, y1, …], scaled by the board's width (0..1). */
export interface Stroke {
  id: string;
  color: string;
  /** Line width, as a fraction of the board's width. */
  size: number;
  points: number[];
  /** The appOS user who drew it (set by the backend). */
  by?: string;
  /** When the backend last heard of it, for a stroke in progress (set by the backend). */
  at?: number;
}

export interface BoardState {
  strokes: Stroke[];
  /** Strokes being drawn right now: at most one per person, by user id. */
  live: Record<string, Stroke>;
}

export type BoardCommands = {
  /** A stroke in progress (sent while drawing; replaces the last one with this id). */
  draw(stroke: Stroke): void;
  /** A finished stroke. */
  commit(stroke: Stroke): void;
  /** Removes the caller's last stroke; answers its id, or null when they had none. */
  undo(): { removed: string | null };
  /** The owner's only: strokes of the board kept for this file before it moved to a host (move.ts). */
  takeIn(strokes: Stroke[]): void;
  clear(): void;
};

export const COLORS = ["#111111", "#e5484d", "#f76b15", "#ffc53d", "#30a46c", "#0090ff", "#8e4ec6"];
/** COLORS' names, in order. The first is the page's ink: dark on light paper, light on dark. */
export const COLOR_NAMES = ["Ink", "Red", "Orange", "Yellow", "Green", "Blue", "Purple"];
export const SIZES = [0.004, 0.009, 0.018];
/** SIZES' names, in order. */
export const SIZE_NAMES = ["Thin", "Medium", "Thick"];
export const MAX_POINTS = 4000;
export const MAX_STROKES = 5000;
/** The most points (as MAX_POINTS counts them) a board's strokes hold in all: its LiveWorker parses them all at start. */
export const MAX_BOARD_POINTS = 1_000_000;
/** How far a point may be from the board's top left, in board widths, either way (validStroke). */
export const EDGE = { min: -0.5, max: 10 };

/**
 * The stroke the backend keeps of what it was sent: only its own fields, each checked (validStroke), so nothing else
 * the sender put in it (a 900 KB extra field) is stored or sent on. Undefined for what isn't a stroke.
 */
export function strokeOf(s: unknown): Stroke | undefined {
  if (!validStroke(s)) return undefined;
  return { id: s.id, color: s.color, size: s.size, points: [...s.points] };
}

/** True for a stroke the backend accepts. */
export function validStroke(s: unknown): s is Stroke {
  const v = s as Stroke | null;
  return (
    !!v &&
    typeof v.id === "string" &&
    /^[A-Za-z0-9_-]{1,40}$/.test(v.id) &&
    typeof v.color === "string" &&
    COLORS.includes(v.color) &&
    typeof v.size === "number" &&
    v.size > 0 &&
    v.size <= 0.05 &&
    Array.isArray(v.points) &&
    v.points.length >= 2 &&
    v.points.length <= MAX_POINTS &&
    v.points.length % 2 === 0 &&
    v.points.every((n) => typeof n === "number" && Number.isFinite(n) && n >= EDGE.min && n <= EDGE.max)
  );
}
