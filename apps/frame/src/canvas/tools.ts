import { cut } from "../../../../packages/protocol/src/cut";
import { lay } from "alto-ui/lay";
import { boundsOfPoints, IDENTITY, invert, samplePath, transformPoint, worldMatrix, type Matrix } from "../../shared/model/geometry";
import { newId } from "../../shared/model/id";
import { makeNode, nextName } from "../../shared/model/nodes";
import { MAX_TEXT } from "../../shared/model/serialize";
import { ancestorsOf, topIndex } from "../../shared/model/tree";
import type { Doc, PathPoint, SceneNode, TextNode, Vec } from "../../shared/model/types";
import { screenToWorld } from "../../../shared/viewport";
import { placementIn } from "../model/hierarchy-ops";
import { frameAt } from "../model/hit";
import type { Editor, Tool } from "../state/editor";
import { measureText, measureWith } from "./measure";

/** Words from anywhere else, pasted on the canvas: a text in the middle of what is in sight, or a word on why not. */
export function pasteWords(editor: Editor, text: string) {
  const { viewport, canvasSize } = editor.getState();
  if (text.length > MAX_TEXT) return editor.set({ notice: `That's ${text.length.toLocaleString("en-US")} characters, and a text holds ${MAX_TEXT.toLocaleString("en-US")}, so nothing was pasted. Paste it in parts.` });
  const words = text.replace(/\r\n?/g, "\n");
  const node = newTextNode(editor, screenToWorld(viewport, { x: canvasSize.width / 2, y: canvasSize.height / 2 }), null);
  const { width, height } = measureText({ ...node, content: words });
  editor.commit([{ type: "create", node: { ...node, content: words, name: cut(words, NAME_CHARS) || node.name, x: node.x - width / 2, y: node.y - height / 2, width, height } }], [node.id]);
}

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
  // Someone else may have deleted its frame meanwhile.
  const parentId = pen.parentId && !doc.nodes[pen.parentId] ? (frameAt(doc, pen.points[0]!, new Set())?.id ?? null) : pen.parentId;
  const m = worldToParent(editor, parentId);
  const map = (v: Vec) => transformPoint(m, v);
  const local: PathPoint[] = pen.points.map((p) => ({ ...map(p), ...(p.in ? { in: map(p.in) } : {}), ...(p.out ? { out: map(p.out) } : {}) }));
  const b = boundsOfPoints(samplePath(local, closed));
  const shift = (v: Vec): Vec => ({ x: v.x - b.x, y: v.y - b.y });
  const points = local.map((p) => ({ ...shift(p), ...(p.in ? { in: shift(p.in) } : {}), ...(p.out ? { out: shift(p.out) } : {}) }));
  const node = makeNode("path", { parentId, index: topIndex(doc, parentId), name: nextName(doc, "path"), ...b });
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

/** A new layer goes by its first words, till they stand: saved while it is written, its name grows with them. */
const NAME_CHARS = 40;
const namedBy = ({ made, node: was }: { made: boolean; node: TextNode }, now: TextNode, text: string) => (made && now.name === cut(was.content, NAME_CHARS) ? { name: cut(text, NAME_CHARS) } : {});
type Written = NonNullable<ReturnType<Editor["getState"]>["textEdit"]>;
/** Where a layer is on screen, in `doc` or as it would be there, and its frames from the nearest out. */
export const placeOf = (all: Doc, node: SceneNode) => {
  const doc = { ...all, nodes: { ...all.nodes, [node.id]: node } };
  return { world: worldMatrix(doc, node), ancestors: ancestorsOf(doc, node.id).map((a) => a.id) };
};

const adrift = (doc: Doc, { parentId }: SceneNode) => parentId !== null && !doc.nodes[parentId];
/** The new layer being written or drawn, as it would go in `doc` now: its frame may be deleted meanwhile, and be back later. */
export const newLayer = <T extends SceneNode>(doc: Doc, edit: { node: T; place?: Written["place"] }) => (adrift(doc, edit.node) ? housed(doc, edit) : edit.node);

/** Starts editing a text node; a new one (not yet in the document) is created when the edit commits. A viewer can select a text without opening it. */
export function startTextEdit(editor: Editor, node: TextNode, isNew: boolean) {
  const { doc, readOnly } = editor.getState();
  editor.set({ textEdit: readOnly ? null : { node, isNew, from: node.content, made: isNew, goes: { text: node.content }, place: placeOf(doc, node) }, selection: isNew ? [] : [node.id] });
}

/** A new text node at a world point, inside the frame there. */
export function newTextNode(editor: Editor, world: Vec, parentId: string | null): TextNode {
  const doc = editor.getState().doc;
  const p = transformPoint(worldToParent(editor, parentId), world);
  const node = makeNode("text", { parentId, index: topIndex(doc, parentId), name: nextName(doc, "text"), x: p.x, y: p.y, width: 0, height: 0 });
  return node as TextNode;
}

/**
 * Saves what is written so far, with the text still open: the page may go before the person leaves it. Emptied, or on a
 * layer or in a frame someone else deleted, it waits for the end of the edit (commitTextEdit).
 */
