import { apply, changesOnly } from "../../../shared/model/apply";
import { constrainAngle, invert, lineBetween, parentMatrix, rectCenter, snapAngle, transformPoint, worldBounds, worldMatrix } from "../../../shared/model/geometry";
import { transact } from "../../../shared/model/transact";
import { ancestorsOf, childrenOf } from "../../../shared/model/tree";
import type { Doc, SceneNode, Vec } from "../../../shared/model/types";
import { reparentOps } from "../../model/hierarchy-ops";
import { frameAt, hitTest, marqueeSelect, selectionTarget } from "../../model/hit";
import { moveOps } from "../../model/layout-ops";
import { snapRect, snapTargets, type Anchor, type Guide } from "../../model/snapping";
import { resizeOps, rotateOps, scaleOps } from "../../model/transform-ops";
import { selectionBounds } from "../../state/actions";
import type { Editor } from "../../state/editor";
import { HANDLES, normalizeRect, resizeBox, selectionFrame, unlockedIds, type HandleId } from "../handles";
import { ANGLE_STEP, degrees, distance, DRAG_THRESHOLD_PX, HIT_TOLERANCE_PX, ROTATE_STEP, snapThreshold, toWorld, type Gesture } from "./types";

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

function startHandleGesture(editor: Editor, handleEl: SVGElement, world: Vec): Gesture | null {
  const { doc, selection } = editor.getState();
  const frame = selectionFrame(doc, selection);
  if (!frame) return null;
  const ids = unlockedIds(doc, selection);
  const kind = handleEl.dataset.kind;
  if (kind === "rotate") {
    const pivot = transformPoint(frame.matrix, { x: frame.width / 2, y: frame.height / 2 });
    return { kind: "rotate", pivot, startAngle: degrees({ x: world.x - pivot.x, y: world.y - pivot.y }), baseRotation: frame.node?.rotation ?? 0, ids, startDoc: doc, ops: [] };
  }
  if (kind === "line" && frame.node?.type === "line") {
    return { kind: "line-end", end: handleEl.dataset.handle === "w" ? "start" : "end", node: frame.node, startDoc: doc, ops: [] };
  }
  return { kind: "resize", handle: handleEl.dataset.handle as HandleId, frame, ids, startDoc: doc, targets: snapTargets(doc, ids), ops: [] };
}

export function pointerDownMove(editor: Editor, e: PointerEvent, screen: Vec, isDouble: boolean): Gesture | null {
  const target = e.target as Element;
  const world = toWorld(editor, screen);
  const handleEl = target.closest<SVGElement>("[data-handle]");
  if (handleEl) return startHandleGesture(editor, handleEl, world);
  const { doc, selection, viewport } = editor.getState();
  const labelId = target.closest<SVGElement>("[data-frame-label]")?.dataset.frameLabel;
  const hit = labelId ? doc.nodes[labelId] : hitTest(doc, world, HIT_TOLERANCE_PX / viewport.zoom);
  if (!hit) {
    if (!e.shiftKey) editor.select([]);
    return { kind: "marquee", startWorld: world, base: e.shiftKey ? selection : [], selectionBefore: selection };
  }
  const picked = selectionTarget(doc, hit, selection, isDouble);
  // Every path below leaves a gesture holding the selection as it was, so a pinch can put it back.
  const still = (opens?: string): Gesture => ({ kind: "select", selectionBefore: selection, opens });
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
  const ids = unlockedIds(doc, next);
  const bounds = selectionBounds(doc, ids);
  if (!bounds) return still();
  return { kind: "move", selectionBefore: selection, startScreen: screen, startWorld: world, startDoc: doc, ids, clickedId: picked.id, bounds, targets: snapTargets(doc, ids), moved: false, ops: [], drop: null };
}

export function updateHover(editor: Editor, screen: Vec) {
  const { tool, doc, selection, viewport, hoverId, pen } = editor.getState();
  if (tool === "pen" && pen) {
    editor.set({ pen: { ...pen, cursor: toWorld(editor, screen) } });
    return;
  }
  const hit = tool === "move" ? hitTest(doc, toWorld(editor, screen), HIT_TOLERANCE_PX / viewport.zoom) : undefined;
  const id = hit ? selectionTarget(doc, hit, selection).id : null;
  if (id !== hoverId) editor.set({ hoverId: id });
}

