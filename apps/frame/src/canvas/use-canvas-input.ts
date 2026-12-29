import { useEffect, type RefObject } from "react";
import {
  ancestorsOf,
  apply,
  changesOnly,
  childrenOf,
  constrainAngle,
  frameAt,
  hitTest,
  invert,
  lineBetween,
  makeNode,
  marqueeSelect,
  moveOps,
  nextName,
  parentMatrix,
  rectCenter,
  reparentOps,
  resizeOps,
  rotateOps,
  scaleOps,
  screenToWorld,
  selectionTarget,
  snapAngle,
  snapRect,
  snapTargets,
  SNAP_THRESHOLD_PX,
  topIndex,
  topLevelIds,
  transact,
  transformPoint,
  worldBounds,
  worldMatrix,
  worldToScreen,
  zoomAround,
  type Anchor,
  type Doc,
  type Guide,
  type LineNode,
  type Matrix,
  type NodeType,
  type Op,
  type Rect,
  type SceneNode,
  type Vec,
  type Viewport,
} from "../model";
import { selectionBounds } from "../state/actions";
import type { Editor, EditorState } from "../state/editor";
import { HANDLES, normalizeRect, resizeBox, selectionFrame, type HandleId, type SelectionFrame } from "./handles";
import { finishPen, newTextNode, startTextEdit, worldToParent } from "./tools";

/** Screen px: click tolerance around thin shapes, movement before a press becomes a drag, pen close radius. */
const HIT_TOLERANCE_PX = 4;
const DRAG_THRESHOLD_PX = 3;
const PEN_CLOSE_PX = 8;
const DOUBLE_CLICK_MS = 400;
/** Shift snaps rotation to 15° steps and lines and pen segments to 45°. */
const ROTATE_STEP = 15;
const ANGLE_STEP = 45;
/** Size of a shape made by clicking without dragging. */
const CLICK_SIZE = 100;
/** Zoom per wheel pixel with Ctrl/Cmd held or a trackpad pinch. */
const WHEEL_ZOOM_SPEED = 0.01;

type DrawType = Exclude<NodeType, "path" | "text" | "group">;

type Gesture =
  | { kind: "pan"; startScreen: Vec; startViewport: Viewport }
  | { kind: "pinch"; startDistance: number; startMid: Vec; startViewport: Viewport }
  | { kind: "marquee"; startWorld: Vec; base: string[]; selectionBefore: string[] }
  | { kind: "move"; selectionBefore: string[]; startScreen: Vec; startWorld: Vec; startDoc: Doc; ids: string[]; clickedId: string; bounds: Rect; targets: Rect[]; moved: boolean; ops: Op[]; drop: string | null }
  | { kind: "resize"; handle: HandleId; frame: SelectionFrame; ids: string[]; startDoc: Doc; targets: Rect[]; ops: Op[] }
  | { kind: "line-end"; end: "start" | "end"; node: LineNode; startDoc: Doc; ops: Op[] }
  | { kind: "rotate"; pivot: Vec; startAngle: number; baseRotation: number; ids: string[]; startDoc: Doc; ops: Op[] }
  | { kind: "draw"; type: DrawType; startScreen: Vec; startWorld: Vec; toParent: Matrix; node: SceneNode; startDoc: Doc; moved: boolean }
  | { kind: "text"; world: Vec; parentId: string | null }
  | { kind: "pen-handle"; anchor: Vec; startScreen: Vec; penBefore: EditorState["pen"] }
  /** On the path's first point: the path closes when the pointer lifts, so a pinch that begins here saves nothing. */
  | { kind: "pen-close" }
  /**
   * A press that changed the selection and moves nothing: it only holds what to put back. `opens`: a text, by its id, that
   * opens as the press ends. Opened as it begins, the browser would take the keyboard out of it again with the rest of the press.
   */
  | { kind: "select"; selectionBefore: string[]; opens?: string };

interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

const degrees = (v: Vec) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
const distance = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** The frame a node belongs to for drag-and-drop: its nearest frame ancestor, looking through groups. */
function owningFrame(doc: Doc, id: string): string | null {
  return ancestorsOf(doc, id).find((a) => a.type === "frame")?.id ?? null;
}

