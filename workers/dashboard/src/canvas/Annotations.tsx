import { memo, useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { getStroke } from "perfect-freehand";
import { bounds, type Camera, type Rect } from "./geometry";
import { importImage, isImageFile, putImage, useImageUrl } from "./images";
import {
  BACKGROUNDS,
  STICKY_COLORS,
  addNote,
  addNotes,
  checkpoint,
  contains,
  deleteNotes,
  fitNote,
  getNotes,
  moveNote,
  newId,
  noteBounds,
  redo,
  select,
  setBackground,
  setEditing,
  setTool,
  undo,
  updateNotes,
  useNotes,
  type Note,
  type StickyColor,
  type Tool,
} from "./notes";

// The whiteboard under the windows: text, pen strokes, rectangles and
// arrows in world coordinates (notes.ts keeps them). The canvas routes
// pointer input here first (useNoteInput); what this doesn't take pans.

/**
 * New notes are sized for the zoom they're made at (this many screen px),
 * in world units, so they read well on screen and scale with the windows.
 */
const TEXT_SCREEN = 30;
const STROKE_SCREEN = 4;
const PEN_SCREEN = 6;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const textSize = (z: number) => Math.round(clamp(TEXT_SCREEN / z, 14, 240));
const strokeFor = (base: number, z: number) => Math.round(clamp(base / z, 1.5, 40) * 10) / 10;
const DEFAULT_SW = 4;
/** A new Post-it's side, and its text, in screen px. */
const STICKY_SCREEN = 200;
const STICKY_TEXT_SCREEN = 22;
/** Notes drawn in the svg; the rest (text, Post-its, images) are HTML. */
type ShapeNote = Extract<Note, { type: "pen" | "rect" | "arrow" }>;
const isShape = (n: Note): n is ShapeNote => n.type === "pen" || n.type === "rect" || n.type === "arrow";
/** The colour new Post-its get: the last one picked. */
let stickyColor: StickyColor = "yellow";
/** The notes' svg spans ±this many world px around the origin. */
const SVG_HALF = 100_000;

// --- Drawing

/** A small seeded random, so a shape's wobble is the same every render. */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** A line with a slight hand-drawn bow (a quadratic through a nudged midpoint). */
function roughLine(x1: number, y1: number, x2: number, y2: number, r: () => number): string {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const bow = Math.min(2.5, len * 0.01) * (r() * 2 - 1);
  const j = Math.min(1, len * 0.004);
  const nx = -(y2 - y1) / len;
  const ny = (x2 - x1) / len;
  const mx = (x1 + x2) / 2 + nx * bow;
  const my = (y1 + y2) / 2 + ny * bow;
  const f = (v: number) => v.toFixed(1);
  return `M${f(x1 + (r() - 0.5) * j)} ${f(y1 + (r() - 0.5) * j)}Q${f(mx)} ${f(my)} ${f(x2 + (r() - 0.5) * j)} ${f(y2 + (r() - 0.5) * j)}`;
}

/** A rounded rectangle drawn in one go, each side with a slight bow. */
function rectPath(n: Extract<Note, { type: "rect" }>): string {
  const r = rng(n.id);
  const { x, y, w, h } = n;
  const sw = n.sw ?? DEFAULT_SW;
  // Clearly rounded: about 16–24 px on screen when drawn, scaled with the stroke.
  const rad = Math.min(Math.min(w, h) * 0.2, Math.max(16, sw * 5.5));
  const f = (v: number) => v.toFixed(1);
  const j = () => (r() - 0.5) * Math.min(1.5, sw * 0.4);
  // A side from a to b, bowed off the straight line by a little.
  const side = (ax: number, ay: number, bx: number, by: number) => {
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const bow = Math.min(3, len * 0.008) * (r() * 2 - 1);
    const mx = (ax + bx) / 2 - ((by - ay) / len) * bow;
    const my = (ay + by) / 2 + ((bx - ax) / len) * bow;
    return `Q${f(mx)} ${f(my)} ${f(bx + j())} ${f(by + j())}`;
  };
  const corner = (cx: number, cy: number, ex: number, ey: number) => `Q${f(cx + j())} ${f(cy + j())} ${f(ex)} ${f(ey)}`;
  return [
    `M${f(x + rad)} ${f(y)}`,
    side(x + rad, y, x + w - rad, y),
    corner(x + w, y, x + w, y + rad),
    side(x + w, y + rad, x + w, y + h - rad),
    corner(x + w, y + h, x + w - rad, y + h),
    side(x + w - rad, y + h, x + rad, y + h),
    corner(x, y + h, x, y + h - rad),
    side(x, y + h - rad, x, y + rad),
    corner(x, y, x + rad + j(), y + j()),
  ].join("");
}

function arrowPath(n: Extract<Note, { type: "arrow" }>): string {
  const r = rng(n.id);
  const { x1, y1, x2, y2 } = n;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const sw = n.sw ?? DEFAULT_SW;
  // Excalidraw-like: open, about 25° each side, sized to the stroke.
  const head = clamp(len * 0.3, sw * 3, sw * 7);
  const a = Math.atan2(y2 - y1, x2 - x1);
  const side = (s: number) => {
    const t = a + Math.PI + s * 0.44;
    return roughLine(x2, y2, x2 + Math.cos(t) * head, y2 + Math.sin(t) * head, r);
  };
  return roughLine(x1, y1, x2, y2, r) + side(1) + side(-1);
}

/** The filled outline of a pen stroke (perfect-freehand), as an SVG path. */
function penPath(n: Extract<Note, { type: "pen" }>, done = true): string {
  const pts = n.points;
  const outline = getStroke(pts, {
    size: n.sw ?? 5,
    thinning: 0.55,
    smoothing: 0.5,
    streamline: 0.4,
    simulatePressure: pts[0]?.[2] === undefined,
    last: done,
  });
  if (!outline.length) return "";
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(outline[0][0])} ${f(outline[0][1])}Q`;
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    d += `${f(x0)} ${f(y0)} ${f((x0 + x1) / 2)} ${f((y0 + y1) / 2)} `;
  }
  return `${d}Z`;
}

/** Paths are cached per note object (notes are immutable). */
const paths = new WeakMap<Note, string>();
function pathOf(n: ShapeNote, done = true): string {
  const cached = paths.get(n);
  if (cached !== undefined) return cached;
  const d = n.type === "rect" ? rectPath(n) : n.type === "arrow" ? arrowPath(n) : penPath(n, done);
  if (done) paths.set(n, d);
  return d;
}

const Shape = memo(function Shape({ note, draft }: { note: Note; draft?: boolean }) {
  if (!isShape(note)) return null;
  const d = pathOf(note, !draft);
  return (
    <g data-note-id={draft ? undefined : note.id} className={`canvas-note note-${note.type}`}>
      <path className="note-hit" d={d} />
      <path className="note-ink" d={d} style={note.type === "pen" ? undefined : { strokeWidth: note.sw ?? DEFAULT_SW }} />
    </g>
  );
});

// --- The layer

/**
 * Notes in world coordinates, first in the canvas world so every window
 * sits above them.
 */
export function NotesLayer({ zoom, draft, notes: shown }: { zoom: number; draft?: Note; notes?: Note[] }) {
  const own = useNotes();
  // `notes`: someone else's notes, read-only (a shared frame's viewer).
  const { notes, selected, editing } = shown ? { notes: shown, selected: undefined, editing: undefined } : own;
  const sel = notes.find((n) => n.id === selected);
  return (
    <div className="canvas-notes" data-testid="canvas-notes" style={{ "--z": zoom } as React.CSSProperties}>
      {/* Big enough to hit-test anywhere (a 1px svg with overflow only
          paints outside its box); only the shapes take pointers. */}
      <svg className="canvas-notes-svg" width={2 * SVG_HALF} height={2 * SVG_HALF} aria-hidden>
        <g transform={`translate(${SVG_HALF} ${SVG_HALF})`}>
          {notes.map((n) => (
            <Shape key={n.id} note={n} />
          ))}
          {draft && isShape(draft) && <Shape key="draft" note={draft} draft />}
          {sel && isShape(sel) && <Selection note={sel} zoom={zoom} />}
        </g>
      </svg>
      {notes.map((n) =>
        n.type === "image" ? (
          <ImageNote key={n.id} note={n} selected={n.id === selected} zoom={zoom} />
        ) : n.type === "sticky" ? (
          <StickyNote key={n.id} note={n} selected={n.id === selected} editing={n.id === editing} zoom={zoom} />
        ) : n.type === "text" ? (
          n.id === editing ? (
            <TextEditor key={`${n.id}-edit`} note={n} />
          ) : (
            <div
              key={n.id}
              className={`canvas-note note-text${n.id === selected ? " selected" : ""}`}
              data-note-id={n.id}
              style={{ transform: `translate(${n.x}px, ${n.y}px)`, fontSize: n.size }}
            >
              {n.text}
              {n.id === selected && <Handles zoom={zoom} />}
            </div>
          )
        ) : null,
      )}
    </div>
  );
}

/** The selection outline and its resize handles (arrows: their two ends). */
function Selection({ note, zoom }: { note: Note; zoom: number }) {
  const pad = 6 / zoom;
  if (note.type === "arrow") {
    return (
      <g className="note-selection">
        <line x1={note.x1} y1={note.y1} x2={note.x2} y2={note.y2} strokeWidth={1 / zoom} />
        {(["start", "end"] as const).map((end) => {
          const [x, y] = end === "start" ? [note.x1, note.y1] : [note.x2, note.y2];
          const s = 9 / zoom;
          return <circle key={end} data-note-handle={end} cx={x} cy={y} r={s / 2} strokeWidth={1.25 / zoom} />;
        })}
      </g>
    );
  }
  const b = noteBounds(note);
  const box = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
  const s = 8 / zoom;
  return (
    <g className="note-selection">
      <rect x={box.x} y={box.y} width={box.w} height={box.h} strokeWidth={1 / zoom} />
      {corners(box).map(([c, x, y]) => (
        <rect key={c} data-note-handle={c} x={x - s / 2} y={y - s / 2} width={s} height={s} rx={2 / zoom} strokeWidth={1.25 / zoom} />
      ))}
    </g>
  );
}

const corners = (b: Rect): [string, number, number][] => [
  ["nw", b.x, b.y],
  ["ne", b.x + b.w, b.y],
  ["sw", b.x, b.y + b.h],
  ["se", b.x + b.w, b.y + b.h],
];

/** Corner handles on a text note (HTML, inside it). */
function Handles({ zoom }: { zoom: number }) {
  const s = 8 / zoom;
  return (
    <>
      {["nw", "ne", "sw", "se"].map((c) => (
        <span
          key={c}
          className={`note-handle ${c}`}
          data-note-handle={c}
          style={{ width: s, height: s, borderWidth: 1.25 / zoom, borderRadius: 2 / zoom, margin: -s / 2 }}
        />
      ))}
    </>
  );
}

/** A picture; its bytes come from IndexedDB. Only ever an <img> (SVG too). */
function ImageNote({ note, selected, zoom }: { note: Extract<Note, { type: "image" }>; selected: boolean; zoom: number }) {
  const url = useImageUrl(note.blob);
  return (
    <div
      className={`canvas-note note-image${selected ? " selected" : ""}${url ? "" : " loading"}`}
      data-note-id={note.id}
      style={{ transform: `translate(${note.x}px, ${note.y}px)`, width: note.w, height: note.h }}
    >
      {url && <img src={url} alt="" draggable={false} decoding="async" />}
      {selected && <Handles zoom={zoom} />}
    </div>
  );
}

/** A Post-it: wraps its text and grows with it. */
function StickyNote({
  note,
  selected,
  editing,
  zoom,
}: {
  note: Extract<Note, { type: "sticky" }>;
  selected: boolean;
  editing: boolean;
  zoom: number;
}) {
  return (
    <div
      className={`canvas-note note-sticky sticky-${note.color}${selected ? " selected" : ""}`}
      data-note-id={note.id}
      style={{ transform: `translate(${note.x}px, ${note.y}px)`, width: note.w, minHeight: note.h, fontSize: note.size }}
    >
      {editing ? <TextEditor note={note} /> : <div className="sticky-text">{note.text}</div>}
      {selected && !editing && <Handles zoom={zoom} />}
      {selected && <StickyColors note={note} zoom={zoom} />}
    </div>
  );
}

/** The colour dots above a selected Post-it; the pick is also the next one's colour. */
function StickyColors({ note, zoom }: { note: Extract<Note, { type: "sticky" }>; zoom: number }) {
  return (
    <div
      className="sticky-colors"
      role="radiogroup"
      aria-label="Colour"
      style={{ transform: `translateY(-100%) translateY(${-8 / zoom}px) scale(${1 / zoom})` }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      {STICKY_COLORS.map((c) => (
        <button
          key={c}
          role="radio"
          aria-checked={note.color === c}
          aria-label={c[0].toUpperCase() + c.slice(1)}
          className={`sticky-swatch sticky-${c}`}
          onClick={() => {
            stickyColor = c;
            const current = getNotes().notes.find((n) => n.id === note.id);
            if (current?.type !== "sticky" || current.color === c) return;
            checkpoint();
            updateNotes({ [note.id]: { ...current, color: c } });
          }}
        />
      ))}
    </div>
  );
}

/**
 * Editing a text note or a Post-it's text in place. An empty text note is
 * deleted on blur; an empty Post-it stays.
 */
function TextEditor({ note }: { note: Extract<Note, { type: "text" | "sticky" }> }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.textContent = note.text;
    // After the press that started the edit has moved focus.
    const t = setTimeout(() => {
      el.focus({ preventScroll: true });
      const range = document.createRange();
      range.selectNodeContents(el);
      const s = getSelection();
      s?.removeAllRanges();
      s?.addRange(range);
    }, 0);
    return () => clearTimeout(t);
    // Only when the edit starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const commit = () => {
    const text = (ref.current?.innerText ?? "").replace(/\n+$/, "");
    const current = getNotes().notes.find((n) => n.id === note.id);
    if (getNotes().editing === note.id) setEditing(undefined);
    if (!current) return;
    if (!text.trim() && current.type === "text") deleteNotes([note.id]);
    else if ((current.type === "text" || current.type === "sticky") && current.text !== text) {
      checkpoint();
      updateNotes({ [note.id]: { ...current, text } });
    }
  };
  return (
    <div
      ref={ref}
      className={note.type === "text" ? "canvas-note note-text canvas-note-editing" : "sticky-text canvas-note-editing"}
      data-testid="note-editor"
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      role="textbox"
      aria-label={note.type === "text" ? "Text" : "Sticky note"}
      aria-multiline
      spellCheck={false}
      style={note.type === "text" ? { transform: `translate(${note.x}px, ${note.y}px)`, fontSize: note.size } : undefined}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
    />
  );
}

// --- Input

/** A new text note at world point `p` (its first line centred on it), open for typing. */
export function startText(p: { x: number; y: number }, zoom: number) {
  const size = textSize(zoom);
  const note: Note = { id: newId(), type: "text", x: p.x, y: p.y - size * 0.65, text: "", size };
  addNote(note);
  setEditing(note.id);
}

/** A new Post-it centred on world point `p`, open for typing. */
function startSticky(p: { x: number; y: number }, zoom: number) {
  const side = Math.round(clamp(STICKY_SCREEN / zoom, 60, 2000));
  const size = Math.round(clamp(STICKY_TEXT_SCREEN / zoom, 6, 220) * 10) / 10;
  const note: Note = {
    id: newId(),
    type: "sticky",
    x: Math.round(p.x - side / 2),
    y: Math.round(p.y - side / 2),
    w: side,
    h: side,
    text: "",
    size,
    color: stickyColor,
  };
  addNote(note);
  setEditing(note.id);
}

type Drag =
  | { kind: "draw"; note: Note; start: { x: number; y: number } }
  | {
      kind: "move";
      id: string;
      from: { x: number; y: number };
      notes: Record<string, Note>;
      windows: Record<string, Rect>;
      moved: boolean;
    }
  | { kind: "resize"; id: string; handle: string; note: Note; box: Rect; moved: boolean }
  | { kind: "erase"; last: { x: number; y: number }; erased: boolean };

interface NoteInputDeps {
  viewport: () => HTMLElement | null;
  camera: () => Camera;
  /** The windows' rects (title bar included), for frames. */
  windows: () => Record<string, Rect>;
  moveWindow: (id: string, rect: Rect) => void;
  /** The world's draft shape changed (drawing). */
  onDraft: (note?: Note) => void;
}

/** A text note's or Post-it's box from the DOM (it fits its text exactly). */
function measured(n: Note): Rect {
  if (n.type !== "text" && n.type !== "sticky") return noteBounds(n);
  const el = document.querySelector<HTMLElement>(`.canvas-notes [data-note-id="${n.id}"]`);
  return el ? { x: n.x, y: n.y, w: el.offsetWidth, h: el.offsetHeight } : noteBounds(n);
}

/**
 * Pointer input for notes. `down` returns true when it takes the gesture
 * (the canvas then routes move/up here); false lets the canvas pan.
 */
export function useNoteInput(deps: NoteInputDeps) {
  const drag = useRef<Drag | null>(null);
  const d = useRef(deps);
  d.current = deps;

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const box = d.current.viewport()!.getBoundingClientRect();
    const cam = d.current.camera();
    return { x: (e.clientX - box.left - cam.x) / cam.z, y: (e.clientY - box.top - cam.y) / cam.z };
  };

  /** Erases the note at screen (x, y); the first erase of a swipe is the undo step. */
  const eraseAt = (x: number, y: number, first: boolean) => {
    const el = document.elementFromPoint(x, y)?.closest("[data-note-id]");
    const id = el?.getAttribute("data-note-id");
    if (!id) return false;
    if (first) checkpoint();
    deleteNotes([id]);
    return true;
  };

  const down = (e: ReactPointerEvent): boolean => {
    const t = e.target as Element;
    const { tool, notes, selected } = getNotes();
    const p = toWorld(e);
    const handle = t.closest("[data-note-handle]")?.getAttribute("data-note-handle");
    const hitId = t.closest("[data-note-id]")?.getAttribute("data-note-id") ?? undefined;
    const hit = notes.find((n) => n.id === hitId);

    if (tool === "eraser") {
      const erased = eraseAt(e.clientX, e.clientY, true);
      drag.current = { kind: "erase", last: { x: e.clientX, y: e.clientY }, erased };
      return true;
    }
    const typed = hit?.type === "text" || hit?.type === "sticky";
    if (tool === "select" || ((tool === "text" || tool === "sticky") && typed)) {
      const sel = notes.find((n) => n.id === selected);
      if (handle && sel) {
        drag.current = { kind: "resize", id: sel.id, handle, note: sel, box: measured(sel), moved: false };
        return true;
      }
      if (!hit) {
        select(undefined);
        return false;
      }
      select(hit.id);
      // A frame carries the windows and notes wholly inside it.
      const inside: Record<string, Note> = { [hit.id]: hit };
      const windows: Record<string, Rect> = {};
      if (hit.type === "rect") {
        for (const n of notes) if (n.id !== hit.id && contains(hit, measured(n))) inside[n.id] = n;
        for (const [id, r] of Object.entries(d.current.windows())) if (contains(hit, r)) windows[id] = r;
      }
      drag.current = { kind: "move", id: hit.id, from: p, notes: inside, windows, moved: false };
      return true;
    }
    select(undefined);
    if (tool === "text" || tool === "sticky") {
      (tool === "text" ? startText : startSticky)(p, d.current.camera().z);
      setTool("select");
      return true;
    }
    const id = newId();
    const z = d.current.camera().z;
    const note: Note =
      tool === "pen"
        ? { id, type: "pen", points: [point(p, e)], sw: strokeFor(PEN_SCREEN, z) }
        : tool === "rect"
          ? { id, type: "rect", x: p.x, y: p.y, w: 0, h: 0, sw: strokeFor(STROKE_SCREEN, z) }
          : { id, type: "arrow", x1: p.x, y1: p.y, x2: p.x, y2: p.y, sw: strokeFor(STROKE_SCREEN, z) };
    drag.current = { kind: "draw", note, start: p };
    d.current.onDraft(note);
    return true;
  };

  const move = (e: ReactPointerEvent) => {
    const g = drag.current;
    if (!g) return;
    const p = toWorld(e);
    if (g.kind === "erase") {
      // Sample along the way, so a quick swipe still catches thin strokes.
      const steps = Math.ceil(Math.hypot(e.clientX - g.last.x, e.clientY - g.last.y) / 4);
      for (let i = 1; i <= steps; i++) {
        const x = g.last.x + ((e.clientX - g.last.x) * i) / steps;
        const y = g.last.y + ((e.clientY - g.last.y) * i) / steps;
        if (eraseAt(x, y, !g.erased)) g.erased = true;
      }
      g.last = { x: e.clientX, y: e.clientY };
      return;
    }
    if (g.kind === "draw") {
      const n = g.note;
      const s = g.start;
      if (n.type === "pen") g.note = { ...n, points: [...n.points, point(p, e)] };
      else if (n.type === "rect") {
        let w = p.x - s.x;
        let h = p.y - s.y;
        if (e.shiftKey) w = h = Math.max(Math.abs(w), Math.abs(h)) * Math.sign(w || 1);
        g.note = { ...n, x: Math.min(s.x, s.x + w), y: Math.min(s.y, s.y + h), w: Math.abs(w), h: Math.abs(h) };
      } else if (n.type === "arrow") g.note = { ...n, x2: p.x, y2: p.y };
      d.current.onDraft(g.note);
      return;
    }
    if (g.kind === "move") {
      const dx = p.x - g.from.x;
      const dy = p.y - g.from.y;
      if (!g.moved) {
        if (Math.hypot(dx, dy) * d.current.camera().z < 2) return;
        g.moved = true;
        checkpoint();
      }
      const changes: Record<string, Note> = {};
      for (const [id, n] of Object.entries(g.notes)) changes[id] = moveNote(n, dx, dy);
      updateNotes(changes);
      for (const [id, r] of Object.entries(g.windows)) d.current.moveWindow(id, { ...r, x: r.x + dx, y: r.y + dy });
      return;
    }
    if (g.kind === "resize") {
      if (!g.moved) {
        g.moved = true;
        checkpoint();
      }
      const n = g.note;
      if (n.type === "arrow") {
        updateNotes({ [n.id]: g.handle === "start" ? { ...n, x1: p.x, y1: p.y } : { ...n, x2: p.x, y2: p.y } });
        return;
      }
      const b = g.box;
      const ax = g.handle.includes("w") ? b.x + b.w : b.x;
      const ay = g.handle.includes("n") ? b.y + b.h : b.y;
      let w = p.x - ax;
      let h = p.y - ay;
      // Text scales as a whole; images and Post-its keep their shape unless Shift is held.
      const free = e.shiftKey && (n.type === "image" || n.type === "sticky");
      if (n.type === "text" || ((n.type === "image" || n.type === "sticky") && !free)) {
        const k =
          n.type === "text"
            ? Math.max(0.1, Math.abs(h) / (b.h || 1))
            : Math.max(0.05, Math.max(Math.abs(w) / (b.w || 1), Math.abs(h) / (b.h || 1)));
        w = b.w * k * (g.handle.includes("w") ? -1 : 1);
        h = b.h * k * (g.handle.includes("n") ? -1 : 1);
      }
      const to = { x: Math.min(ax, ax + w), y: Math.min(ay, ay + h), w: Math.abs(w), h: Math.abs(h) };
      const next = fitNote(n, b, to);
      // A freed Post-it changes shape, not its text size.
      updateNotes({ [n.id]: free && next.type === "sticky" && n.type === "sticky" ? { ...next, size: n.size } : next });
    }
  };

  const up = () => {
    const g = drag.current;
    drag.current = null;
    if (!g || g.kind !== "draw") return;
    d.current.onDraft(undefined);
    const n = g.note;
    const z = d.current.camera().z;
    const big = (v: number) => v * z > 4;
    const keep =
      n.type === "pen" ||
      (n.type === "rect" && big(n.w) && big(n.h)) ||
      (n.type === "arrow" && big(Math.hypot(n.x2 - n.x1, n.y2 - n.y1)));
    if (!keep) return;
    addNote(n.type === "pen" ? { ...n, points: n.points.map(roundPoint) } : n);
    // Like Excalidraw: shapes go back to Select with the new one selected;
    // the pen keeps drawing.
    if (n.type !== "pen") {
      setTool("select");
      select(n.id);
    }
  };

  /** A double-click on `t`: a text note opens for editing. */
  const dblclick = (t: Element): boolean => {
    const id = t.closest("[data-note-id]")?.getAttribute("data-note-id");
    const n = getNotes().notes.find((x) => x.id === id);
    if (n?.type !== "text" && n?.type !== "sticky") return false;
    setEditing(n.id);
    return true;
  };

  return { down, move, up, dblclick, active: () => drag.current !== null };
}

const point = (p: { x: number; y: number }, e: ReactPointerEvent): number[] =>
  e.pointerType === "pen" && e.pressure > 0 ? [p.x, p.y, e.pressure] : [p.x, p.y];

/** Stored to 0.1 px (and 0.01 pressure), to keep the saved notes small. */
const roundPoint = ([x, y, ...p]: number[]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10, ...p.map((v) => Math.round(v * 100) / 100)];

// --- Images: drop and paste

/** A dropped or pasted image's longest side on screen: big alone, smaller in a batch. */
const IMAGE_SCREEN = { one: 520, many: 300 };
const IMAGE_GAP_SCREEN = 20;

/**
 * Image notes from files, laid out at world point `at`: one centred on it,
 * several in a neat grid around it (rows of equal height). One undo step.
 */
async function placeImages(files: File[], at: { x: number; y: number }, zoom: number) {
  const read = await Promise.all(
    files.map(async (f) => {
      try {
        const img = await importImage(f);
        const blob = newId() + newId();
        await putImage(blob, img.blob);
        return { ...img, blob };
      } catch {
        return null;
      }
    }),
  );
  const imgs = read.filter((i) => i !== null);
  if (!imgs.length) return;
  const many = imgs.length > 1;
  const long = (many ? IMAGE_SCREEN.many : IMAGE_SCREEN.one) / zoom;
  const gap = IMAGE_GAP_SCREEN / zoom;
  // Each image's world size: its longest side `long` at most (never upscaled past 1:1 on screen).
  const sized = imgs.map((i) => {
    const k = Math.min(long / Math.max(i.w, i.h), 1 / zoom);
    return { ...i, w: i.w * k, h: i.h * k };
  });
  // Rows of equal height in a grid about as wide as tall.
  const cols = many ? Math.ceil(Math.sqrt(sized.length)) : 1;
  const rows: (typeof sized)[] = [];
  for (let i = 0; i < sized.length; i += cols) rows.push(sized.slice(i, i + cols));
  const rowH = many ? long * 0.75 : sized[0].h;
  const laid = rows.map((row) => row.map((i) => ({ ...i, w: many ? (i.w / i.h) * rowH : i.w, h: rowH })));
  const widths = laid.map((row) => row.reduce((s, i) => s + i.w, 0) + gap * (row.length - 1));
  const total = laid.length * rowH + gap * (laid.length - 1);
  const notes: Note[] = [];
  laid.forEach((row, r) => {
    let x = at.x - widths[r] / 2;
    const y = at.y - total / 2 + r * (rowH + gap);
    for (const i of row) {
      const round = (v: number) => Math.round(v * 10) / 10;
      notes.push({ id: newId(), type: "image", x: round(x), y: round(y), w: round(i.w), h: round(i.h), blob: i.blob });
      x += i.w + gap;
    }
  });
  addNotes(notes);
  setTool("select");
  select(notes[notes.length - 1].id);
}

/**
 * Images dropped on the canvas land where they're dropped, pasted ones
 * (Cmd+V) under the pointer. In Desktop this comes before folder icons
 * (DesktopIcons.tsx), which leave image files alone.
 */
export function useImageInput(hidden: boolean, viewport: () => HTMLElement | null, camera: () => Camera) {
  useEffect(() => {
    if (hidden) return;
    let pointer: { x: number; y: number } | undefined;
    const toWorld = (x: number, y: number) => {
      const box = viewport()!.getBoundingClientRect();
      const cam = camera();
      const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      const sx = inside ? x - box.left : box.width / 2;
      const sy = inside ? y - box.top : box.height / 2;
      return { x: (sx - cam.x) / cam.z, y: (sy - cam.y) / cam.z, inside };
    };
    const onDrop = (e: DragEvent) => {
      const el = viewport();
      const images = [...(e.dataTransfer?.files ?? [])].filter(isImageFile);
      if (!el || !images.length || el.classList.contains("hidden")) return;
      const at = toWorld(e.clientX, e.clientY);
      if (!at.inside) return;
      e.preventDefault();
      void placeImages(images, at, camera().z);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (typingSomewhere() || document.querySelector("[role=dialog], dialog[open]")) return;
      const images = [...(e.clipboardData?.files ?? [])].filter(isImageFile);
      if (!images.length || !viewport()) return;
      e.preventDefault();
      const at = toWorld(pointer?.x ?? -1, pointer?.y ?? -1);
      void placeImages(images, at, camera().z);
    };
    const onMove = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener("drop", onDrop, { capture: true });
    window.addEventListener("paste", onPaste);
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("drop", onDrop, { capture: true });
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("pointermove", onMove);
    };
  }, [hidden, viewport, camera]);
}

// --- Keys

/** The keyboard is in something that types: an editor, a field, a window. */
function typingSomewhere(): boolean {
  const a = document.activeElement as HTMLElement | null;
  if (!a) return false;
  return !!a.closest(".canvas-window") || a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
}

const TOOL_KEYS: Record<string, Tool> = { v: "select", t: "text", s: "sticky", p: "pen", r: "rect", a: "arrow", e: "eraser" };

/** Tool keys (V T S P R A E), Escape, Delete and undo; only on the canvas itself. */
export function useNoteKeys(hidden: boolean) {
  useEffect(() => {
    if (hidden) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || typingSomewhere()) return;
      if (document.querySelector("[role=dialog], [role=menu], dialog[open]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod) {
        if (key === "z") (e.shiftKey ? redo : undo)();
        else if (key === "y") redo();
        else return;
      } else if (TOOL_KEYS[key] && !e.shiftKey) setTool(TOOL_KEYS[key]);
      else if (e.key === "Escape") {
        const s = getNotes();
        if (s.tool !== "select") setTool("select");
        else if (s.selected) select(undefined);
        else return;
      } else if ((e.key === "Delete" || e.key === "Backspace") && getNotes().selected) {
        checkpoint();
        deleteNotes([getNotes().selected!]);
      } else if (e.key === "Enter" && getNotes().selected) {
        const n = getNotes().notes.find((x) => x.id === getNotes().selected);
        if (n?.type !== "text" && n?.type !== "sticky") return;
        setEditing(n.id);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden]);
}

// --- Toolbar

const ICONS: Record<Tool, ReactNode> = {
  select: <path d="M4 3l9 4.2-3.9 1.3L7.8 12.4z" strokeLinejoin="round" />,
  text: <path d="M4 4.5V3.5h9v1M8.5 3.5v10M6.8 13.5h3.4" strokeLinecap="round" strokeLinejoin="round" />,
  pen: <path d="M3.5 13.5l.6-2.6 7.4-7.4a1.4 1.4 0 012 2l-7.4 7.4zM10.3 4.7l2 2" strokeLinecap="round" strokeLinejoin="round" />,
  sticky: <path d="M3.5 4a.5.5 0 01.5-.5h9a.5.5 0 01.5.5v6l-3.5 3.5H4a.5.5 0 01-.5-.5zM13.5 10H10v3.5" strokeLinejoin="round" />,
  rect: <rect x="3" y="4" width="11" height="9" rx="1.5" />,
  arrow: <path d="M3.5 13L13 3.5M7 3.5h6v6" strokeLinecap="round" strokeLinejoin="round" />,
  eraser: (
    <path d="M6.2 13.5L3 10.3a1 1 0 010-1.4l6.3-6.3a1 1 0 011.4 0l3.2 3.2a1 1 0 010 1.4L8.2 13.5zM14 13.5H8.2M5.6 6.6l4.8 4.8" strokeLinecap="round" strokeLinejoin="round" />
  ),
};

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "select", label: "Select", key: "V" },
  { id: "text", label: "Text", key: "T" },
  { id: "sticky", label: "Sticky note", key: "S" },
  { id: "pen", label: "Pen", key: "P" },
  { id: "rect", label: "Rectangle", key: "R" },
  { id: "arrow", label: "Arrow", key: "A" },
  { id: "eraser", label: "Eraser", key: "E" },
];

/** The tools, bottom centre, and the background picker. */
export function NoteTools({ bgOpen, onBgOpen }: { bgOpen: boolean; onBgOpen: (open: boolean) => void }) {
  const { tool, background } = useNotes();
  const picker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bgOpen) return;
    const onDown = (e: Event) => {
      if (!picker.current?.contains(e.target as Node)) onBgOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [bgOpen, onBgOpen]);
  return (
    <div className="canvas-tools" role="toolbar" aria-label="Annotate" onPointerDown={(e) => e.stopPropagation()}>
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={tool === t.id ? "active" : undefined}
          aria-label={t.label}
          aria-pressed={tool === t.id}
          title={`${t.label} (${t.key})`}
          onClick={() => setTool(t.id)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden>
            {ICONS[t.id]}
          </svg>
        </button>
      ))}
      <span className="canvas-toolbar-sep" />
      <div className="canvas-bg-picker" ref={picker}>
        <button
          aria-label="Background"
          aria-haspopup="menu"
          aria-expanded={bgOpen}
          title="Background"
          onClick={() => onBgOpen(!bgOpen)}
        >
          <span className={`canvas-bg-swatch bg-${background}`} aria-hidden />
        </button>
        {bgOpen && (
          <div className="canvas-bg-menu" role="menu" aria-label="Background">
            {BACKGROUNDS.map((b) => (
              <button
                key={b.id}
                role="menuitemradio"
                aria-checked={background === b.id}
                onClick={() => {
                  setBackground(b.id);
                  onBgOpen(false);
                }}
              >
                <span className={`canvas-bg-swatch bg-${b.id}`} aria-hidden />
                {b.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// --- Minimap and bounds

/** Every note's box (for Fit all and the minimap). */
export function notesBounds(notes: Note[]): Rect | undefined {
  return bounds(notes.map((n) => noteBounds(n)));
}

/** Notes on the minimap, faint. */
export function MiniNotes({ toMini }: { toMini: (r: Rect) => Rect }) {
  const { notes } = useNotes();
  if (!notes.length) return null;
  const pt = (x: number, y: number) => {
    const m = toMini({ x, y, w: 0, h: 0 });
    return `${m.x.toFixed(1)},${m.y.toFixed(1)}`;
  };
  return (
    <g className="mini-notes" data-testid="mini-notes">
      {notes.map((n) => {
        if (n.type === "rect") {
          const m = toMini(n);
          return <rect key={n.id} x={m.x} y={m.y} width={m.w} height={m.h} rx={1} />;
        }
        if (n.type === "arrow") return <polyline key={n.id} points={`${pt(n.x1, n.y1)} ${pt(n.x2, n.y2)}`} />;
        if (n.type === "pen") {
          const step = Math.max(1, Math.floor(n.points.length / 24));
          return <polyline key={n.id} points={n.points.filter((_, i) => i % step === 0 || i === n.points.length - 1).map(([x, y]) => pt(x, y)).join(" ")} />;
        }
        if (n.type === "image" || n.type === "sticky") {
          const m = toMini(noteBounds(n));
          return <rect key={n.id} className={`mini-${n.type}`} x={m.x} y={m.y} width={Math.max(2, m.w)} height={Math.max(2, m.h)} rx={0.5} />;
        }
        const m = toMini(noteBounds(n));
        return <rect key={n.id} className="mini-text" x={m.x} y={m.y + m.h * 0.3} width={Math.max(2, m.w)} height={Math.max(1, m.h * 0.4)} />;
      })}
    </g>
  );
}