export function updateMarquee(editor: Editor, g: Extract<Gesture, { kind: "marquee" }>, world: Vec) {
  const rect = normalizeRect({ x: g.startWorld.x, y: g.startWorld.y, width: world.x - g.startWorld.x, height: world.y - g.startWorld.y });
  const picked = marqueeSelect(editor.getState().doc, rect);
  editor.set({ marquee: rect, selection: [...new Set([...g.base, ...picked])] });
}

export function updateMove(editor: Editor, g: Extract<Gesture, { kind: "move" }>, e: PointerEvent, screen: Vec) {
  if (!g.moved && distance(screen, g.startScreen) < DRAG_THRESHOLD_PX) return;
  g.moved = true;
  const world = toWorld(editor, screen);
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
    ? snapRect({ ...g.bounds, x: g.bounds.x + dx, y: g.bounds.y + dy }, g.targets, snapThreshold(editor), { x: lockX ? [] : ["start", "center", "end"], y: lockY ? [] : ["start", "center", "end"] })
    : { dx: 0, dy: 0, guides: [] };
  g.ops = moveOps(g.startDoc, g.ids, dx + snap.dx, dy + snap.dy);
  const moved = apply(g.startDoc, g.ops).doc;
  g.drop = frameAt(moved, world, new Set(g.ids))?.id ?? null;
  const changesParent = g.ids.some((id) => owningFrame(moved, id) !== g.drop);
  editor.showPreview({ ...moved, base: g.startDoc }, { guides: snap.guides, dropTargetId: changesParent ? g.drop : null });
}

export function endMove(editor: Editor, g: Extract<Gesture, { kind: "move" }>, e: PointerEvent, screen: Vec) {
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
  const position = isLayout && target ? layoutPosition(moved, target, toWorld(editor, screen), new Set(g.ids)) : undefined;
  // The placement in the new frame already includes the drag. Send it as one move from where the drag started.
  const drop = leaving.length ? reparentOps(moved, leaving, g.drop, position) : [];
  const placed = new Set(drop.flatMap((op) => op.type === "set" && op.props.parentId !== undefined ? [op.id] : []));
  editor.commit(changesOnly(g.startDoc, [...g.ops.filter((op) => op.type !== "set" || !placed.has(op.id)), ...drop]));
}

export function updateResize(editor: Editor, g: Extract<Gesture, { kind: "resize" }>, e: PointerEvent, world: Vec) {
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
    const snap = snapRect({ ...n, x: origin.x + n.x, y: origin.y + n.y }, g.targets, snapThreshold(editor), { x: edge(h.x, box.width), y: edge(h.y, box.height) });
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
  editor.showPreview({ ...transact(g.startDoc, g.ops).doc, base: g.startDoc }, { guides });
}

export function updateLineEnd(editor: Editor, g: Extract<Gesture, { kind: "line-end" }>, e: PointerEvent, world: Vec) {
  const fixedWorld = transformPoint(worldMatrix(g.startDoc, g.node), g.end === "end" ? { x: 0, y: 0 } : { x: g.node.width, y: 0 });
  const moving = e.shiftKey ? constrainAngle(fixedWorld, world, ANGLE_STEP) : world;
  const toParent = invert(parentMatrix(g.startDoc, g.node));
  const a = transformPoint(toParent, fixedWorld);
  const b = transformPoint(toParent, moving);
  g.ops = [{ type: "set", id: g.node.id, props: g.end === "end" ? lineBetween(a, b) : lineBetween(b, a) }];
  editor.showPreview({ ...transact(g.startDoc, g.ops).doc, base: g.startDoc });
}

export function updateRotate(editor: Editor, g: Extract<Gesture, { kind: "rotate" }>, e: PointerEvent, world: Vec) {
  let delta = degrees({ x: world.x - g.pivot.x, y: world.y - g.pivot.y }) - g.startAngle;
  if (e.shiftKey) delta = snapAngle(g.baseRotation + delta, ROTATE_STEP) - g.baseRotation;
  g.ops = rotateOps(g.startDoc, g.ids, delta, g.pivot);
  editor.showPreview({ ...transact(g.startDoc, g.ops).doc, base: g.startDoc });
}

export function endTransform(editor: Editor, g: Extract<Gesture, { kind: "resize" | "line-end" | "rotate" }>) {
  // Compare with the start of the gesture, even if a newer state arrived during the drag.
  editor.commit(changesOnly(g.startDoc, g.ops));
}