/** Sibling position in an auto layout frame for a drop at `world`: after every child whose center comes before it. */
function layoutPosition(doc: Doc, frame: SceneNode, world: Vec, moving: ReadonlySet<string>): number {
  const horizontal = frame.type === "frame" && frame.layoutDirection === "horizontal";
  return childrenOf(doc, frame.id).filter((child) => {
    if (moving.has(child.id)) return false;
    const center = rectCenter(worldBounds(doc, child));
    return horizontal ? center.x < world.x : center.y < world.y;
  }).length;
}

/** Pointer, wheel and touch input on the canvas element: every tool's gestures. */
export function useCanvasInput(editor: Editor, ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const current = ref.current;
    if (!current) return;
    const el: HTMLDivElement = current;
    let gesture: Gesture | null = null;
    const touches = new Map<number, Vec>();
    let lastDown = { time: 0, at: { x: 0, y: 0 } };
    let gestureStartZoom = 1;

    const local = (e: { clientX: number; clientY: number }): Vec => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const toWorld = (p: Vec) => screenToWorld(editor.getState().viewport, p);
    const threshold = () => SNAP_THRESHOLD_PX / editor.getState().viewport.zoom;

    /**
     * Drops the gesture and puts back what its pointer-down changed (a pen point, the selection): a second finger turns
     * a touch into a pinch, and the first finger's tool must leave no trace. Nothing is committed before pointer-up.
     */
    function cancelGesture() {
      const g = gesture;
      gesture = null;
      if (g?.kind === "marquee") editor.set({ marquee: null, selection: g.selectionBefore });
      if (g?.kind === "move" || g?.kind === "select") editor.select(g.selectionBefore);
      if (g?.kind === "pen-handle") editor.set({ pen: g.penBefore });
      editor.cancelPreview();
    }

    function startPinch() {
      const [a, b] = [...touches.values()] as [Vec, Vec];
      gesture = { kind: "pinch", startDistance: distance(a, b), startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, startViewport: editor.getState().viewport };
    }

    function startHandleGesture(handleEl: SVGElement, world: Vec) {
      const { doc, selection } = editor.getState();
      const frame = selectionFrame(doc, selection);
      if (!frame) return;
      const ids = topLevelIds(doc, selection);
      const kind = handleEl.dataset.kind;
      if (kind === "rotate") {
        const pivot = transformPoint(frame.matrix, { x: frame.width / 2, y: frame.height / 2 });
        gesture = { kind: "rotate", pivot, startAngle: degrees({ x: world.x - pivot.x, y: world.y - pivot.y }), baseRotation: frame.node?.rotation ?? 0, ids, startDoc: doc, ops: [] };
      } else if (kind === "line" && frame.node?.type === "line") {
        gesture = { kind: "line-end", end: handleEl.dataset.handle === "w" ? "start" : "end", node: frame.node, startDoc: doc, ops: [] };
      } else {
        gesture = { kind: "resize", handle: handleEl.dataset.handle as HandleId, frame, ids, startDoc: doc, targets: snapTargets(doc, ids), ops: [] };
      }
    }

    function pointerDownMove(e: PointerEvent, screen: Vec, isDouble: boolean) {
      const target = e.target as Element;
      const world = toWorld(screen);
      const handleEl = target.closest<SVGElement>("[data-handle]");
      if (handleEl) return startHandleGesture(handleEl, world);
      const { doc, selection, viewport } = editor.getState();
      const labelId = target.closest<SVGElement>("[data-frame-label]")?.dataset.frameLabel;
      const hit = labelId ? doc.nodes[labelId] : hitTest(doc, world, HIT_TOLERANCE_PX / viewport.zoom);
      if (!hit) {
        if (!e.shiftKey) editor.select([]);
        gesture = { kind: "marquee", startWorld: world, base: e.shiftKey ? selection : [], selectionBefore: selection };
        return;
      }
      const picked = selectionTarget(doc, hit, selection, isDouble);
      // Every path below leaves a gesture holding the selection as it was, so a pinch can put it back.
      const still = (opens?: string) => void (gesture = { kind: "select", selectionBefore: selection, opens });
      if (isDouble && picked.type === "text") return still(picked.id);
      let next = selection;
      if (e.shiftKey) {
        next = selection.includes(picked.id) ? selection.filter((id) => id !== picked.id) : [...selection, picked.id];
        editor.select(next);
        if (!next.includes(picked.id)) return still();
      } else if (!selection.includes(picked.id)) {
        next = [picked.id];
        editor.select(next);
      }
      const ids = topLevelIds(doc, next).filter((id) => !doc.nodes[id]?.locked);
      const bounds = selectionBounds(doc, ids);
      if (!bounds) return still();
      gesture = { kind: "move", selectionBefore: selection, startScreen: screen, startWorld: world, startDoc: doc, ids, clickedId: picked.id, bounds, targets: snapTargets(doc, ids), moved: false, ops: [], drop: null };
    }

    function pointerDownPen(e: PointerEvent, screen: Vec) {
      const { doc, pen, viewport } = editor.getState();
      const world = toWorld(screen);
      const current = pen ?? { points: [], parentId: frameAt(doc, world, new Set())?.id ?? null, cursor: world };
      const first = current.points[0];
      if (first && current.points.length >= 2 && distance(worldToScreen(viewport, first), screen) < PEN_CLOSE_PX) {
        gesture = { kind: "pen-close" };
        return;
      }
      const last = current.points.at(-1);
      const p = e.shiftKey && last ? constrainAngle(last, world, ANGLE_STEP) : world;
      editor.set({ pen: { ...current, points: [...current.points, { x: p.x, y: p.y }], cursor: p } });
      gesture = { kind: "pen-handle", anchor: p, startScreen: screen, penBefore: pen };
    }

    function onPointerDown(e: PointerEvent) {
      if ((e.target as Element).closest("[data-canvas-ignore]")) return;
      const screen = local(e);
      if (e.pointerType === "touch") {
        touches.set(e.pointerId, screen);
        if (touches.size === 2) {
          cancelGesture();
          startPinch();
        }
        if (touches.size >= 2) return;
      }
      const state = editor.getState();
      if (state.textEdit) {
        // Clicking away finishes the edit; the textarea's blur commits it.
        (document.activeElement as HTMLElement | null)?.blur();
        return;
      }
      el.setPointerCapture(e.pointerId);
      if (e.button === 1 || (e.button === 0 && (state.spacePan || state.tool === "hand"))) {
        e.preventDefault();
        gesture = { kind: "pan", startScreen: screen, startViewport: state.viewport };
        return;
      }
      if (e.button !== 0) return;
      const now = performance.now();
      const isDouble = now - lastDown.time < DOUBLE_CLICK_MS && distance(lastDown.at, screen) < 6;
      lastDown = { time: isDouble ? 0 : now, at: screen };
      const world = toWorld(screen);
      switch (state.tool) {
        case "move":
          return pointerDownMove(e, screen, isDouble);
        case "pen":
          return pointerDownPen(e, screen);
        case "text":
          gesture = { kind: "text", world, parentId: frameAt(state.doc, world, new Set())?.id ?? null };
          return;
        case "frame":
        case "rect":
        case "ellipse":
        case "line": {
          const parentId = frameAt(state.doc, world, new Set())?.id ?? null;
          const toParent = worldToParent(editor, parentId);
          const p = transformPoint(toParent, world);
          const node = makeNode(state.tool, { parentId, index: topIndex(state.doc, parentId), name: nextName(state.doc, state.tool), x: p.x, y: p.y, width: 0, height: 0 });
          gesture = { kind: "draw", type: state.tool, startScreen: screen, startWorld: world, toParent, node, startDoc: state.doc, moved: false };
        }
      }
    }

    function hover(screen: Vec) {
      const { tool, doc, selection, viewport, hoverId, pen } = editor.getState();
      if (tool === "pen" && pen) {
        editor.set({ pen: { ...pen, cursor: toWorld(screen) } });
        return;
      }
      const hit = tool === "move" ? hitTest(doc, toWorld(screen), HIT_TOLERANCE_PX / viewport.zoom) : undefined;
      const id = hit ? selectionTarget(doc, hit, selection).id : null;
      if (id !== hoverId) editor.set({ hoverId: id });
    }

    function updateMove(g: Extract<Gesture, { kind: "move" }>, e: PointerEvent, screen: Vec) {
      if (!g.moved && distance(screen, g.startScreen) < DRAG_THRESHOLD_PX) return;
      g.moved = true;
      const world = toWorld(screen);
      let dx = world.x - g.startWorld.x;
      let dy = world.y - g.startWorld.y;
      const lockX = e.shiftKey && Math.abs(dy) > Math.abs(dx);
      const lockY = e.shiftKey && !lockX;
      if (lockX) dx = 0;
      if (lockY) dy = 0;
      // Keep the selection's top-left on whole pixels.
      dx = Math.round(g.bounds.x + dx) - g.bounds.x;
      dy = Math.round(g.bounds.y + dy) - g.bounds.y;
      const snapping = !(e.metaKey || e.ctrlKey);
      const snap = snapping
        ? snapRect({ ...g.bounds, x: g.bounds.x + dx, y: g.bounds.y + dy }, g.targets, threshold(), { x: lockX ? [] : ["start", "center", "end"], y: lockY ? [] : ["start", "center", "end"] })
        : { dx: 0, dy: 0, guides: [] };
      g.ops = moveOps(g.startDoc, g.ids, dx + snap.dx, dy + snap.dy);
      const moved = apply(g.startDoc, g.ops).doc;
      g.drop = frameAt(moved, world, new Set(g.ids))?.id ?? null;
      const changesParent = g.ids.some((id) => owningFrame(moved, id) !== g.drop);
      editor.showPreview({ ...moved, move: { base: g.startDoc, ids: g.ids } }, { guides: snap.guides, dropTargetId: changesParent ? g.drop : null });
    }

    function endMove(g: Extract<Gesture, { kind: "move" }>, e: PointerEvent, screen: Vec) {
      const { selection } = editor.getState();
      if (!g.moved) {
        if (!e.shiftKey && selection.length > 1) editor.select([g.clickedId]);
        editor.cancelPreview();
        return;
      }
      const moved = apply(g.startDoc, g.ops).doc;
      const target = g.drop ? moved.nodes[g.drop] : undefined;
      const isLayout = target?.type === "frame" && target.layoutDirection !== "none";
      // In an auto layout frame its direct children are reordered by the drop; a group's child stays in its group.
      const leaving = g.ids.filter((id) => owningFrame(moved, id) !== g.drop || (isLayout && moved.nodes[id]?.parentId === g.drop));
      const position = isLayout && target ? layoutPosition(moved, target, toWorld(screen), new Set(g.ids)) : undefined;
      editor.commit([...changesOnly(g.startDoc, g.ops), ...(leaving.length ? reparentOps(moved, leaving, g.drop, position) : [])]);
    }

    function updateResize(g: Extract<Gesture, { kind: "resize" }>, e: PointerEvent, world: Vec) {
      const f = g.frame;
      const origin = transformPoint(f.matrix, { x: 0, y: 0 });
      const local = transformPoint(invert(f.matrix), world);
      // Unrotated boxes resize to whole pixels.
      const p = f.aligned ? { x: Math.round(origin.x + local.x) - origin.x, y: Math.round(origin.y + local.y) - origin.y } : local;
      const box = resizeBox(g.handle, f.width, f.height, p, e.shiftKey);
      let guides: Guide[] = [];
      if (f.aligned && !e.shiftKey && !(e.metaKey || e.ctrlKey)) {
        const h = HANDLES[g.handle];
        const n = normalizeRect(box);
        const edge = (side: number, size: number): Anchor[] => (side === 0.5 ? [] : [(side === 0) === size >= 0 ? "start" : "end"]);
        const snap = snapRect({ ...n, x: origin.x + n.x, y: origin.y + n.y }, g.targets, threshold(), { x: edge(h.x, box.width), y: edge(h.y, box.height) });
        if (h.x === 0) {
          box.x += snap.dx;
          box.width -= snap.dx;
        } else if (h.x === 1) box.width += snap.dx;
        if (h.y === 0) {
          box.y += snap.dy;
          box.height -= snap.dy;
        } else if (h.y === 1) box.height += snap.dy;
        guides = snap.guides;
      }
      const n = normalizeRect(box);
      g.ops = f.node
        ? resizeOps(g.startDoc, f.node, box)
        : scaleOps(g.startDoc, g.ids, { x: origin.x, y: origin.y, width: f.width, height: f.height }, { ...n, x: origin.x + n.x, y: origin.y + n.y });
      editor.showPreview(transact(g.startDoc, g.ops).doc, { guides });
    }

    function updateLineEnd(g: Extract<Gesture, { kind: "line-end" }>, e: PointerEvent, world: Vec) {
      const fixedWorld = transformPoint(worldMatrix(g.startDoc, g.node), g.end === "end" ? { x: 0, y: 0 } : { x: g.node.width, y: 0 });
      const moving = e.shiftKey ? constrainAngle(fixedWorld, world, ANGLE_STEP) : world;
      const toParent = invert(parentMatrix(g.startDoc, g.node));
      const a = transformPoint(toParent, fixedWorld);
      const b = transformPoint(toParent, moving);
      g.ops = [{ type: "set", id: g.node.id, props: g.end === "end" ? lineBetween(a, b) : lineBetween(b, a) }];
      editor.showPreview(transact(g.startDoc, g.ops).doc);
    }

    function updateRotate(g: Extract<Gesture, { kind: "rotate" }>, e: PointerEvent, world: Vec) {
      let delta = degrees({ x: world.x - g.pivot.x, y: world.y - g.pivot.y }) - g.startAngle;
      if (e.shiftKey) delta = snapAngle(g.baseRotation + delta, ROTATE_STEP) - g.baseRotation;
      g.ops = rotateOps(g.startDoc, g.ids, delta, g.pivot);
      editor.showPreview(transact(g.startDoc, g.ops).doc);
    }

    function drawnNode(g: Extract<Gesture, { kind: "draw" }>, e: { shiftKey: boolean }, world: Vec): SceneNode {
      const pixel = (v: Vec) => ({ x: Math.round(v.x), y: Math.round(v.y) });
      const a = pixel(transformPoint(g.toParent, g.startWorld));
      let b = pixel(transformPoint(g.toParent, world));
      if (!g.moved) b = g.type === "line" ? { x: a.x + CLICK_SIZE, y: a.y } : { x: a.x + CLICK_SIZE, y: a.y + CLICK_SIZE };
      if (g.type === "line") return { ...g.node, ...lineBetween(a, e.shiftKey ? constrainAngle(a, b, ANGLE_STEP) : b) };
      if (e.shiftKey) {
        const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        b = { x: a.x + Math.sign(b.x - a.x || 1) * d, y: a.y + Math.sign(b.y - a.y || 1) * d };
      }
      return { ...g.node, ...normalizeRect({ x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y }) };
    }

    function onPointerMove(e: PointerEvent) {
      const screen = local(e);
      if (e.pointerType === "touch" && touches.has(e.pointerId)) touches.set(e.pointerId, screen);
      const g = gesture;
      if (!g) {
        if (e.pointerType !== "touch") hover(screen);
        return;
      }
      const world = toWorld(screen);
      switch (g.kind) {
        case "pan":
          editor.setViewport({ ...g.startViewport, x: g.startViewport.x + screen.x - g.startScreen.x, y: g.startViewport.y + screen.y - g.startScreen.y });
          return;
        case "pinch": {
          const [a, b] = [...touches.values()] as [Vec, Vec];
          if (!a || !b) return;
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const shifted = { ...g.startViewport, x: g.startViewport.x + mid.x - g.startMid.x, y: g.startViewport.y + mid.y - g.startMid.y };
          editor.setViewport(zoomAround(shifted, mid, (g.startViewport.zoom * distance(a, b)) / Math.max(1, g.startDistance)));
          return;
        }
        case "marquee": {
          const rect = normalizeRect({ x: g.startWorld.x, y: g.startWorld.y, width: world.x - g.startWorld.x, height: world.y - g.startWorld.y });
          const picked = marqueeSelect(editor.getState().doc, rect);
          editor.set({ marquee: rect, selection: [...new Set([...g.base, ...picked])] });
          return;
        }
        case "move":
          return updateMove(g, e, screen);
        case "resize":
          return updateResize(g, e, world);
        case "line-end":
          return updateLineEnd(g, e, world);
        case "rotate":
          return updateRotate(g, e, world);
        case "draw":
          if (!g.moved && distance(screen, g.startScreen) < DRAG_THRESHOLD_PX) return;
          g.moved = true;
          g.node = drawnNode(g, e, world);
          editor.showPreview(transact(g.startDoc, [{ type: "create", node: g.node }]).doc);
          return;
        case "pen-handle": {
          const pen = editor.getState().pen;
          if (!pen || distance(screen, g.startScreen) < DRAG_THRESHOLD_PX) return;
          const last = pen.points.at(-1);
          if (!last) return;
          const out = world;
          const handleIn = { x: 2 * g.anchor.x - world.x, y: 2 * g.anchor.y - world.y };
          editor.set({ pen: { ...pen, points: [...pen.points.slice(0, -1), { ...last, in: handleIn, out }], cursor: world } });
          return;
        }
        case "text":
          return;
      }
    }

    function onPointerUp(e: PointerEvent) {
      const screen = local(e);
      if (e.pointerType === "touch") {
        touches.delete(e.pointerId);
        if (gesture?.kind === "pinch") {
          if (touches.size < 2) gesture = null;
          return;
        }
      }
      const g = gesture;
      gesture = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (!g) return;
      switch (g.kind) {
        case "marquee":
          editor.set({ marquee: null });
          return;
        case "move":
          return endMove(g, e, screen);
        case "resize":
        case "line-end":
        case "rotate":
          // Only what the gesture changed from where it began: a prop it didn't (the height, for a width drag) may
          // have been changed by someone else meanwhile, and sent as it was it would undo that.
          editor.commit(changesOnly(g.startDoc, g.ops));
          return;
        case "draw": {
          const node = g.moved ? g.node : drawnNode(g, e, toWorld(screen));
          editor.commit([{ type: "create", node }], [node.id]);
          editor.setTool("move");
          return;
        }
        case "text":
          startTextEdit(editor, newTextNode(editor, g.world, g.parentId), true);
          return;
        case "pen-close":
          return finishPen(editor, true);
        case "select": {
          const text = g.opens ? editor.getState().doc.nodes[g.opens] : undefined;
          if (text?.type === "text") startTextEdit(editor, text, false);
          return;
        }
        case "pen-handle":
        case "pan":
          return;
      }
    }

    function onPointerCancel(e: PointerEvent) {
      touches.delete(e.pointerId);
      cancelGesture();
    }

    function onPointerLeave() {
      if (!gesture && editor.getState().hoverId) editor.set({ hoverId: null });
    }

    function onWheel(e: WheelEvent) {
      e.preventDefault();
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const v = editor.getState().viewport;
      if (e.ctrlKey || e.metaKey) {
        const dy = Math.max(-50, Math.min(50, e.deltaY * scale));
        editor.setViewport(zoomAround(v, local(e), v.zoom * Math.exp(-dy * WHEEL_ZOOM_SPEED)));
        return;
      }
      editor.setViewport({ ...v, x: v.x - e.deltaX * scale, y: v.y - e.deltaY * scale });
    }

    // Safari reports trackpad pinches as gesture events instead of ctrl+wheel. On a touch screen it sends them too,
    // alongside the two touch pointers that already pinch, so those are left to the pointers.
    function onGestureStart(e: Event) {
      e.preventDefault();
      gestureStartZoom = editor.getState().viewport.zoom;
    }
    function onGestureChange(e: Event) {
      e.preventDefault();
      if (touches.size > 1) return;
      const ge = e as GestureEvent;
      editor.setViewport(zoomAround(editor.getState().viewport, local(ge), gestureStartZoom * ge.scale));
    }

    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointermove", onPointerMove);
    el.addEventListener("pointerup", onPointerUp);
    el.addEventListener("pointercancel", onPointerCancel);
    el.addEventListener("pointerleave", onPointerLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointermove", onPointerMove);
      el.removeEventListener("pointerup", onPointerUp);
      el.removeEventListener("pointercancel", onPointerCancel);
      el.removeEventListener("pointerleave", onPointerLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [editor, ref]);
}
