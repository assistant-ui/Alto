// The editor's commands (apps/frame/src/state/actions.ts), each run on a real Editor: what the document, the selection
// and the viewport are afterwards.
import { describe, expect, it } from "vitest";
import { add, docWith, node } from "./fixtures";
import { worldBounds } from "../../../apps/frame/src/model/geometry";
import { emptyDoc } from "../../../apps/frame/src/model/nodes";
import { childrenOf } from "../../../apps/frame/src/model/tree";
import type { Doc } from "../../../apps/frame/src/model/types";
import {
  alignSelection,
  copySelection,
  deleteSelection,
  distributeSelection,
  duplicateSelection,
  groupSelection,
  nudgeSelection,
  pasteText,
  reorderSelection,
  selectAll,
  selectionBounds,
  ungroupSelection,
  zoomBy,
  zoomTo,
  zoomToFit,
} from "../../../apps/frame/src/state/actions";
import { Editor } from "../../../apps/frame/src/state/editor";

/** A frame `f` holding `r`, and `s` beside it at the top level. */
const scene = () =>
  docWith(
    (d) => add(d, "frame", "f", { x: 100, y: 100, width: 100, height: 100 }),
    (d) => add(d, "rect", "r", { parentId: "f", x: 10, y: 10 }),
    (d) => add(d, "rect", "s", { x: 0, y: 0 }),
  );

/** Three rects in a row at the top level: a (0), b (30), c (100). */
const row = () =>
  docWith(
    (d) => add(d, "rect", "a", { x: 0, y: 0 }),
    (d) => add(d, "rect", "b", { x: 30, y: 20 }),
    (d) => add(d, "rect", "c", { x: 100, y: 40 }),
  );

function editorWith(doc: Doc, selection: string[] = []) {
  const editor = new Editor(doc);
  editor.select(selection);
  return editor;
}

const order = (editor: Editor, parentId: string | null = null) => childrenOf(editor.getState().doc, parentId).map((n) => n.id);
const at = (editor: Editor, id: string) => node(editor.getState().doc, id);

describe("delete", () => {
  it("removes the selection with its contents and selects nothing, in one undo step", () => {
    const editor = editorWith(scene(), ["f"]);
    deleteSelection(editor);
    expect(Object.keys(editor.getState().doc.nodes)).toEqual(["s"]);
    expect(editor.getState().selection).toEqual([]);
    editor.undo();
    expect(editor.getState().doc.nodes).toEqual(scene().nodes);
  });
});

describe("duplicate", () => {
  it("copies the selection right above it, offset, and selects the copies", () => {
    const editor = editorWith(scene(), ["r"]);
    duplicateSelection(editor);
    const [copy] = editor.getState().selection;
    expect(copy).toBeDefined();
    expect(copy).not.toBe("r");
    expect(order(editor, "f")).toEqual(["r", copy]);
    expect(at(editor, copy!)).toMatchObject({ parentId: "f", name: "r", x: 20, y: 20 });
  });
});

describe("group and ungroup", () => {
  it("groups the selection and selects the group", () => {
    const editor = editorWith(row(), ["a", "b"]);
    groupSelection(editor);
    const [groupId] = editor.getState().selection;
    expect(at(editor, groupId!).type).toBe("group");
    expect(order(editor, groupId!)).toEqual(["a", "b"]);
    expect(order(editor)).toEqual([groupId, "c"]);
  });

  it("does nothing when nothing is selected", () => {
    const editor = editorWith(row());
    groupSelection(editor);
    expect(editor.getState().doc.nodes).toEqual(row().nodes);
    expect(editor.getState().history.undo).toEqual([]);
  });

  it("ungroups back in place, selecting the children along with the rest of the selection", () => {
    const editor = editorWith(row(), ["a", "b"]);
    groupSelection(editor);
    const [groupId] = editor.getState().selection;
    editor.select([groupId!, "c"]);
    ungroupSelection(editor);
    expect(editor.getState().doc.nodes[groupId!]).toBeUndefined();
    expect(order(editor)).toEqual(["a", "b", "c"]);
    expect(editor.getState().selection).toEqual(["c", "a", "b"]);
    expect(at(editor, "b")).toMatchObject({ parentId: null, x: 30, y: 20 });
  });

  it("leaves a selection without groups alone", () => {
    const editor = editorWith(row(), ["a"]);
    ungroupSelection(editor);
    expect(editor.getState().doc.nodes).toEqual(row().nodes);
    expect(editor.getState().history.undo).toEqual([]);
  });
});

describe("reorder", () => {
  it("brings the selection forward and sends it back one step", () => {
    const editor = editorWith(row(), ["a"]);
    reorderSelection(editor, "forward");
    expect(order(editor)).toEqual(["b", "a", "c"]);
    editor.select(["c"]);
    reorderSelection(editor, "backward");
    expect(order(editor)).toEqual(["b", "c", "a"]);
  });
});

describe("nudge", () => {
  it("moves the selection by the given amount", () => {
    const editor = editorWith(scene(), ["r", "s"]);
    nudgeSelection(editor, 10, -1);
    expect(at(editor, "r")).toMatchObject({ x: 20, y: 9 });
    expect(at(editor, "s")).toMatchObject({ x: 10, y: -1 });
  });
});