export function saveTextEdit(editor: Editor, text: string) {
  const { textEdit, doc, selection } = editor.getState();
  if (!textEdit || !text.trim() || text === textEdit.node.content) return;
  const { isNew } = textEdit;
  if (isNew && adrift(doc, textEdit.node)) return;
  const node = isNew ? textEdit.node : (doc.nodes[textEdit.node.id] as TextNode | undefined);
  if (!node) return;
  const both = isNew ? text : lay(textEdit.node.content, text, node.content).text;
  if (both.length > MAX_TEXT) return editor.unsaved({ [node.id]: text });
  const size = measureWith(node, { content: both });
  textEdit.goes.text = both;
  if (isNew) void editor.commit([{ type: "create", node: { ...node, content: text, name: cut(text, NAME_CHARS), ...size } }], selection);
  else void editor.commit([{ type: "set", id: node.id, props: { content: both, ...namedBy(textEdit, node, text), ...size }, was: node.content }], selection, textEdit.saved && node.id)?.then((answer) => answer?.gone.includes(node.id) && keepGone(editor, textEdit));
  const after = editor.getState().doc;
  const now = after.nodes[node.id] as TextNode | undefined;
  // Refused (a layer without its frame): it stays as it was.
  if (now?.content !== both) return;
  editor.set({ textEdit: { ...textEdit, node: { ...now, content: text }, isNew: false, saved: true, place: isNew ? placeOf(after, now) : textEdit.place } });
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
  const { isNew, saved } = textEdit;
  const current = doc.nodes[textEdit.node.id] as TextNode | undefined;
  // As after a new layer is made.
  if (textEdit.made && !isNew) editor.setTool("move");
  if (!isNew && !current) {
    if (text.trim() && text !== textEdit.from && !textEdit.goes.kept) keepAsNew(editor, textEdit, text);
    textEdit.goes.kept = true;
    return;
  }
  const node = isNew ? newLayer(doc, { ...textEdit, node: sized(textEdit.node, text) }) : (current as TextNode);
  // What someone else wrote in it meanwhile is measured with it.
  const both = isNew ? text : lay(textEdit.node.content, text, node.content).text;
  if (both.length > MAX_TEXT) return editor.unsaved({ [node.id]: text });
  const size = measureWith(node, { content: both });
  if (isNew) {
    if (text.trim()) editor.commit([{ type: "create", node: { ...node, name: cut(text, NAME_CHARS) } }], [node.id]);
    editor.setTool("move");
    return;
  }
  // Emptied: gone with its layer, unless someone else has written in it since.
  if (!both.trim()) {
    editor.commit([{ type: "delete", id: node.id, was: node.content }], [], saved && node.id);
    if (saved) editor.settle(node.id, text === textEdit.from, textEdit.from);
    return;
  }
  if (text === textEdit.node.content) {
    if (saved) editor.settle(node.id, text === textEdit.from, textEdit.from);
    return textEdit.made ? editor.select([node.id]) : undefined;
  }
  textEdit.goes.text = both;
  const sent = editor.commit([{ type: "set", id: node.id, props: { content: both, ...namedBy(textEdit, node, text), ...size }, was: node.content }], textEdit.made ? [node.id] : undefined, saved && node.id);
  if (saved) editor.settle(node.id, text === textEdit.from, textEdit.from);
  void sent?.then((answer) => {
    if (answer?.gone.includes(node.id)) keepGone(editor, textEdit);
  });
}

/** Deleted by someone else as a save went: the file had no layer to put it in. While the text is still open, its end keeps the words (commitTextEdit). */
function keepGone(editor: Editor, edit: NonNullable<ReturnType<Editor["getState"]>["textEdit"]>) {
  if (edit.goes.kept || editor.getState().textEdit?.goes === edit.goes) return;
  edit.goes.kept = true;
  keepAsNew(editor, edit, edit.goes.text);
}

/** Undo or Redo pressed with a text open: that edit ends first, and is the step it takes back. */
export function step(editor: Editor, way: "undo" | "redo") {
  if (editor.getState().textEdit) (document.activeElement as HTMLElement | null)?.blur();
  commitTextEdit(editor);
  editor[way]();
}

/**
 * The layer being written or drawn, to go in `doc` as a new one: in its own frame where it was in it, even if the frame
 * moved; that frame deleted by someone else, where it was on screen, in the nearest of its frames still there.
 */
function housed<T extends SceneNode>(doc: Doc, { node: was, place }: { node: T; place?: Written["place"] }): T {
  const own = was.parentId;
  const parentId = own !== null && doc.nodes[own] ? own : (place?.ancestors.find((id) => doc.nodes[id]) ?? null);
  const at = parentId !== own && place ? placementIn(doc, was, parentId, place.world) : {};
  return { ...was, ...at, parentId, index: topIndex(doc, parentId) };
}

/** `node` with `text` and the size that takes: a turned layer turns about its middle, so it is put in place (housed) at that size. */
const sized = (node: TextNode, text: string): TextNode => ({ ...node, content: text, ...measureText({ ...node, content: text }) });

/** A layer someone else deleted while this person wrote in it, as a new one with `text`. */
function keepAsNew(editor: Editor, edit: Written, text: string) {
  const node = { ...housed(editor.getState().doc, { ...edit, node: sized(edit.node, text) }), id: newId() };
  void editor.commit([{ type: "create", node }], [node.id]);
  editor.set({ notice: "Someone else deleted that text layer while you wrote in it. Your text is kept as a new layer." });
}
