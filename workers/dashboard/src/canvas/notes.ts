import { useSyncExternalStore } from "react";
import type { Rect } from "./geometry";
import { pruneImages } from "./images";

// Notes on the canvas: text, pen strokes, rectangles and arrows, in world
// coordinates under the windows, like a whiteboard. Plus the canvas
// background. Kept in localStorage like the canvas layout (store.ts); writes
// are debounced and flushed on page hide.

export type Note =
  | { id: string; type: "text"; x: number; y: number; text: string; size: number }
  /** Points are [x, y] or, from a pen with pressure, [x, y, pressure]. */
  | { id: string; type: "pen"; points: number[][]; sw?: number }
  | { id: string; type: "rect"; x: number; y: number; w: number; h: number; sw?: number }
  | { id: string; type: "arrow"; x1: number; y1: number; x2: number; y2: number; sw?: number }
  /** A picture; `blob` keys its bytes in IndexedDB (images.ts). */
  | { id: string; type: "image"; x: number; y: number; w: number; h: number; blob: string }
  /** A Post-it: `h` is its least height; it grows with its text. `size` is the font size. */
  | { id: string; type: "sticky"; x: number; y: number; w: number; h: number; text: string; size: number; color: StickyColor };
// sw: stroke width in world px, set for the zoom it was drawn at (older
// notes have none and use the default).

export type StickyColor = "yellow" | "pink" | "blue" | "green";
export const STICKY_COLORS: StickyColor[] = ["yellow", "pink", "blue", "green"];

export type Tool = "select" | "text" | "sticky" | "pen" | "rect" | "arrow" | "eraser";
type Background = "plain" | "whiteboard" | "paper" | "desk";
export const BACKGROUNDS: { id: Background; label: string }[] = [
  { id: "plain", label: "Soft" },
  { id: "whiteboard", label: "Whiteboard" },
  { id: "paper", label: "Paper" },
  { id: "desk", label: "Desk" },
];

interface NotesState {
  notes: Note[];
  background: Background;
  tool: Tool;
  selected?: string;
  /** The text note being edited. */
  editing?: string;
}

const KEY = "appos:canvas-notes";
const isBackground = (b: unknown): b is Background => BACKGROUNDS.some((o) => o.id === b);

function load(): Pick<NotesState, "notes" | "background"> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<NotesState> | null;
    if (raw && Array.isArray(raw.notes)) {
      return { notes: raw.notes, background: isBackground(raw.background) ? raw.background : "plain" };
    }
  } catch {
    // Garbage or blocked storage: start empty.
  }
  return { notes: [], background: "plain" };
}

let state: NotesState = { ...(typeof localStorage === "undefined" ? { notes: [], background: "plain" } : load()), tool: "select" };
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function write() {
  timer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify({ notes: state.notes, background: state.background }));
  } catch {
    // Not persisted.
  }
}

function set(patch: Partial<NotesState>, persist = false) {
  state = { ...state, ...patch };
  if (persist) {
    clearTimeout(timer);
    timer = setTimeout(write, 150);
  }
  for (const l of listeners) l();
}

export const getNotes = () => state;

export function useNotes(): NotesState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
    () => state,
  );
}

// Undo: snapshots of the notes before each change (a drag is one change).
const past: Note[][] = [];
const future: Note[][] = [];

/** Records the notes as they are now, before a change. */
export function checkpoint() {
  past.push(state.notes);
  if (past.length > 100) past.shift();
  future.length = 0;
}

export function undo() {
  const prev = past.pop();
  if (!prev) return;
  future.push(state.notes);
  set({ notes: prev, selected: undefined, editing: undefined }, true);
}

export function redo() {
  const next = future.pop();
  if (!next) return;
  past.push(state.notes);
  set({ notes: next, selected: undefined, editing: undefined }, true);
}

export const newId = () => Math.random().toString(36).slice(2, 10);

/** Adds a note (one undo step). */
export function addNote(note: Note) {
  checkpoint();
  set({ notes: [...state.notes, note] }, true);
}

/** Adds several notes as one undo step. */
export function addNotes(notes: Note[]) {
  if (!notes.length) return;
  checkpoint();
  set({ notes: [...state.notes, ...notes] }, true);
}

/** Changes notes in place; call checkpoint() once before a run of these. */
export function updateNotes(changes: Record<string, Note>) {
  set({ notes: state.notes.map((n) => changes[n.id] ?? n) }, true);
}

