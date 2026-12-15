import { createContext, useContext, useSyncExternalStore } from "react";
import {
  changesOnly,
  emptyHistory,
  keepingPlace,
  record,
  redo,
  transact,
  treeError,
  undo,
  type Doc,
  type Guide,
  type History,
  type Matrix,
  type Op,
  type PathPoint,
  type Rect,
  type SceneNode,
  type TextNode,
  type Vec,
  type Viewport,
} from "../model";

export const VIEW_ONLY = "You can view this design. Only its owner and editors can change it.";

export type Tool = "move" | "frame" | "rect" | "ellipse" | "line" | "pen" | "text" | "hand";

interface TextEdit {
  node: TextNode;
  /** Not in the document yet: committing creates it, an empty commit drops it. */
  isNew: boolean;
  /**
   * Where the layer was on screen when the edit began, and its frames from the nearest out: a layer someone deletes
   * meanwhile comes back there, in the nearest of them still there (commitTextEdit).
   */
  place?: { world: Matrix; ancestors: string[] };
}

/** A path being drawn with the pen, in world coordinates. */
interface PenState {
  points: PathPoint[];
  parentId: string | null;
  /** Pointer position, for the segment preview. */
  cursor: Vec | null;
}

export interface EditorState {
  /** The committed document. */
  doc: Doc;
  /** What a gesture in progress would produce; drawn instead of `doc` until committed or cancelled. */
  preview: Doc | null;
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

/** Where a shared file's editor sends each batch that changed its document (sync.ts). */
type Send = (ops: readonly Op[]) => void;

/**
 * Editor state outside React. Every document change of its own goes through `commit` or a history step, and each
 * batch goes to `send` too when the file is shared; `receive` takes the shared document back.
 */
export class Editor {
  private state: EditorState;
  private listeners = new Set<Listener>();

  constructor(
    doc: Doc,
    private readonly send?: Send,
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

  /** Applies ops as one undoable step, then selects `selection` (kept to nodes that still exist). */
  commit(ops: readonly Op[], selection: readonly string[] = this.state.selection) {
    const cleared = { preview: null, guides: [], dropTargetId: null };
    if (this.state.readOnly) {
      this.set({ ...cleared, notice: VIEW_ONLY });
      return;
    }
    const result = transact(this.state.doc, ops);
    // A batch that would break the tree (a node under a parent that is gone) is refused, as the shared file's host
    // refuses it: saved, it would keep the file from opening.
    const broken = treeError(result.doc.nodes);
    if (broken) {
      this.set({ ...cleared, notice: "That change wasn't made: it would leave a layer without its frame." });
      return;
    }
    if (result.ops.length === 0) {
      this.set({ ...cleared, selection: existing(this.state.doc, selection) });
      return;
    }
    const before = this.state.doc;
    this.set({ ...cleared, doc: result.doc, history: record(this.state.history, keepingPlace(before, result.doc, result.inverse)), selection: existing(result.doc, selection) });
    this.send?.(changesOnly(before, ops));
  }

  /**
   * A shared file's nodes as its sync has them: the server's, with this page's batches still on their way on top.
   * The selection keeps only nodes that are still there; a gesture's preview stays until it ends.
   */
  receive(nodes: Record<string, SceneNode>) {
    const { doc, selection } = this.state;
    if (nodes === doc.nodes) return;
    this.set({ doc: { ...doc, nodes }, selection: existing({ ...doc, nodes }, selection) });
  }

  /** Shows `doc` in place of the committed document while a gesture runs. */
  showPreview(doc: Doc | null, extra: Partial<Pick<EditorState, "guides" | "dropTargetId">> = {}) {
    this.set({ preview: doc, guides: extra.guides ?? [], dropTargetId: extra.dropTargetId ?? null });
  }

  cancelPreview() {
    if (this.state.preview || this.state.guides.length || this.state.dropTargetId) this.showPreview(null);
  }

  undo() {
    this.step(undo(this.state.doc, this.state.history));
  }

  redo() {
    this.step(redo(this.state.doc, this.state.history));
  }

  private step(result: ReturnType<typeof undo>) {
    if (!result || this.state.readOnly) return;
    const { nodes } = result.doc;
    const gone = (parentId: string | null) => parentId !== null && !nodes[parentId];
    // A pen path or a text being written whose frame the step removed ends here, with nothing made.
    const { pen, textEdit } = this.state;
    const ends = {
      ...(pen && gone(pen.parentId) ? { pen: null, tool: "move" as const } : {}),
      ...(textEdit && (gone(textEdit.node.parentId) || (!textEdit.isNew && !nodes[textEdit.node.id])) ? { textEdit: null } : {}),
    };
    this.set({ doc: result.doc, history: result.history, preview: null, selection: existing(result.doc, this.state.selection), ...ends });
    this.send?.(result.ops);
  }

  /**
   * The shared file refused a batch this page sent: it is gone from the drawing (sync.ts drops it), so the history,
   * which holds its inverse, no longer matches what happened and goes too. Says why.
   */
  refused(message: string) {
    this.set({ history: emptyHistory, notice: `That change wasn't kept: ${message}` });
  }

  select(ids: readonly string[]) {
    this.set({ selection: [...ids] });
  }

  setTool(tool: Tool) {
    this.set({ tool, hoverId: null });
  }

  setViewport(viewport: Viewport) {
    this.set({ viewport });
  }
}

function existing(doc: Doc, ids: readonly string[]): string[] {
  return ids.filter((id) => doc.nodes[id]);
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