describe("align and distribute", () => {
  it("aligns the selection to its combined edges", () => {
    const editor = editorWith(row(), ["a", "b", "c"]);
    alignSelection(editor, "bottom");
    expect(["a", "b", "c"].map((id) => at(editor, id).y)).toEqual([40, 40, 40]);
    alignSelection(editor, "right");
    expect(["a", "b", "c"].map((id) => at(editor, id).x)).toEqual([100, 100, 100]);
  });

  it("spaces three nodes evenly", () => {
    const editor = editorWith(row(), ["a", "b", "c"]);
    distributeSelection(editor, "horizontal");
    // 110 wide in all, 30 of it shapes: two gaps of 40.
    expect(["a", "b", "c"].map((id) => at(editor, id).x)).toEqual([0, 50, 100]);
    distributeSelection(editor, "vertical");
    expect(["a", "b", "c"].map((id) => at(editor, id).y)).toEqual([0, 20, 40]);
  });
});

describe("select all", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f", { width: 100, height: 100 }),
    (d) => add(d, "rect", "r1", { parentId: "f" }),
    (d) => add(d, "rect", "r2", { parentId: "f" }),
    (d) => add(d, "rect", "hidden", { parentId: "f", visible: false }),
    (d) => add(d, "rect", "s"),
    (d) => add(d, "rect", "locked", { locked: true }),
  );

  it("selects every visible, unlocked node at the top level when nothing is selected", () => {
    const editor = editorWith(doc);
    selectAll(editor);
    expect(editor.getState().selection).toEqual(["f", "s"]);
  });

  it("selects the siblings of the selection", () => {
    const editor = editorWith(doc, ["r1"]);
    selectAll(editor);
    expect(editor.getState().selection).toEqual(["r1", "r2"]);
  });
});

describe("copy and paste", () => {
  it("pastes a copy at the same place in the same parent and selects it", () => {
    const editor = editorWith(scene(), ["r"]);
    const text = copySelection(editor);
    expect(typeof text).toBe("string");
    expect(pasteText(editor, text!)).toBe(true);
    const [pasted] = editor.getState().selection;
    expect(pasted).not.toBe("r");
    expect(at(editor, pasted!)).toMatchObject({ parentId: "f", name: "r", x: 10, y: 10 });
    expect(order(editor, "f")).toEqual(["r", pasted]);
  });

  it("copies nothing without a selection", () => {
    expect(copySelection(editorWith(scene()))).toBeUndefined();
  });

  it("refuses text it didn't write", () => {
    const editor = editorWith(scene(), ["s"]);
    expect(pasteText(editor, "hello")).toBe(false);
    expect(editor.getState().doc.nodes).toEqual(scene().nodes);
    expect(editor.getState().selection).toEqual(["s"]);
  });
});

describe("zoom", () => {
  /** An editor on a 800x600 canvas. */
  function onCanvas(doc: Doc, selection: string[] = []) {
    const editor = editorWith(doc, selection);
    editor.set({ canvasSize: { width: 800, height: 600 } });
    return editor;
  }

  it("zooms around the canvas center", () => {
    const editor = onCanvas(emptyDoc());
    zoomBy(editor, 2);
    expect(editor.getState().viewport).toEqual({ zoom: 2, x: -400, y: -300 });
    zoomTo(editor, 0.5);
    expect(editor.getState().viewport).toEqual({ zoom: 0.5, x: 200, y: 150 });
  });

  const spread = () =>
    docWith(
      (d) => add(d, "rect", "a", { x: 0, y: 0, width: 100, height: 100 }),
      (d) => add(d, "rect", "b", { x: 1000, y: 0, width: 100, height: 100 }),
    );

  it("fits everything, centered with padding", () => {
    const editor = onCanvas(spread());
    zoomToFit(editor, false);
    const { zoom, x, y } = editor.getState().viewport;
    // 1100 world units into 800 - 2 * 64 pixels.
    expect(zoom).toBeCloseTo(672 / 1100);
    expect(x).toBeCloseTo(400 - 550 * zoom);
    expect(y).toBeCloseTo(300 - 50 * zoom);
  });

  it("fits the selection, never past 400%", () => {
    const editor = onCanvas(spread(), ["a"]);
    zoomToFit(editor, true);
    expect(editor.getState().viewport).toEqual({ zoom: 4, x: 200, y: 100 });
  });

  it("fits everything when asked for the selection with nothing selected", () => {
    const editor = onCanvas(spread());
    zoomToFit(editor, true);
    expect(editor.getState().viewport.zoom).toBeCloseTo(672 / 1100);
  });

  it("stays put with nothing to fit or no canvas yet", () => {
    const empty = onCanvas(emptyDoc());
    zoomToFit(empty, false);
    expect(empty.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    const unsized = editorWith(spread());
    zoomToFit(unsized, false);
    expect(unsized.getState().viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe("selectionBounds", () => {
  it("is the union of the nodes' world bounds, skipping ids that are gone", () => {
    const doc = scene();
    expect(selectionBounds(doc, ["r", "ghost"])).toEqual(worldBounds(doc, node(doc, "r")));
    expect(selectionBounds(doc, ["r", "s"])).toEqual({ x: 0, y: 0, width: 120, height: 120 });
    expect(selectionBounds(doc, ["ghost"])).toBeUndefined();
  });
});
