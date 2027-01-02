import { createContext, useContext, useSyncExternalStore } from "react";
import { changesOnly } from "../../shared/model/apply";
import type { Matrix } from "../../shared/model/geometry";
import { treeError } from "../../shared/model/serialize";
import { transact } from "../../shared/model/transact";
import type { Doc, Op, PathPoint, Rect, SceneNode, TextNode, Vec, Viewport } from "../../shared/model/types";
import { emptyHistory, keepingPlace, record, recordText, redo, settled, showsSame, undo, wroteLast, type History } from "../model/history";
import type { Guide } from "../model/snapping";

export const VIEW_ONLY = "You can view this design. Only its owner and editors can change it.";

export const TOOLS = [
  { tool: "move", label: "Move", key: "V", cursor: "default" },
  { tool: "frame", label: "Frame", key: "F", cursor: "crosshair" },
  { tool: "rect", label: "Rectangle", key: "R", cursor: "crosshair" },
  { tool: "ellipse", label: "Ellipse", key: "O", cursor: "crosshair" },
  { tool: "line", label: "Line", key: "L", cursor: "crosshair" },
  { tool: "pen", label: "Pen", key: "P", cursor: "crosshair" },
  { tool: "text", label: "Text", key: "T", cursor: "text" },
  { tool: "hand", label: "Hand", key: "H", cursor: "grab" },
] as const;

export type Tool = (typeof TOOLS)[number]["tool"];

/** The tools a viewer is shown. */
export const VIEWER_TOOLS: readonly Tool[] = ["move", "hand"];

export const TOOL_KEYS: Record<string, Tool> = Object.fromEntries(TOOLS.map((t) => [t.key.toLowerCase(), t.tool]));

export const TOOL_CURSORS: Record<Tool, string> = Object.fromEntries(TOOLS.map((t) => [t.tool, t.cursor])) as Record<Tool, string>;

interface TextEdit {
  node: TextNode;
  /** Not in the document yet: committing creates it, an empty commit drops it. */
  isNew: boolean;
  /** Its words as the edit began. `node` has the ones last saved, while it is written (saveTextEdit). */
  from: string;
  /** Begun as a new layer, saved meanwhile or not. */
  made: boolean;
  /** All that was written in this edit, for a layer somebody else deletes as it goes to the file: kept once, whichever save hears of it. */
  goes: { text: string; kept?: true };
  /** Saved once in this edit: the next save is the same step for Undo. */
  saved?: true;
  /**
   * Where the layer was on screen when the edit began, and its frames from the nearest out: a layer someone deletes
   * meanwhile comes back there, in the nearest of them still there (commitTextEdit).
   */
  place?: { world: Matrix; ancestors: string[] };
}

/** A path being drawn with the pen, in world coordinates. */
interface PenState {
  points: PathPoint[];
  /** Undo keeps even the first point here until drawing starts again or document history changes. */
  redo: PathPoint[];
  parentId: string | null;
  /** Pointer position, for the segment preview. */
  cursor: Vec | null;
}

export interface EditorState {
  /** The committed document. */
  doc: Doc;
  /**
   * What a gesture in progress would produce; drawn instead of `doc` until committed or cancelled. `base`: what it began
   * from, with the same layers in the same order, so the canvas redraws just those that differ.
   */
  preview: (Doc & { base?: Doc }) | null;
  history: History;
  selection: string[];
  tool: Tool;
  viewport: Viewport;
  canvasSize: { width: number; height: number };
  guides: Guide[];
  hoverId: string | null;
  dropTargetId: string | null;
  textEdit: TextEdit | null;
  pen: PenState | null;
  /** Space is held: dragging pans. */
  spacePan: boolean;
  /** Marquee being dragged, in world coordinates. */
  marquee: Rect | null;
  /** A shared file this person may only view: changes are not made, and the page says so. */
  readOnly: boolean;
  /** A line for the person about their changes: why one didn't happen. */
  notice: string | null;
}

type Listener = () => void;

/** Where an editor sends each batch that changed its document: to the file (sync.ts). */
type Send = (ops: readonly Op[]) => void | Promise<{ gone: string[]; skipped?: boolean; unsaved?: string[] } | undefined>;

/**
 * Editor state outside React. Every document change of its own goes through `commit` or a history step, and each
 * batch goes to `send` too; `receive` takes the file's document back.
 */
export class Editor {
  private state: EditorState;
  private listeners = new Set<Listener>();
  /** Somebody else changed, since the last step began, what taking it back would set. */
  private touched = false;

