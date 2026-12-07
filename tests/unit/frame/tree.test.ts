import { describe, expect, it } from "vitest";
import { add, docWith } from "./fixtures";
import { newId } from "../../../apps/frame/src/model/id";
import { ancestorsOf, childrenOf, depthOf, isAncestor, keysAt, keysBetween, subtree, topIndex, topLevelIds } from "../../../apps/frame/src/model/tree";

describe("fractional ordering", () => {
  it("sorts siblings by index key, not insertion order", () => {
    const doc = docWith(
      (d) => add(d, "rect", "c", { index: "a2" }),
      (d) => add(d, "rect", "a", { index: "a0" }),
      (d) => add(d, "rect", "b", { index: "a1" }),
    );
    expect(childrenOf(doc, null).map((n) => n.id)).toEqual(["a", "b", "c"]);
  });

  it("generates keys between neighbors and on top", () => {
    const doc = docWith(
      (d) => add(d, "rect", "a", { index: "a0" }),
      (d) => add(d, "rect", "b", { index: "a1" }),
    );
    const top = topIndex(doc, null);
    expect(top > "a1").toBe(true);
    const [middle] = keysAt(doc, null, 1, 1);
    expect(middle && middle > "a0" && middle < "a1").toBe(true);
    const many = keysBetween("a0", "a1", 5);
    expect([...many].sort()).toEqual(many);
    expect(many.every((k) => k > "a0" && k < "a1")).toBe(true);
    expect(keysAt(doc, null, 99, 1)[0]! > "a1").toBe(true);
  });

  it("breaks index ties by id so every peer sees the same order", () => {
    const doc = docWith(
      (d) => add(d, "rect", "y", { index: "a0" }),
      (d) => add(d, "rect", "x", { index: "a0" }),
    );
    expect(childrenOf(doc, null).map((n) => n.id)).toEqual(["x", "y"]);
    const three = docWith(
      (d) => add(d, "rect", "z", { index: "a0" }),
      (d) => add(d, "rect", "x", { index: "a0" }),
      (d) => add(d, "rect", "y", { index: "a0" }),
    );
    expect(childrenOf(three, null).map((n) => n.id)).toEqual(["x", "y", "z"]);
  });

  it("skips excluded nodes when computing insert keys", () => {
    const doc = docWith(
      (d) => add(d, "rect", "a", { index: "a0" }),
      (d) => add(d, "rect", "b", { index: "a1" }),
      (d) => add(d, "rect", "c", { index: "a2" }),
    );
    const [key] = keysAt(doc, null, 1, 1, new Set(["b"]));
    expect(key! > "a0" && key! < "a2").toBe(true);
  });
});

describe("tree helpers", () => {
  const doc = docWith(
    (d) => add(d, "frame", "f"),
    (d) => add(d, "group", "g", { parentId: "f" }),
    (d) => add(d, "rect", "r", { parentId: "g" }),
    (d) => add(d, "rect", "s"),
  );

  it("walks ancestors, subtrees and depth", () => {
    expect(ancestorsOf(doc, "r").map((n) => n.id)).toEqual(["g", "f"]);
    expect(isAncestor(doc, "f", "r")).toBe(true);
    expect(isAncestor(doc, "r", "f")).toBe(false);
    expect(subtree(doc, "f").map((n) => n.id)).toEqual(["f", "g", "r"]);
    expect(subtree(doc, "missing")).toEqual([]);
    expect(depthOf(doc, "r")).toBe(2);
  });

  it("stops walking up at a node it has seen, in a tree that loops", () => {
    const loop = docWith((d) => add(d, "group", "a", { parentId: "b" }), (d) => add(d, "group", "b", { parentId: "a" }));
    expect(ancestorsOf(loop, "a").map((n) => n.id)).toEqual(["b"]);
    expect(depthOf(loop, "b")).toBe(1);
  });

  it("stops walking up at a parent that's gone", () => {
    const orphan = docWith((d) => add(d, "rect", "o", { parentId: "ghost" }));
    expect(ancestorsOf(orphan, "o")).toEqual([]);
    expect(depthOf(orphan, "o")).toBe(0);
  });

  it("keeps only the outermost of nested ids", () => {
    expect(topLevelIds(doc, ["r", "f", "s", "missing"])).toEqual(["f", "s"]);
  });

  it("makes distinct random ids", () => {
    const ids = new Set(Array.from({ length: 200 }, newId));
    expect(ids.size).toBe(200);
    expect([...ids][0]).toMatch(/^[0-9a-z]{16}$/);
  });
});
