// @vitest-environment happy-dom
// The editor's state outside React (apps/frame/src/state/editor.ts): commits, undo and redo, previews, and the two
// hooks the panels read it through.
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { add, docWith, node } from "./fixtures";
import { deleteOps, moveOps } from "../../../apps/frame/src/model/commands";
import { emptyDoc } from "../../../apps/frame/src/model/nodes";
import type { Doc, Op } from "../../../apps/frame/src/model/types";
import { Editor, EditorContext, useEditor, useEditorState } from "../../../apps/frame/src/state/editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const twoRects = () =>
  docWith(
    (d) => add(d, "rect", "a", { x: 0, y: 0 }),
    (d) => add(d, "rect", "b", { x: 50, y: 0 }),
  );

/** How many times the editor told its subscribers something changed. */
function notifications(editor: Editor) {
  const counter = { count: 0 };
  editor.subscribe(() => counter.count++);
  return counter;
}

describe("a new editor", () => {
  it("starts on the document's viewport with the move tool and nothing selected", () => {
    const doc: Doc = { ...emptyDoc(), viewport: { x: 5, y: -3, zoom: 2 } };
    const state = new Editor(doc).getState();
    expect(state).toMatchObject({ doc, preview: null, selection: [], tool: "move", viewport: { x: 5, y: -3, zoom: 2 }, canvasSize: { width: 0, height: 0 } });
    expect(state.history).toEqual({ undo: [], redo: [] });
  });
});

describe("commit", () => {
  it("applies ops as one undoable step and selects what it's given", () => {
    const editor = new Editor(twoRects());
    editor.commit(moveOps(editor.getState().doc, ["a", "b"], 10, 5), ["b"]);
    const { doc, selection, history } = editor.getState();
    expect(node(doc, "a")).toMatchObject({ x: 10, y: 5 });
    expect(node(doc, "b")).toMatchObject({ x: 60, y: 5 });
    expect(selection).toEqual(["b"]);
    expect(history.undo).toHaveLength(1);
  });

  it("keeps the current selection by default, minus nodes that are gone", () => {
    const editor = new Editor(twoRects());
    editor.select(["a", "b"]);
    editor.commit(deleteOps(editor.getState().doc, ["a"]));
    expect(Object.keys(editor.getState().doc.nodes)).toEqual(["b"]);
    expect(editor.getState().selection).toEqual(["b"]);
  });

  it("records nothing when the ops change nothing, but still ends the gesture", () => {
    const start = twoRects();
    const editor = new Editor(start);
    editor.showPreview(emptyDoc(), { guides: [{ axis: "x", pos: 0, from: 0, to: 10 }], dropTargetId: "a" });
    editor.commit([], ["a", "ghost"]);
    expect(editor.getState()).toMatchObject({ doc: start, preview: null, guides: [], dropTargetId: null, selection: ["a"] });
    expect(editor.getState().history.undo).toEqual([]);
  });

  it("ends the preview it replaces", () => {
    const editor = new Editor(twoRects());
    editor.showPreview(emptyDoc(), { dropTargetId: "a" });
    editor.commit(moveOps(editor.getState().doc, ["a"], 1, 0));
    expect(editor.getState()).toMatchObject({ preview: null, guides: [], dropTargetId: null });
    expect(editor.scene).toBe(editor.getState().doc);
  });
});

describe("undo and redo", () => {
  it("steps back and forth through commits", () => {
    const start = twoRects();
    const editor = new Editor(start);
    editor.commit(moveOps(start, ["a"], 10, 0));
    const moved = editor.getState().doc;
    editor.undo();
    expect(editor.getState().doc.nodes).toEqual(start.nodes);
    expect(editor.getState().history).toMatchObject({ undo: [], redo: [expect.any(Array)] });
    editor.redo();
    expect(editor.getState().doc.nodes).toEqual(moved.nodes);
    expect(editor.getState().history.redo).toEqual([]);
  });

  it("drops nodes the step removed from the selection", () => {
    const editor = new Editor(emptyDoc());
    const created = add(emptyDoc(), "rect", "r");
    editor.commit([{ type: "create", node: node(created, "r") }], ["r"]);
    expect(editor.getState().selection).toEqual(["r"]);
    editor.undo();
    expect(editor.getState().doc.nodes).toEqual({});
    expect(editor.getState().selection).toEqual([]);
  });

  it("clears a preview left over from a gesture", () => {
    const editor = new Editor(twoRects());
    editor.commit(moveOps(editor.getState().doc, ["a"], 10, 0));
    editor.showPreview(emptyDoc());
    editor.undo();
    expect(editor.getState().preview).toBeNull();
  });

  it("does nothing with nothing to undo or redo", () => {
    const editor = new Editor(twoRects());
    const heard = notifications(editor);
    const before = editor.getState();
    editor.undo();
    editor.redo();
    expect(editor.getState()).toBe(before);
    expect(heard.count).toBe(0);
  });
});