  constructor(
    doc: Doc,
    private readonly send: Send,
    readonly unsaved: (words: Record<string, string>) => void,
  ) {
    this.state = {
      doc,
      preview: null,
      history: emptyHistory,
      selection: [],
      tool: "move",
      viewport: doc.viewport,
      canvasSize: { width: 0, height: 0 },
      guides: [],
      hoverId: null,
      dropTargetId: null,
      textEdit: null,
      pen: null,
      spacePan: false,
      marquee: null,
      readOnly: false,
      notice: null,
    };
  }

  getState = (): EditorState => this.state;

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The document as currently drawn (the preview while a gesture runs). */
  get scene(): Doc {
    return this.state.preview ?? this.state.doc;
  }

  set(patch: Partial<EditorState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** Applies ops as one undoable step (`text`: in the last step, for more words in that text layer), then selects `selection` (kept to nodes that still exist). In a shared file, answers which nodes weren't there any more. */
  commit(ops: readonly Op[], selection: readonly string[] = this.state.selection, text?: string): ReturnType<Send> {
    const cleared = { preview: null, guides: [], dropTargetId: null };
    if (this.state.readOnly) {
      this.set({ ...cleared, notice: VIEW_ONLY });
      return;
    }
    ops = changesOnly(this.state.doc, ops);
    const result = transact(this.state.doc, ops);
    // A batch that would break the tree (a node under a parent that is gone) is refused, as the file's host refuses it.
    const broken = treeError(result.doc.nodes);
    if (broken) {
      this.set({ ...cleared, notice: "That change wasn't made: it would leave a layer without its frame." });
      return;
    }
    // A layer let go where it was stacks and looks as before: no step for Undo, and nothing for the file. Only sets on
    // layers still here: any other batch can do something to the file although it does nothing to this copy.
    if (result.ops.length === 0 || (!result.kept.length && ops.every((op) => op.type === "set" && this.state.doc.nodes[op.id]) && showsSame(this.state.doc, result.doc))) {
      this.set({ ...cleared, selection: existing(this.state.doc, selection) });
      return;
    }
    if (!text) this.touched = false;
    const before = this.state.doc;
    const inverse = keepingPlace(before, result.doc, result);
    const pen = this.state.pen?.points.length ? this.state.pen : null;
    const previous = this.state.history;
    const history = text ? recordText(previous, inverse, text, before, result.doc) : record(previous, inverse);
    this.set({ ...cleared, pen, doc: result.doc, history, selection: existing(result.doc, selection) });
    if (history === previous) return this.send(ops);
    return this.sendStep(ops, history, "undo", text && wroteLast(previous, text) ? previous.undo.slice(-1) : []);
  }

  /** A skipped change has no inverse. In particular, undoing words that never went in could put old words back. */
  private sendStep(ops: readonly Op[], after: History, side: keyof History, prior: History["undo"] = []): ReturnType<Send> {
    const step = after[side].at(-1);
    const sent = this.send(ops);
    if (!sent || !step) return sent;
    // A save joined to an earlier one replaces its step. Keep that earlier save undoable.
    return sent.then((answer) => {
      const { history } = this.state;
      if (!answer || (!answer.skipped && !answer.unsaved?.length) || !history[side].includes(step)) return answer;
      const undoable = (batch: History["undo"][number]["ops"]) => batch.map((op) => {
        if (op.type !== "set" || op.was === undefined || !answer.unsaved?.includes(op.id)) return op;
        const { content: _content, width: _width, height: _height, ...props } = op.props;
        return { ...op, props, was: undefined };
      });
      const kept = answer.skipped ? prior : [{ ...step, ops: undoable(step.ops), whole: undoable(step.whole) }];
      this.set({ history: { ...history, [side]: history[side].flatMap((entry) => entry === step ? kept : [entry]) } });
      return answer;
    });
  }

  /** A text written in several saves is left: its one step for Undo as it ended, or none where that is `asBegun`. */
  settle(id: string, asBegun: boolean, from: string) {
    const { doc, history } = this.state;
    const now = doc.nodes[id];
    // With no one else's words in it, and nothing else of it changed by them, the step is taken back whole: its box may have been sized by hand.
    const back = asBegun && !this.touched && !this.state.readOnly && now && "content" in now && now.content === from && wroteLast(history, id) ? undo(doc, history) : undefined;
    const then = back?.doc.nodes[id];
    if (back && then && "content" in then && then.content === from && !treeError(back.doc.nodes)) {
      this.set({ doc: back.doc, history: { undo: back.history.undo, redo: [] } });
      const ops = changesOnly(doc, back.ops);
      if (ops.length) this.send(ops);
      return;
    }
    this.set({ history: settled(history, doc, id, asBegun) });
  }

  /**
   * A shared file's nodes as its sync has them: the server's, with this page's batches still on their way on top.
   * The selection keeps only nodes that are still there; a gesture's preview stays until it ends.
   */
  receive(nodes: Record<string, SceneNode>) {
    const { doc, selection } = this.state;
    if (nodes === doc.nodes) return;
    const of = (all: Record<string, SceneNode>, id: string) => all[id] as unknown as Record<string, unknown> | undefined;
    if (this.state.history.undo.at(-1)?.ops.some((op) => op.type === "set" && Object.keys(op.props).some((key) => !Object.is(of(doc.nodes, op.id)?.[key], of(nodes, op.id)?.[key])))) this.touched = true;
    this.set({ doc: { ...doc, nodes }, selection: existing({ ...doc, nodes }, selection) });
  }

  /** Shows `doc` in place of the committed document while a gesture runs. */
  showPreview(doc: EditorState["preview"], extra: Partial<Pick<EditorState, "guides" | "dropTargetId">> = {}) {
    if (this.state.readOnly && doc) return;
    this.set({ preview: doc, guides: extra.guides ?? [], dropTargetId: extra.dropTargetId ?? null });
  }

  cancelPreview() {
    if (this.state.preview || this.state.guides.length || this.state.dropTargetId) this.showPreview(null);
  }

  /** Takes back the last step: of a path being drawn with the pen its last point, and the changes before it stay. */
  undo() {
    const { pen } = this.state;
    const last = pen?.points.at(-1);
    if (pen && last) return this.set({ pen: { ...pen, points: pen.points.slice(0, -1), redo: [...pen.redo, last] } });
    this.step(undo(this.state.doc, this.state.history));
  }

  redo() {
    const { pen } = this.state;
    if (pen) {
      const point = pen.redo.at(-1);
      if (point) this.set({ pen: { ...pen, points: [...pen.points, point], redo: pen.redo.slice(0, -1) } });
      return;
    }
    this.step(redo(this.state.doc, this.state.history));
  }

  private step(result: ReturnType<typeof undo>) {
    if (!result || this.state.readOnly) return;
    const { nodes } = result.doc;
    // As a commit is refused (above). The step goes, or it would stand in the way of those before it, and isn't there to do again.
    if (treeError(nodes)) {
      const { undo: taken, redo: made } = this.state.history;
      const { undo, redo } = result.history;
      this.set({ history: undo.length < taken.length ? { undo, redo: made } : { undo: taken, redo }, notice: "That step couldn't be made: it would leave a layer without its frame." });
      return;
    }
    const gone = (parentId: string | null) => parentId !== null && !nodes[parentId];
    // Stepping back into the document drops the empty pen path and its redo points.
    // A text being written whose layer or frame the step removed ends here, with nothing made.
    const { textEdit } = this.state;
    const ends = {
      pen: null,
      ...(textEdit && (gone(textEdit.node.parentId) || (!textEdit.isNew && !nodes[textEdit.node.id])) ? { textEdit: null } : {}),
    };
    const previous = this.state.history;
    this.set({ doc: result.doc, history: result.history, preview: null, selection: existing(result.doc, this.state.selection), ...ends });
    this.sendStep(result.ops, result.history, previous.undo.length > result.history.undo.length ? "redo" : "undo");
  }

  /**
   * The shared file refused a batch this page sent: it is gone from the drawing (sync.ts drops it), so the history,
   * which holds its inverse, no longer matches what happened and goes too. Says why.
   */
  refused(message: string) {
    this.set({ history: emptyHistory, notice: `That change wasn't kept. ${message}` });
  }

  select(ids: readonly string[]) {
    this.set({ selection: [...ids] });
  }

  setTool(tool: Tool) {
    if (this.state.readOnly && !VIEWER_TOOLS.includes(tool)) return;
    this.set({ tool, hoverId: null });
  }

  setViewport(viewport: Viewport) {
    this.set({ viewport });
  }
}

/** Keep the same list unless a selected layer is gone. */
function existing(doc: Doc, ids: readonly string[]): string[] {
  const there = ids.filter((id) => doc.nodes[id]);
  return there.length === ids.length ? (ids as string[]) : there;
}

export const EditorContext = createContext<Editor | null>(null);

export function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("useEditor needs an EditorContext provider");
  return editor;
}

/** Subscribes to one slice of editor state. The selector must return a stable value (a state field, or a primitive). */
export function useEditorState<T>(selector: (state: EditorState) => T): T {
  const editor = useEditor();
  return useSyncExternalStore(editor.subscribe, () => selector(editor.getState()));
}