export function deleteNotes(ids: string[]) {
  if (!ids.length) return;
  const gone = new Set(ids);
  set(
    {
      notes: state.notes.filter((n) => !gone.has(n.id)),
      selected: state.selected && gone.has(state.selected) ? undefined : state.selected,
      editing: state.editing && gone.has(state.editing) ? undefined : state.editing,
    },
    true,
  );
}

export const setTool = (tool: Tool) => set({ tool, selected: tool === "select" ? state.selected : undefined });
export const select = (selected?: string) => set({ selected });
export const setEditing = (editing?: string) => set({ editing, selected: editing ?? state.selected });
export const setBackground = (background: Background) => set({ background }, true);

/** Flushes the debounced write now (tests, page hide). */
function flushNotes() {
  if (timer === undefined) return;
  clearTimeout(timer);
  write();
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flushNotes);

// Image blobs no note uses any more go a while after load (undo history
// doesn't survive a reload, so nothing can bring them back).
if (typeof indexedDB !== "undefined") {
  setTimeout(() => {
    const used = new Set(load().notes.flatMap((n) => (n.type === "image" ? [n.blob] : [])));
    for (const n of state.notes) if (n.type === "image") used.add(n.blob);
    void pruneImages(used);
  }, 10_000);
}

// Geometry.

/** A text note's box, estimated from its text (the DOM measures it exactly). */
function textBox(n: Extract<Note, { type: "text" }>): Rect {
  const lines = n.text.split("\n");
  const longest = Math.max(1, ...lines.map((l) => l.length));
  return { x: n.x, y: n.y, w: longest * n.size * 0.56, h: lines.length * n.size * 1.3 };
}

export function noteBounds(n: Note, measured?: Rect): Rect {
  switch (n.type) {
    case "text":
      return measured ?? textBox(n);
    case "rect":
    case "image":
      return { x: n.x, y: n.y, w: n.w, h: n.h };
    case "sticky":
      return measured ?? { x: n.x, y: n.y, w: n.w, h: n.h };
    case "arrow":
      return {
        x: Math.min(n.x1, n.x2),
        y: Math.min(n.y1, n.y2),
        w: Math.abs(n.x2 - n.x1),
        h: Math.abs(n.y2 - n.y1),
      };
    case "pen": {
      const xs = n.points.map((p) => p[0]);
      const ys = n.points.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
  }
}

export const contains = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** The note moved by (dx, dy). */
export function moveNote(n: Note, dx: number, dy: number): Note {
  switch (n.type) {
    case "text":
    case "rect":
    case "image":
    case "sticky":
      return { ...n, x: n.x + dx, y: n.y + dy };
    case "arrow":
      return { ...n, x1: n.x1 + dx, y1: n.y1 + dy, x2: n.x2 + dx, y2: n.y2 + dy };
    case "pen":
      return { ...n, points: n.points.map(([x, y, ...p]) => [x + dx, y + dy, ...p]) };
  }
}

/** The note mapped from box `from` onto box `to` (resizing). */
export function fitNote(n: Note, from: Rect, to: Rect): Note {
  const sx = from.w ? to.w / from.w : 1;
  const sy = from.h ? to.h / from.h : 1;
  const mx = (x: number) => to.x + (x - from.x) * sx;
  const my = (y: number) => to.y + (y - from.y) * sy;
  switch (n.type) {
    case "text":
      return { ...n, x: to.x, y: to.y, size: Math.max(8, Math.min(400, n.size * Math.abs(sy))) };
    case "rect":
    case "image":
      return { ...n, x: Math.min(to.x, to.x + to.w), y: Math.min(to.y, to.y + to.h), w: Math.abs(to.w), h: Math.abs(to.h) };
    case "sticky": {
      // The text scales with the note's width; its height is the least height.
      const w = Math.max(40, Math.abs(to.w));
      const size = Math.max(6, Math.min(200, n.size * (w / (n.w || w))));
      return { ...n, x: Math.min(to.x, to.x + to.w), y: Math.min(to.y, to.y + to.h), w, h: Math.max(40, Math.abs(to.h)), size };
    }
    case "arrow":
      return { ...n, x1: mx(n.x1), y1: my(n.y1), x2: mx(n.x2), y2: my(n.y2) };
    case "pen":
      return { ...n, points: n.points.map(([x, y, ...p]) => [mx(x), my(y), ...p]) };
  }
}
