import { unionRects, worldBounds } from "../../shared/model/geometry";
import { parseClipboard } from "../../shared/model/serialize";
import { childrenOf, subtree } from "../../shared/model/tree";
import type { Doc, SceneNode } from "../../shared/model/types";
import { copyNodes, duplicateOps, pasteOps } from "../model/clipboard-ops";
import { deleteOps, groupOps, reorderOps, ungroupOps } from "../model/hierarchy-ops";
import { alignOps, distributeOps, moveOps, type AlignMode } from "../model/layout-ops";
import { fitRect, zoomAround, type Rect } from "../../../shared/viewport";
import type { Editor } from "./editor";

/** Offset for Cmd+D copies, in world units. */
const DUPLICATE_OFFSET = 10;
export const NUDGE = 1;
export const NUDGE_SHIFT = 10;
/** Screen padding around content for zoom to fit / selection. */
const FIT_PADDING = 64;
/** Fitting never zooms in past this, so a lone small shape doesn't fill the screen. */
const FIT_MAX_ZOOM = 4;

export function selectionBounds(doc: Doc, ids: readonly string[]): Rect | undefined {
  return unionRects(ids.flatMap((id) => (doc.nodes[id] ? [worldBounds(doc, doc.nodes[id] as SceneNode)] : [])));
}

export function deleteSelection(editor: Editor) {
  const { doc, selection } = editor.getState();
  editor.commit(deleteOps(doc, selection), []);
}

export function duplicateSelection(editor: Editor) {
  const { doc, selection } = editor.getState();
  const { ops, newIds } = duplicateOps(doc, selection, DUPLICATE_OFFSET, DUPLICATE_OFFSET);
  editor.commit(ops, newIds);
}

export function groupSelection(editor: Editor) {
  const { doc, selection } = editor.getState();
  const result = groupOps(doc, selection);
  if (result) editor.commit(result.ops, [result.groupId]);
}

export function ungroupSelection(editor: Editor) {
  const { doc, selection } = editor.getState();
  const { ops, childIds } = ungroupOps(doc, selection);
  if (ops.length) editor.commit(ops, [...selection.filter((id) => doc.nodes[id]?.type !== "group"), ...childIds]);
}

export function reorderSelection(editor: Editor, direction: "forward" | "backward") {
  const { doc, selection } = editor.getState();
  editor.commit(reorderOps(doc, selection, direction));
}

export function nudgeSelection(editor: Editor, dx: number, dy: number) {
  const { doc, selection } = editor.getState();
  editor.commit(moveOps(doc, selection, dx, dy));
}

export function alignSelection(editor: Editor, mode: AlignMode) {
  const { doc, selection } = editor.getState();
  editor.commit(alignOps(doc, selection, mode));
}

export function distributeSelection(editor: Editor, axis: "horizontal" | "vertical") {
  const { doc, selection } = editor.getState();
  editor.commit(distributeOps(doc, selection, axis));
}

/** Selects the siblings of the current selection (everything at the top level when nothing is selected). */
export function selectAll(editor: Editor) {
  const { doc, selection } = editor.getState();
  const parentId = doc.nodes[selection[0] ?? ""]?.parentId ?? null;
  editor.select(childrenOf(doc, parentId).filter((n) => n.visible && !n.locked).map((n) => n.id));
}

export function copySelection(editor: Editor): { layers: string; words: string } | undefined {
  const { doc, selection } = editor.getState();
  const clip = copyNodes(doc, selection);
  if (!clip) return;
  const byId = new Map(clip.nodes.map((n) => [n.id, n]));
  const shows = (n: (typeof clip.nodes)[number]): boolean => n.visible && (!n.parentId || shows(byId.get(n.parentId)!));
  const words = clip.nodes.flatMap((n) => (n.type === "text" && shows(n) ? [n.content] : [])).join("\n");
  return { layers: JSON.stringify(clip), words };
}

/** A copy's layers on the clipboard, beside the words they show, which are its text for other apps. */
export const COPIED = "application/x-alto-frame";

/** Pastes clipboard text written by `copySelection`. Returns false for anything else. */
export function pasteText(editor: Editor, text: string): boolean {
  const clip = parseClipboard(text);
  if (!clip) return false;
  const { ops, newIds } = pasteOps(editor.getState().doc, clip);
  editor.commit(ops, newIds);
  return true;
}

/** Zooms by `factor` around the canvas center. */
export function zoomBy(editor: Editor, factor: number) {
  const { viewport, canvasSize } = editor.getState();
  editor.setViewport(zoomAround(viewport, { x: canvasSize.width / 2, y: canvasSize.height / 2 }, viewport.zoom * factor));
}

export function zoomTo(editor: Editor, zoom: number) {
  zoomBy(editor, zoom / editor.getState().viewport.zoom);
}

/** The layers that show under `parentId`. A group's box takes in its hidden layers too, so one with any gives its shown ones instead. */
function shownIds(doc: Doc, parentId: string | null): string[] {
  return childrenOf(doc, parentId).flatMap((n) => {
    if (!n.visible) return [];
    return n.type === "group" && subtree(doc, n.id).some((c) => !c.visible) ? shownIds(doc, n.id) : [n.id];
  });
}

/** Shift+1: everything that shows. Shift+2: the selection (falls back to that). */
export function zoomToFit(editor: Editor, onlySelection: boolean) {
  const { doc, selection, canvasSize } = editor.getState();
  const ids = onlySelection && selection.length ? selection : shownIds(doc, null);
  const bounds = selectionBounds(doc, ids);
  if (!bounds || !canvasSize.width) return;
  editor.setViewport(fitRect(bounds, canvasSize, FIT_PADDING, FIT_MAX_ZOOM));
}
