// What the board's backend and its UI share.
import { thoseSeen } from "alto-ui/as-seen";

/** One stroke. Points are flat [x0, y0, x1, y1, …], scaled by the board's width (0..1). */
export interface Stroke {
  id: string;
  color: string;
  /** Line width, as a fraction of the board's width. */
  size: number;
  points: number[];
  /** The Alto user who drew it (set by the backend). */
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
  /** The caller's own id, as in a stroke's `by`. */
  me(): string;
  /** A stroke in progress (sent while drawing; replaces the last one with this id). */
  draw(stroke: Stroke): void;
  /** A finished stroke. */
  commit(stroke: Stroke): void;
  /**
   * Removes the caller's last stroke; answers its id, or null when they had none. `seen`: the strokes on the page when it
   * was pressed, by id, and only one of those goes: a command can arrive long after, when more was drawn.
   */
  undo(seen?: string[]): { removed: string | null };
  /** The owner's only: strokes of the board kept for this file before it moved to a host. */
  takeIn(strokes: Stroke[]): void;
  /** Removes every stroke, or those in `seen` (undo). */
  clear(seen?: string[]): void;
};

/** The pen's colors and their names. The first is the page's ink: dark on light paper, light on dark. */
export const PEN_COLORS = [
  ["#111111", "Ink"],
  ["#e5484d", "Red"],
  ["#f76b15", "Orange"],
  ["#ffc53d", "Yellow"],
  ["#30a46c", "Green"],
  ["#0090ff", "Blue"],
  ["#8e4ec6", "Purple"],
] as const;
export const COLORS: readonly string[] = PEN_COLORS.map(([hex]) => hex);
/** The pen's sizes and their names. */
export const PEN_SIZES = [
  [0.004, "Thin"],
  [0.009, "Medium"],
  [0.018, "Thick"],
] as const;
export const SIZES: readonly number[] = PEN_SIZES.map(([n]) => n);
export const MAX_POINTS = 4000;
const MAX_STROKES = 5000;
/** The most points (as MAX_POINTS counts them) a board's strokes hold in all: its LiveWorker parses them all at start. */
const MAX_BOARD_POINTS = 1_000_000;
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
function validStroke(s: unknown): s is Stroke {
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

// What the commands do to a board. The page does the same before the board answers (`optimistic`), so what it shows
// and what the board does with the next press can't differ.

/** A finished stroke goes on the board, and is no longer in progress. "full": there is no room for it; "had": it is there. */
export function commit(board: BoardState, stroke: Stroke): "done" | "had" | "full" {
  // Only the one it finishes: an agent's stroke, drawn as the person, leaves the one they're drawing.
  for (const [who, live] of Object.entries(board.live)) if (live.id === stroke.id) delete board.live[who];
  if (board.strokes.some((s) => s.id === stroke.id)) return "had";
  if (board.strokes.length >= MAX_STROKES || board.strokes.reduce((n, s) => n + s.points.length, stroke.points.length) > MAX_BOARD_POINTS) return "full";
  board.strokes.push(stroke);
  return "done";
}

/** Takes the newest stroke of somebody's (`mine`) off the board, of those they saw. Answers its id. */
export function undo(board: BoardState, seen: unknown, mine: (stroke: Stroke) => boolean): string | undefined {
  const id = thoseSeen(board.strokes, seen).filter(mine).at(-1)?.id;
  if (id) board.strokes = board.strokes.filter((s) => s.id !== id);
  return id;
}

/** Takes the strokes somebody saw off the board, or, not told which, all of them with those in progress. Answers their ids. */
export function clear(board: BoardState, seen: unknown): string[] {
  const gone = new Set(thoseSeen(board.strokes, seen).map((s) => s.id));
  board.strokes = board.strokes.filter((s) => !gone.has(s.id));
  if (!Array.isArray(seen)) board.live = {};
  return [...gone];
}
