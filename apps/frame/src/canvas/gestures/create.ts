import { constrainAngle, lineBetween, transformPoint } from "../../../shared/model/geometry";
import { makeNode, nextName } from "../../../shared/model/nodes";
import { transact } from "../../../shared/model/transact";
import { topIndex } from "../../../shared/model/tree";
import type { SceneNode } from "../../../shared/model/types";
import { frameAt } from "../../model/hit";
import { worldToScreen, type Vec } from "../../../../shared/viewport";
import type { Editor } from "../../state/editor";
import { normalizeRect } from "../handles";
import { newLayer, newTextNode, placeOf, startTextEdit, worldToParent } from "../tools";
import { ANGLE_STEP, CLICK_SIZE, distance, DRAG_THRESHOLD_PX, PEN_CLOSE_PX, toWorld, type DrawType, type Gesture } from "./types";

export function startDrawGesture(editor: Editor, type: DrawType, screen: Vec, world: Vec): Extract<Gesture, { kind: "draw" }> {
  const { doc } = editor.getState();
  const parentId = frameAt(doc, world, new Set())?.id ?? null;
  const toParent = worldToParent(editor, parentId);
  const p = transformPoint(toParent, world);
  const node = makeNode(type, { parentId, index: topIndex(doc, parentId), name: nextName(doc, type), x: p.x, y: p.y, width: 0, height: 0 });
  return { kind: "draw", type, startScreen: screen, startWorld: world, toParent, node, startDoc: doc, moved: false };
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

export function updateDraw(editor: Editor, g: Extract<Gesture, { kind: "draw" }>, e: PointerEvent, screen: Vec, world: Vec) {
  if (!g.moved && distance(screen, g.startScreen) < DRAG_THRESHOLD_PX) return;
  g.moved = true;
  g.node = drawnNode(g, e, world);
  editor.showPreview(transact(g.startDoc, [{ type: "create", node: g.node }]).doc);
}

export function endDraw(editor: Editor, g: Extract<Gesture, { kind: "draw" }>, e: PointerEvent, screen: Vec) {
  const drawn = g.moved ? g.node : drawnNode(g, e, toWorld(editor, screen));
  const node = newLayer(editor.getState().doc, { node: drawn, place: placeOf(g.startDoc, drawn) });
  editor.commit([{ type: "create", node }], [node.id]);
  editor.setTool("move");
}

export function pointerDownPen(editor: Editor, e: PointerEvent, screen: Vec): Gesture {
  const { doc, pen, viewport } = editor.getState();
  const world = toWorld(editor, screen);
  const current = pen?.points.length ? pen : { points: [], parentId: frameAt(doc, world, new Set())?.id ?? null, cursor: world };
  const first = current.points[0];
  if (first && current.points.length >= 2 && distance(worldToScreen(viewport, first), screen) < PEN_CLOSE_PX) {
    return { kind: "pen-close" };
  }
  const last = current.points.at(-1);
  const p = e.shiftKey && last ? constrainAngle(last, world, ANGLE_STEP) : world;
  editor.set({ pen: { ...current, redo: [], points: [...current.points, { x: p.x, y: p.y }], cursor: p } });
  return { kind: "pen-handle", anchor: p, startScreen: screen, penBefore: pen };
}

export function updatePenHandle(editor: Editor, g: Extract<Gesture, { kind: "pen-handle" }>, screen: Vec, world: Vec) {
  const pen = editor.getState().pen;
  if (!pen || distance(screen, g.startScreen) < DRAG_THRESHOLD_PX) return;
  const last = pen.points.at(-1);
  if (!last) return;
  const out = world;
  const handleIn = { x: 2 * g.anchor.x - world.x, y: 2 * g.anchor.y - world.y };
  editor.set({ pen: { ...pen, points: [...pen.points.slice(0, -1), { ...last, in: handleIn, out }], cursor: world } });
}

export function startTextGesture(editor: Editor, world: Vec): Extract<Gesture, { kind: "text" }> {
  return { kind: "text", world, parentId: frameAt(editor.getState().doc, world, new Set())?.id ?? null };
}

export function endText(editor: Editor, g: Extract<Gesture, { kind: "text" }>) {
  startTextEdit(editor, newTextNode(editor, g.world, g.parentId), true);
}