describe("a shared file's editor", () => {
  it("sends each batch it commits, and the batch an undo or redo runs", () => {
    const sent: (readonly Op[])[] = [];
    const editor = new Editor(twoRects(), (ops) => sent.push(ops));
    const move = moveOps(editor.getState().doc, ["a"], 10, 0);
    editor.commit(move);
    editor.commit([]);
    editor.undo();
    editor.redo();
    expect(sent).toEqual([move, [{ type: "set", id: "a", props: { x: 0, y: 0 } }], [{ type: "set", id: "a", props: { x: 10, y: 0 } }]]);
  });

  it("takes the shared nodes in, keeping its viewport, history and the selection that's still there", () => {
    const editor = new Editor(twoRects());
    editor.commit(moveOps(editor.getState().doc, ["a"], 10, 0), ["a", "b"]);
    const heard = notifications(editor);
    const { b } = editor.getState().doc.nodes;
    editor.receive({ b: b! });
    expect(editor.getState()).toMatchObject({ doc: { nodes: { b } }, selection: ["b"], history: { undo: [expect.any(Array)] } });
    editor.receive(editor.getState().doc.nodes);
    expect(heard.count).toBe(1);
  });
});

describe("previews", () => {
  it("draws the preview instead of the document until it's cancelled", () => {
    const doc = twoRects();
    const editor = new Editor(doc);
    const preview = add(doc, "rect", "c");
    editor.showPreview(preview, { guides: [{ axis: "y", pos: 4, from: 0, to: 9 }], dropTargetId: "a" });
    expect(editor.scene).toBe(preview);
    expect(editor.getState()).toMatchObject({ guides: [{ axis: "y", pos: 4 }], dropTargetId: "a" });
    expect(editor.getState().doc).toBe(doc);
    editor.cancelPreview();
    expect(editor.scene).toBe(doc);
    expect(editor.getState()).toMatchObject({ preview: null, guides: [], dropTargetId: null });
  });

  it("cancels guides or a drop target shown without a preview", () => {
    const editor = new Editor(twoRects());
    editor.showPreview(null, { guides: [{ axis: "x", pos: 1, from: 0, to: 2 }] });
    editor.cancelPreview();
    expect(editor.getState().guides).toEqual([]);
    editor.showPreview(null, { dropTargetId: "b" });
    editor.cancelPreview();
    expect(editor.getState().dropTargetId).toBeNull();
  });

  it("tells no one when there's nothing to cancel", () => {
    const editor = new Editor(twoRects());
    const heard = notifications(editor);
    editor.cancelPreview();
    expect(heard.count).toBe(0);
  });
});

describe("selection, tool and viewport", () => {
  it("selects a copy of the ids it's given", () => {
    const editor = new Editor(twoRects());
    const ids = ["a"];
    editor.select(ids);
    ids.push("b");
    expect(editor.getState().selection).toEqual(["a"]);
  });

  it("forgets the hovered node when the tool changes", () => {
    const editor = new Editor(twoRects());
    editor.set({ hoverId: "a" });
    editor.setTool("rect");
    expect(editor.getState()).toMatchObject({ tool: "rect", hoverId: null });
  });

  it("moves the viewport without touching the document's", () => {
    const editor = new Editor(twoRects());
    editor.setViewport({ x: 10, y: 20, zoom: 3 });
    expect(editor.getState().viewport).toEqual({ x: 10, y: 20, zoom: 3 });
    expect(editor.getState().doc.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe("subscribe", () => {
  it("tells each subscriber about every change until it unsubscribes", () => {
    const editor = new Editor(twoRects());
    const seen: string[] = [];
    const stop = editor.subscribe(() => seen.push(editor.getState().tool));
    editor.setTool("pen");
    editor.setTool("text");
    stop();
    editor.setTool("hand");
    expect(seen).toEqual(["pen", "text"]);
  });
});

describe("the hooks", () => {
  function render(children: ReactNode) {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(children));
    return { host, unmount: () => act(() => root.unmount()) };
  }

  function ToolName() {
    return createElement("span", null, useEditorState((s) => s.tool));
  }

  it("rerender with the slice of state they read", () => {
    const editor = new Editor(twoRects());
    const view = render(createElement(EditorContext.Provider, { value: editor }, createElement(ToolName)));
    expect(view.host.textContent).toBe("move");
    act(() => editor.setTool("ellipse"));
    expect(view.host.textContent).toBe("ellipse");
    view.unmount();
  });

  it("need an editor above them", () => {
    function Bare() {
      useEditor();
      return null;
    }
    expect(() => render(createElement(Bare))).toThrow("useEditor needs an EditorContext provider");
  });
});
