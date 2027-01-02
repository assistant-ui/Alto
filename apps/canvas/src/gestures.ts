// Pointer gestures on the board: panning, pinching, moving, resizing, scaling, rotating, pulling a line's end,
// rubber-band picking, drawing strokes, making items, and erasing. A gesture previews over the board's state and
// becomes commands only when let go, as one step of undo.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { MAX_POINTS, settle, type Item, type LineItem, type Patch, type PenItem, type Settings, type Shape } from "../shared/board";
import { R, around, boundsOf, clamp, endsOf, holds, middle, moveBox, snap, touches, turn, union, type Box, type ById, type Guide, type Pt } from "../shared/geometry";
import type { Tool } from "./board";
import { boardAt, K_MAX, K_MIN, type View } from "./viewport";
import { newId, observed, type Op } from "./ops";
import { useEvent } from "./use-event";
import { hasWords } from "./words";

/** A turn kept between -180 and 180. */
const upright = (deg: number) => R(((((deg + 180) % 360) + 360) % 360) - 180);

type Gesture =
  | { kind: "pan"; from: Pt; view: View }
  | { kind: "pinch"; dist: number; mid: Pt; view: View }
  | { kind: "move"; start: Pt; origin: readonly Item[]; box: Box; others: Box[]; moved: boolean; only?: string[] }
  | { kind: "resize"; handle: string; offset: Pt; item: Exclude<Item, LineItem> }
  | { kind: "scale"; handle: string; offset: Pt; origin: readonly Item[]; box: Box }
  | { kind: "rotate"; origin: readonly Item[]; center: Pt; angle: number }
  | { kind: "end"; line: LineItem; which: "a" | "b"; fixed: Pt }
  | { kind: "band"; start: Pt; kept: string[]; end?: Pt }
  | { kind: "draw"; id: string; points: Pt[]; z: number }
  | { kind: "make"; id: string; start: Pt; from?: string; z: number }
  | { kind: "erase"; ids: Map<string, Item>; at: Pt };

/** Where the pointer took hold relative to the edges it moves, even when the handle sits outside the box. */
const handleOffset = (p: Pt, box: Box, handle: string): Pt => ({
  x: p.x - (handle.includes("e") ? box.x + box.w : box.x),
  y: p.y - (handle.includes("s") ? box.y + box.h : box.y),
});

/** The item under a point of the window that a line can be joined to. */
function joinable(clientX: number, clientY: number, real: ById, but?: string) {
  for (const el of document.elementsFromPoint(clientX, clientY)) {
    const id = el.closest<HTMLElement>("[data-id]")?.dataset.id;
    const item = id && id !== but ? real.get(id) : undefined;
    if (item && item.kind !== "line" && item.kind !== "pen") return item.id;
  }
  return undefined;
}

/** The item `id` for a line's end to be joined to, unless the line's other end, at `other`, is in it too: such a line stays as it is put. */
const unlessIn = (id: string | undefined, other: Pt, real: ById) => {
  const item = id ? real.get(id) : undefined;
  return item && !holds(item, other) ? id : undefined;
};

/** The stroke a draw gesture has made so far: its points as parts of the box around them. */
function strokeOf(g: Extract<Gesture, { kind: "draw" }>, tool: Tool, look: Settings): PenItem {
  const box = around(g.points);
  const w = Math.max(box.w, 1);
  const h = Math.max(box.h, 1);
  const marker = tool === "marker";
  return {
    id: g.id,
    kind: "pen",
    x: R(box.x),
    y: R(box.y),
    w: R(w),
    h: R(h),
    rot: 0,
    z: g.z,
    points: g.points.flatMap((p) => [Math.round(((p.x - box.x) / w) * 1e4) / 1e4, Math.round(((p.y - box.y) / h) * 1e4) / 1e4]),
    color: marker ? look.markerColor : look.penColor,
    sw: marker ? look.markerSize : look.penSize,
    hl: marker,
  };
}

