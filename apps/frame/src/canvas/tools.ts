import { ancestorsOf, boundsOfPoints, invert, IDENTITY, makeNode, newId, nextName, placementIn, samplePath, topIndex, transformPoint, worldMatrix, type Matrix, type PathPoint, type SceneNode, type TextNode, type Vec } from "../model";
import type { Editor, Tool } from "../state/editor";
import { measureText } from "./measure";

/** Maps world coordinates into the coordinates of `parentId`'s children. */
export function worldToParent(editor: Editor, parentId: string | null): Matrix {
  const doc = editor.getState().doc;
  const parent = parentId ? doc.nodes[parentId] : undefined;
  return parent ? invert(worldMatrix(doc, parent)) : IDENTITY;
}

/** Turns the pen's points into a path node (needs two points), then goes back to the move tool. */
export function finishPen(editor: Editor, closed: boolean) {
  const { pen, doc } = editor.getState();
  editor.set({ pen: null, tool: "move" });
  if (!pen || pen.points.length < 2) return;
  const m = worldToParent(editor, pen.parentId);
  const map = (v: Vec) => transformPoint(m, v);
  const local: PathPoint[] = pen.points.map((p) => ({ ...map(p), ...(p.in ? { in: map(p.in) } : {}), ...(p.out ? { out: map(p.out) } : {}) }));
  const b = boundsOfPoints(samplePath(local, closed));
  const shift = (v: Vec): Vec => ({ x: v.x - b.x, y: v.y - b.y });
  const points = local.map((p) => ({ ...shift(p), ...(p.in ? { in: shift(p.in) } : {}), ...(p.out ? { out: shift(p.out) } : {}) }));
  const node = makeNode("path", { parentId: pen.parentId, index: topIndex(doc, pen.parentId), name: nextName(doc, "path"), ...b });
  editor.commit([{ type: "create", node: { ...node, points, closed } as SceneNode }], [node.id]);
}

export function selectTool(editor: Editor, tool: Tool) {
  if (editor.getState().pen) finishPen(editor, false);
  // The toolbar's buttons keep the focus (useKeyboard cancels their mousedown), so the text box is blurred here: its
  // onBlur commits what was typed, which the editor's state doesn't hold yet.
  if (editor.getState().textEdit) (document.activeElement as HTMLElement | null)?.blur();
  commitTextEdit(editor);
  editor.setTool(tool);
}

/** Starts editing a text node; a new one (not yet in the document) is created when the edit commits. */
export function startTextEdit(editor: Editor, node: TextNode, isNew: boolean) {
  const { doc } = editor.getState();
  const place = isNew ? undefined : { world: worldMatrix(doc, node), ancestors: ancestorsOf(doc, node.id).map((a) => a.id) };
  editor.set({ textEdit: { node, isNew, place }, selection: isNew ? [] : [node.id] });
}

/** A new text node at a world point, inside the frame there. */
export function newTextNode(editor: Editor, world: Vec, parentId: string | null): TextNode {
  const doc = editor.getState().doc;
  const p = transformPoint(worldToParent(editor, parentId), world);
  const node = makeNode("text", { parentId, index: topIndex(doc, parentId), name: nextName(doc, "text"), x: p.x, y: p.y, width: 0, height: 0 });
  return node as TextNode;
}

/**
 * Saves the text being edited (sized to fit), or removes it when emptied. Sized by the layer as it is now: someone else
 * may have changed its font while this was typed. A layer someone else deleted meanwhile comes back as a new one with
 * the text, and the page says so: what was typed isn't lost.
 */
export function commitTextEdit(editor: Editor, content?: string) {
  const { textEdit, doc } = editor.getState();
  if (!textEdit) return;
  editor.set({ textEdit: null });
  const text = content ?? textEdit.node.content;
  const { isNew } = textEdit;
  const current = doc.nodes[textEdit.node.id] as TextNode | undefined;
  if (!isNew && !current) {
    if (!text.trim() || text === textEdit.node.content) return;
    // In its own frame where it was in it, even if the frame moved; that frame gone with it, where it was on screen, in
    // the nearest of its frames still there.
    const own = textEdit.node.parentId;
    const parentId = own !== null && doc.nodes[own] ? own : (textEdit.place?.ancestors.find((id) => doc.nodes[id]) ?? null);
    const at = parentId !== own && textEdit.place ? placementIn(doc, textEdit.node, parentId, textEdit.place.world) : {};
    const node = { ...textEdit.node, ...at, id: newId(), parentId, index: topIndex(doc, parentId), content: text, ...measureText({ ...textEdit.node, content: text }) };
    editor.commit([{ type: "create", node }], [node.id]);
    editor.set({ notice: "Someone else deleted that text layer while you wrote in it. Your text is kept as a new layer." });
    return;
  }
  const node = isNew ? textEdit.node : (current as TextNode);
  const size = measureText({ ...node, content: text });
  if (isNew) {
    if (text.trim()) editor.commit([{ type: "create", node: { ...node, content: text, name: text.slice(0, 40), ...size } }], [node.id]);
    editor.setTool("move");
    return;
  }
  if (!text.trim()) {
    editor.commit([{ type: "delete", id: node.id }], []);
    return;
  }
  if (text !== textEdit.node.content) editor.commit([{ type: "set", id: node.id, props: { content: text, ...size } }]);
}
