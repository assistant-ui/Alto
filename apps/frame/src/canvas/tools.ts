import { boundsOfPoints, invert, IDENTITY, makeNode, nextName, samplePath, topIndex, transformPoint, worldMatrix, type Matrix, type PathPoint, type SceneNode, type TextNode, type Vec } from "../model";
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
  commitTextEdit(editor);
  editor.setTool(tool);
}

/** Starts editing a text node; a new one (not yet in the document) is created when the edit commits. */
export function startTextEdit(editor: Editor, node: TextNode, isNew: boolean) {
  editor.set({ textEdit: { node, isNew }, selection: isNew ? [] : [node.id] });
}

/** A new text node at a world point, inside the frame there. */
export function newTextNode(editor: Editor, world: Vec, parentId: string | null): TextNode {
  const doc = editor.getState().doc;
  const p = transformPoint(worldToParent(editor, parentId), world);
  const node = makeNode("text", { parentId, index: topIndex(doc, parentId), name: nextName(doc, "text"), x: p.x, y: p.y, width: 0, height: 0 });
  return node as TextNode;
}

/** Saves the text being edited (sized to fit), or removes it when emptied. */
export function commitTextEdit(editor: Editor, content?: string) {
  const { textEdit } = editor.getState();
  if (!textEdit) return;
  editor.set({ textEdit: null });
  const text = content ?? textEdit.node.content;
  const { node, isNew } = textEdit;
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
  if (text !== node.content) editor.commit([{ type: "set", id: node.id, props: { content: text, ...size } }]);
}