/** What the tool in hand makes from `start` to `p`: with `tap`, its usual size where it was pressed. */
function made(g: Extract<Gesture, { kind: "make" }>, p: Pt, e: { shiftKey: boolean; clientX: number; clientY: number }, tap: boolean, tool: Tool, shape: Shape, look: Settings, real: ById): Item | undefined {
  const base = { id: g.id, rot: 0, z: g.z };
  const words = { text: "", font: look.font, bold: false, italic: false, color: "auto" as const };
  if (tool === "line" || tool === "arrow") {
    if (tap) return undefined;
    let { x, y } = p;
    if (e.shiftKey) {
      // Shift keeps it to eighths of a turn.
      const a = Math.round(Math.atan2(y - g.start.y, x - g.start.x) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(x - g.start.x, y - g.start.y);
      x = g.start.x + Math.cos(a) * len;
      y = g.start.y + Math.sin(a) * len;
    }
    const from = unlessIn(g.from, { x, y }, real);
    const to = unlessIn(joinable(e.clientX, e.clientY, real, g.from), g.start, real);
    return { ...base, kind: "line", ...moveBox({ a: g.start, b: { x, y } }), ...(from ? { from } : {}), ...(to ? { to } : {}), route: look.lineRoute, start: "none", end: tool === "arrow" ? (look.lineEnd === "none" ? "arrow" : look.lineEnd) : "none", color: look.lineColor, sw: look.strokeSize, dash: "solid" };
  }
  const usual = tool === "note" ? { w: 200, h: 200 } : tool === "text" ? { w: 240, h: Math.round(look.textSize * 1.4) + 8 } : { w: 160, h: 120 };
  let box: Box;
  if (tap) box = tool === "text" ? { x: g.start.x, y: g.start.y - usual.h / 2, ...usual } : { x: g.start.x - usual.w / 2, y: g.start.y - usual.h / 2, ...usual };
  else {
    let w = p.x - g.start.x;
    let h = p.y - g.start.y;
    // Shift keeps it as wide as it is tall.
    if (e.shiftKey) {
      const side = Math.max(Math.abs(w), Math.abs(h));
      w = side * (Math.sign(w) || 1);
      h = side * (Math.sign(h) || 1);
    }
    box = { x: Math.min(g.start.x, g.start.x + w), y: Math.min(g.start.y, g.start.y + h), w: Math.max(Math.abs(w), 8), h: tool === "text" ? usual.h : Math.max(Math.abs(h), 8) };
  }
  const at = { x: R(box.x), y: R(box.y), w: R(box.w), h: R(box.h) };
  if (tool === "note") return { ...base, ...at, ...words, kind: "note", size: 16, align: "left", fill: look.noteFill };
  if (tool === "text") return { ...base, ...at, ...words, kind: "text", size: look.textSize, align: "left" };
  return { ...base, ...at, ...words, kind: "shape", size: 16, align: "center", shape, fill: look.fill, stroke: look.stroke, sw: look.strokeSize, dash: "solid" };
}

export function useBoardGestures({
  items,
  real,
  byId,
  sel,
  setSel,
  look,
  tool,
  setTool,
  shape,
  canEdit,
  space,
  view,
  setView,
  editing,
  setEditing,
  run,
  full,
}: {
  items: readonly Item[];
  real: ById;
  byId: () => ById;
  sel: readonly string[];
  setSel: (ids: string[]) => void;
  look: Settings;
  tool: Tool;
  setTool: (tool: Tool) => void;
  shape: Shape;
  canEdit: boolean;
  space: boolean;
  view: View;
  setView: (next: View | ((v: View) => View)) => void;
  editing: string | undefined;
  setEditing: (id: string | undefined) => void;
  run: (op: Op, record?: boolean, before?: ById) => Promise<boolean>;
  full: (adding?: number) => boolean;
}) {
  /** The gesture in hand, over the board's state: changes to items, an item being drawn, strokes under the eraser. */
  const [preview, setPreview] = useState<ReadonlyMap<string, Patch>>();
  const [draft, setDraft] = useState<Item>();
  const [faint, setFaint] = useState<ReadonlySet<string>>();
  const [band, setBand] = useState<Box>();
  const [guides, setGuides] = useState<Guide[]>([]);
  /** The item a line's end would be joined to, if let go now. */
  const [joining, setJoining] = useState<string>();
  const [busy, setBusy] = useState(false);

  /** An item and those grouped with it. */
  const groups = useMemo(() => {
    const all = new Map<string, string[]>();
    for (const { group, id } of items) {
      if (!group) continue;
      const ids = all.get(group) ?? [];
      ids.push(id);
      all.set(group, ids);
    }
    return all;
  }, [items]);
  const unit = (item: Item) => (item.group ? groups.get(item.group)! : [item.id]);
  const snapped = (p: Pt, free: boolean): Pt => (look.snap && !free ? { x: Math.round(p.x / look.grid) * look.grid, y: Math.round(p.y / look.grid) * look.grid } : p);
  const top = () => items.at(-1)?.z ?? 0;
  const boxes = (of: readonly Item[], shown: ById) => of.map((item) => boundsOf(item, shown));
  const toBoard = (e: ReactPointerEvent<HTMLDivElement>) => boardAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), view);

  const gesture = useRef<Gesture & { before: ById }>(undefined);
  const pointers = useRef(new Map<number, Pt>());
  const pen = useRef<number>(undefined);
  const lastDown = useRef({ at: 0, x: 0, y: 0 });
  const pending = useRef<number>(undefined);
  const stopPreview = () => {
    if (pending.current !== undefined) cancelAnimationFrame(pending.current);
    pending.current = undefined;
  };
  useLayoutEffect(() => stopPreview, []);
  // Once the board has what a gesture made, the gesture's own copy goes: until then it stays, so nothing jumps back.
  useEffect(() => {
    if (gesture.current) return;
    setPreview(undefined);
    setDraft(undefined);
    setFaint(undefined);
  }, [items]);

  /** Puts words on the board at `p`, ready to be written. */
  function addWords(p: Pt) {
    if (full()) return;
    const item: Item = { id: newId(), kind: "text", x: R(p.x), y: R(p.y - look.textSize * 0.7 - 4), w: 240, h: Math.round(look.textSize * 1.4) + 8, rot: 0, z: top() + 1, text: "", size: look.textSize, font: look.font, bold: false, italic: false, align: "left", color: "auto" };
    setDraft(item);
    void run({ add: [item] });
    setSel([item.id]);
    setEditing(item.id);
  }

  /** Lets go of the gesture in hand without keeping what it did. */
  function drop() {
    stopPreview();
    gesture.current = undefined;
    setPreview(undefined);
    setDraft(undefined);
    setFaint(undefined);
    setBand(undefined);
    setGuides([]);
    setJoining(undefined);
    setBusy(false);
  }
  const begin = (g: Gesture) => {
    gesture.current = Object.assign(g, { before: real });
    // A press on an item is a move only once it moves: until then what is over the selection stays.
    setBusy(g.kind !== "pan" && g.kind !== "band" && g.kind !== "move");
  };

  function pickBand(g: Extract<Gesture, { kind: "band" }>, box: Box) {
    const shown = byId();
    const found = new Set(g.kept);
    const taken = new Set<string>();
    for (const item of items) {
      if (item.lock || (item.group && taken.has(item.group)) || !touches(boundsOf(item, shown), box)) continue;
      if (item.group) taken.add(item.group);
      for (const id of unit(item)) found.add(id);
    }
    const ids = [...found];
    if (ids.length !== sel.length || ids.some((id, i) => id !== sel[i])) setSel(ids);
  }

  const drawPreview = useEvent(() => {
    pending.current = undefined;
    const g = gesture.current;
    if (g?.kind === "draw") setDraft(strokeOf(g, tool, look));
    if (g?.kind === "band" && g.end) {
      const box = around([g.start, g.end]);
      setBand(box);
      pickBand(g, box);
    }
  });

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button > 1) return;
    // A palm beside a pen isn't a second finger: the pen goes on, and what a palm began before it came is let go.
    if (e.pointerType === "touch" && pointers.current.has(pen.current!)) return;
    if (e.pointerType === "pen") {
      pen.current = e.pointerId;
      // Only with something held: else this would take the last stroke's draft before the board has it.
      if (pointers.current.size) {
        drop();
        pointers.current.clear();
      }
    }
    const target = e.target as Element;
    if (editing) {
      // A press in the words being written is the caret's; one anywhere else leaves them.
      if (target.closest("[data-editing]")) return;
      (document.activeElement as HTMLElement | null)?.blur();
    }
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // A second finger: whatever the first was doing, the two now pan and zoom.
      drop();
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      const r = e.currentTarget.getBoundingClientRect();
      return begin({ kind: "pinch", dist: Math.hypot(b.x - a.x, b.y - a.y) || 1, mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, view });
    }
    if (pointers.current.size > 2) return;
    const double = e.timeStamp - lastDown.current.at < 350 && Math.hypot(e.clientX - lastDown.current.x, e.clientY - lastDown.current.y) < 6;
    lastDown.current = { at: double ? 0 : e.timeStamp, x: e.clientX, y: e.clientY };
    const p = toBoard(e);
    const pan = () => begin({ kind: "pan", from: { x: e.clientX, y: e.clientY }, view });
    if (e.button === 1 || tool === "hand" || space || !canEdit) return pan();
    const free = e.metaKey || e.ctrlKey;

    if (tool === "select") {
      const shown = byId();
      const picked = sel.flatMap((id) => shown.get(id) ?? []);
      const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
      const [one] = picked;
      // A press on what is picked picks it again.
      if (target.closest("[data-handle], [data-id]")) setSel([...sel]);
      if (handle && one) {
        // A locked one among them stays as it is.
        const loose = picked.filter((i) => !i.lock);
        if (handle === "rotate") {
          const center = middle(union(boxes(picked, shown)));
          return begin({ kind: "rotate", origin: loose, center, angle: (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI });
        }
        if (one.kind === "line" && picked.length === 1) {
          const { a, b } = endsOf(one, shown);
          return begin({ kind: "end", line: one, which: handle as "a" | "b", fixed: handle === "a" ? b : a });
        }
        if (picked.length === 1 && one.kind !== "line") {
          const offset = handleOffset(turn(p, middle(one), -one.rot), one, handle);
          return begin({ kind: "resize", handle, offset, item: one });
        }
        const box = union(boxes(picked, shown));
        return begin({ kind: "scale", handle, offset: handleOffset(p, box, handle), origin: loose, box });
      }
      const id = target.closest<HTMLElement>("[data-id]")?.dataset.id;
      const item = id ? real.get(id) : undefined;
      if (!item) {
        if (double) return addWords(p);
        // A finger on the ground moves the board; a mouse draws a band around what to pick.
        if (e.pointerType === "touch") return pan();
        if (!e.shiftKey) setSel([]);
        return begin({ kind: "band", start: p, kept: e.shiftKey ? [...sel] : [] });
      }
      const ids = unit(item);
      if (double && hasWords(item) && !item.lock) {
        setSel([item.id]);
        return setEditing(item.id);
      }
      if (e.shiftKey) {
        const next = new Set(sel);
        const remove = next.has(item.id);
        for (const id of ids) remove ? next.delete(id) : next.add(id);
        return setSel([...next]);
      }
      const already = sel.includes(item.id);
      const moving = (already ? sel : ids).flatMap((s) => real.get(s) ?? []).filter((i) => !i.lock);
      if (!already) setSel(ids);
      if (!moving.length) return;
      const still = new Set(moving.map((i) => i.id));
      const r = e.currentTarget.getBoundingClientRect();
      const seen = { x: -view.x / view.k, y: -view.y / view.k, w: r.width / view.k, h: r.height / view.k };
      return begin({
        kind: "move",
        start: p,
        origin: moving,
        box: union(boxes(moving, shown)),
        others: items.filter((i) => !still.has(i.id) && i.kind !== "line" && i.kind !== "pen").map((i) => boundsOf(i, shown)).filter((b) => touches(b, seen)),
        moved: false,
        only: already && sel.length > ids.length ? ids : undefined,
      });
    }
    setSel([]);
    if (tool === "eraser") {
      const g = { kind: "erase" as const, ids: new Map<string, Item>(), at: p };
      begin(g);
      return erase(g, p);
    }
    if (full()) return;
    if (tool === "pen" || tool === "marker") {
      const g: Gesture = { kind: "draw", id: newId(), points: [p], z: top() + 1 };
      setDraft(strokeOf(g, tool, look));
      return begin(g);
    }
    begin({ kind: "make", id: newId(), start: snapped(p, free), from: tool === "line" || tool === "arrow" ? joinable(e.clientX, e.clientY, real) : undefined, z: top() + 1 });
  }

  /** Puts the strokes between where the eraser was and `p` under it: looked for along the way there, in steps narrower than a stroke is to press, so a quick move passes over none. */
  function erase(g: Extract<Gesture, { kind: "erase" }>, p: Pt) {
    const { at } = g;
    const way = around([at, p]);
    const steps = Math.ceil(Math.hypot(way.w, way.h) / 12) || 1;
    for (const item of items) {
      if (item.kind !== "pen" || item.lock || g.ids.has(item.id)) continue;
      const room = Math.max(item.sw, 14) / 2;
      const near = (b: Box, of: Box) => touches({ x: b.x - room, y: b.y - room, w: b.w + 2 * room, h: b.h + 2 * room }, of);
      if (!near(boundsOf(item, real), way)) continue;
      const path = document.querySelector<SVGPathElement>(`[data-id="${item.id}"] .cv-hit`);
      for (let i = 0; i <= steps && !g.ids.has(item.id); i++) {
        // In the stroke's own frame, where it is upright.
        const q = turn({ x: at.x + ((p.x - at.x) * i) / steps, y: at.y + ((p.y - at.y) * i) / steps }, middle(item), -item.rot);
        if (near(item, { ...q, w: 0, h: 0 }) && path?.isPointInStroke({ x: q.x - item.x, y: q.y - item.y })) g.ids.set(item.id, item);
      }
    }
    g.at = p;
    setFaint(new Set(g.ids.keys()));
  }

  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    const p = toBoard(e);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const free = e.metaKey || e.ctrlKey;
    if (g.kind === "pan") return setView({ ...g.view, x: g.view.x + e.clientX - g.from.x, y: g.view.y + e.clientY - g.from.y });
    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      if (!b) return;
      const r = e.currentTarget.getBoundingClientRect();
      const k = clamp((g.view.k * Math.hypot(b.x - a.x, b.y - a.y)) / g.dist, K_MIN, K_MAX);
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      return setView({ k, x: mid.x - ((g.mid.x - g.view.x) / g.view.k) * k, y: mid.y - ((g.mid.y - g.view.y) / g.view.k) * k });
    }
    if (g.kind === "band") {
      g.end = p;
      pending.current ??= requestAnimationFrame(() => flushSync(drawPreview));
      return;
    }
    if (g.kind === "draw") {
      const last = g.points.at(-1)!;
      if (Math.hypot(p.x - last.x, p.y - last.y) * view.k < 1.5) return;
      g.points.push(p);
      // A stroke at its most points loses every other one, so a long stroke keeps its whole path.
      if (g.points.length * 2 > MAX_POINTS) g.points = g.points.filter((_, i) => i % 2 === 0 || i === g.points.length - 1);
      pending.current ??= requestAnimationFrame(() => flushSync(drawPreview));
      return;
    }
    if (g.kind === "erase") return erase(g, p);
    if (g.kind === "make") {
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) * view.k < 4) return setDraft(undefined);
      const item = made(g, tool === "line" || tool === "arrow" ? p : snapped(p, free), e, false, tool, shape, look, real);
      setJoining(item?.kind === "line" ? item.to : undefined);
      return setDraft(item);
    }
    if (g.kind === "move") {
      let dx = p.x - g.start.x;
      let dy = p.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * view.k < 3) return;
      g.moved = true;
      setBusy(true);
      // Shift keeps it level or upright.
      const level = e.shiftKey && Math.abs(dx) >= Math.abs(dy);
      const plumb = e.shiftKey && !level;
      if (level) dy = 0;
      if (plumb) dx = 0;
      let lines: Guide[] = [];
      if (!free) {
        const near = snap({ ...g.box, x: g.box.x + dx, y: g.box.y + dy }, g.others, { near: 6 / view.k, grid: look.snap ? look.grid : undefined, guides: look.guides });
        if (!plumb) dx += near.dx;
        if (!level) dy += near.dy;
        lines = near.lines.filter((l) => (l.axis === "x" ? !plumb : !level));
      }
      setGuides(lines);
      return setPreview(new Map(g.origin.map((o) => [o.id, { id: o.id, ...moveBox(o, { dx, dy }) }])));
    }
    if (g.kind === "resize") {
      const it = g.item;
      const c = middle(it);
      // In the item's own frame, where it is upright.
      const local = turn(p, c, -it.rot);
      const edge = { x: local.x - g.offset.x, y: local.y - g.offset.y };
      const q = it.rot ? edge : snapped(edge, free);
      const least = it.kind === "text" ? 24 : 8;
      let { x, y } = it;
      let x2 = it.x + it.w;
      let y2 = it.y + it.h;
      if (g.handle.includes("w")) x = Math.min(q.x, x2 - least);
      if (g.handle.includes("e")) x2 = Math.max(q.x, x + least);
      if (g.handle.includes("n")) y = Math.min(q.y, y2 - least);
      if (g.handle.includes("s")) y2 = Math.max(q.y, y + least);
      let w = x2 - x;
      let h = y2 - y;
      // A picture keeps its proportions unless Shift is held; anything else takes them on with it.
      if (g.handle.length === 2 && (it.kind === "image") !== e.shiftKey) {
        const ratio = it.w / it.h;
        if (w / h > ratio) h = w / ratio;
        else w = h * ratio;
        if (g.handle.includes("w")) x = x2 - w;
        if (g.handle.includes("n")) y = y2 - h;
      }
      const at = turn({ x: x + w / 2, y: y + h / 2 }, c, it.rot);
      return setPreview(new Map([[it.id, { id: it.id, x: R(at.x - w / 2), y: R(at.y - h / 2), w: R(w), h: R(h) }]]));
    }
    if (g.kind === "scale") {
      // From the corner across from the one in hand, all by the same measure.
      const ax = g.handle.includes("w") ? g.box.x + g.box.w : g.box.x;
      const ay = g.handle.includes("n") ? g.box.y + g.box.h : g.box.y;
      const s = Math.max(0.05, Math.abs(p.x - g.offset.x - ax) / Math.max(g.box.w, 1), Math.abs(p.y - g.offset.y - ay) / Math.max(g.box.h, 1));
      return setPreview(
        new Map(
          g.origin.map((o): [string, Patch] => {
            if (o.kind === "line") {
              const scale = (x: number, y: number) => ({ x: R(ax + (x - ax) * s), y: R(ay + (y - ay) * s) });
              return [o.id, { id: o.id, ...moveBox({ a: scale(o.x, o.y), b: scale(o.x + o.w, o.y + o.h) }) }];
            }
            const c = middle(o);
            const w = Math.max(o.w * s, 1);
            const h = Math.max(o.h * s, 1);
            return [o.id, { id: o.id, x: R(ax + (c.x - ax) * s - w / 2), y: R(ay + (c.y - ay) * s - h / 2), w: R(w), h: R(h), ...(hasWords(o) ? { size: clamp(Math.round((o as { size: number }).size * s), 6, 400) } : {}) }];
          }),
        ),
      );
    }
    if (g.kind === "rotate") {
      let by = (Math.atan2(p.y - g.center.y, p.x - g.center.x) * 180) / Math.PI - g.angle;
      const [one] = g.origin;
      // Shift turns by steps of 15 degrees: one item to them, several by them.
      if (e.shiftKey) by = g.origin.length === 1 && one!.kind !== "line" ? Math.round((one!.rot + by) / 15) * 15 - one!.rot : Math.round(by / 15) * 15;
      return setPreview(
        new Map(
          g.origin.map((o): [string, Patch] => {
            if (o.kind === "line") {
              const a = turn({ x: o.x, y: o.y }, g.center, by);
              const b = turn({ x: o.x + o.w, y: o.y + o.h }, g.center, by);
              return [o.id, { id: o.id, ...moveBox({ a, b }) }];
            }
            const c = turn(middle(o), g.center, by);
            return [o.id, { id: o.id, x: R(c.x - o.w / 2), y: R(c.y - o.h / 2), rot: upright(o.rot + by) }];
          }),
        ),
      );
    }
    // A line's end: free where it is put, or joined to the item under it.
    const [end, far] = g.which === "a" ? (["from", "to"] as const) : (["to", "from"] as const);
    const across = real.get(g.line[far] ?? "");
    const to = unlessIn(joinable(e.clientX, e.clientY, real, across?.id), across ? middle(across) : g.fixed, real);
    setJoining(to);
    let q = to ? p : snapped(p, free);
    if (e.shiftKey && !to) {
      const a = Math.round(Math.atan2(q.y - g.fixed.y, q.x - g.fixed.x) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(q.x - g.fixed.x, q.y - g.fixed.y);
      q = { x: g.fixed.x + Math.cos(a) * len, y: g.fixed.y + Math.sin(a) * len };
    }
    const box = moveBox(g.which === "a" ? { a: q, b: g.fixed } : { a: g.fixed, b: q });
    const lets = across && !unlessIn(across.id, to ? middle(real.get(to)!) : q, real);
    setPreview(new Map([[g.line.id, { id: g.line.id, ...box, [end]: to ?? null, ...(lets ? { [far]: null } : {}) }]]));
  }

  // What is in hand is drawn in the frame its pointer moved in, not in a task React finds time for after it.
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g || g.kind === "band" || g.kind === "draw") move(e);
    else flushSync(() => move(e));
  };

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (!g) return;
    stopPreview();
    gesture.current = undefined;
    setBand(undefined);
    setGuides([]);
    setJoining(undefined);
    setBusy(false);
    if (g.kind === "pinch") {
      // The finger that stays goes on panning.
      const [left] = [...pointers.current.values()];
      if (left) begin({ kind: "pan", from: left, view });
      return;
    }
    if (e.type === "pointercancel") return drop();
    if (g.kind === "band" && g.end) return pickBand(g, around([g.start, toBoard(e)]));
    // A move is relative to the board at the press, even if another move arrived while the pointer was down.
    const commit = () => {
      if (preview) void run(settle({ change: [...preview.values()] }, [...g.before.values()], g.before), true, g.before);
    };
    if (g.kind === "move") {
      if (g.moved && preview) commit();
      else if (g.only) setSel(g.only);
      return;
    }
    if (g.kind === "resize" || g.kind === "scale" || g.kind === "rotate" || g.kind === "end") {
      if (g.kind === "end") {
        const line = real.get(g.line.id);
        if (line?.kind !== "line" || (joining && !real.has(joining))) return drop();
        // A joined end follows the item wherever on it the pointer lands.
        if (joining && joining === (g.which === "a" ? line.from : line.to)) return drop();
      }
      commit();
      return;
    }
    if (g.kind === "draw") {
      const stroke = strokeOf(g, tool, look);
      setDraft(stroke);
      void run({ add: [stroke] });
      return;
    }
    if (g.kind === "erase") {
      void run(observed({ remove: [...g.ids.keys()] }, g.ids));
      return;
    }
    if (g.kind === "make") {
      const item = draft ?? made(g, g.start, e, true, tool, shape, look, real);
      if (!item) return setDraft(undefined);
      setDraft(item);
      void run({ add: [item] });
      setSel([item.id]);
      setTool("select");
      if (item.kind === "text" || item.kind === "note") setEditing(item.id);
    }
  }

  return {
    preview,
    draft,
    faint,
    band,
    guides,
    joining,
    busy,
    panning: gesture.current?.kind === "pan",
    holding: () => !!gesture.current || !!preview,
    cancel: () => {
      if (!gesture.current) return false;
      drop();
      return true;
    },
    clear: () => {
      setDraft(undefined);
      setPreview(undefined);
    },
    onPointerDown,
    onPointerMove,
    onPointerUp,
  };
}
