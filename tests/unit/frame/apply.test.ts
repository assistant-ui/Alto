import { describe, expect, it } from "vitest";
import { apply } from "../../../apps/frame/src/model/apply";
import { add, docWith, node } from "./fixtures";
import { emptyHistory, record, redo, undo, HISTORY_LIMIT } from "../../../apps/frame/src/model/history";
import { makeNode } from "../../../apps/frame/src/model/nodes";
import type { Op } from "../../../apps/frame/src/model/types";

describe("apply", () => {
  it("creates, sets and deletes, returning ops that undo each batch", () => {
    const start = docWith((d) => add(d, "rect", "a", { x: 5 }));
    const ops: Op[] = [
      { type: "set", id: "a", props: { x: 20, name: "Box" } },
      { type: "create", node: { ...makeNode("ellipse", { parentId: null, index: "a1", name: "e", x: 0, y: 0, width: 4, height: 4 }), id: "e" } },
      { type: "delete", id: "a" },
    ];
    const { doc, inverse } = apply(start, ops);
    expect(doc.nodes.a).toBeUndefined();
    expect(node(doc, "e").type).toBe("ellipse");
    expect(inverse.map((op) => op.type)).toEqual(["create", "delete", "set"]);
    const back = apply(doc, inverse).doc;
    expect(back.nodes).toEqual(start.nodes);
  });

  it("does not mutate the input document", () => {
    const start = docWith((d) => add(d, "rect", "a"));
    const snapshot = structuredClone(start);
    apply(start, [{ type: "set", id: "a", props: { x: 99 } }]);
    expect(start).toEqual(snapshot);
  });

  it("skips ops on missing nodes without an inverse", () => {
    const start = docWith((d) => add(d, "rect", "a"));
    const { doc, inverse } = apply(start, [
      { type: "set", id: "nope", props: { x: 1 } },
      { type: "delete", id: "nope" },
    ]);
    expect(doc.nodes).toEqual(start.nodes);
    expect(inverse).toEqual([]);
  });

  it("removes a prop set to undefined and restores it on undo", () => {
    const start = docWith((d) => add(d, "rect", "a", { cornerRadius: 4 }));
    const { doc, inverse } = apply(start, [{ type: "set", id: "a", props: { cornerRadius: undefined } }]);
    expect("cornerRadius" in node(doc, "a")).toBe(false);
    expect(apply(doc, inverse).doc.nodes.a).toEqual(start.nodes.a);
  });

  it("creating over an existing id inverts to the previous node", () => {
    const start = docWith((d) => add(d, "rect", "a", { x: 1 }));
    const { doc, inverse } = apply(start, [{ type: "create", node: { ...node(start, "a"), x: 2 } }]);
    expect(node(doc, "a").x).toBe(2);
    expect(node(apply(doc, inverse).doc, "a").x).toBe(1);
  });
});

describe("history", () => {
  it("undoes and redoes batches in order", () => {
    let doc = docWith((d) => add(d, "rect", "a", { x: 0 }));
    let history = emptyHistory;
    for (const x of [10, 20]) {
      const result = apply(doc, [{ type: "set", id: "a", props: { x } }]);
      doc = result.doc;
      history = record(history, result.inverse);
    }
    const u1 = undo(doc, history);
    expect(u1 && node(u1.doc, "a").x).toBe(10);
    const u2 = u1 && undo(u1.doc, u1.history);
    expect(u2 && node(u2.doc, "a").x).toBe(0);
    expect(u2 && undo(u2.doc, u2.history)).toBeUndefined();
    const r1 = u2 && redo(u2.doc, u2.history);
    expect(r1 && node(r1.doc, "a").x).toBe(10);
    expect(r1?.ops).toEqual([{ type: "set", id: "a", props: { x: 10 } }]);
  });

  it("clears redo on a new edit, ignores empty batches and caps its length", () => {
    const op: Op = { type: "delete", id: "x" };
    let history = record(emptyHistory, [op]);
    history = { ...history, redo: [[op]] };
    expect(record(history, [])).toBe(history);
    expect(record(history, [op]).redo).toEqual([]);
    let long = emptyHistory;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) long = record(long, [op]);
    expect(long.undo).toHaveLength(HISTORY_LIMIT);
    expect(redo(docWith(), emptyHistory)).toBeUndefined();
  });
});
