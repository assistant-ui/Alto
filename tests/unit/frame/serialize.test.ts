import { describe, expect, it } from "vitest";
import { copyNodes } from "../../../apps/frame/src/model/commands";
import { add, docWith } from "./fixtures";
import { parseClipboard, parseDoc, serialize } from "../../../apps/frame/src/model/serialize";
import type { Doc } from "../../../apps/frame/src/model/types";

const sample = docWith(
  (d) => add(d, "frame", "f", { width: 200, height: 100, layoutDirection: "vertical", clipsContent: false }),
  (d) => add(d, "group", "g", { parentId: "f" }),
  (d) => add(d, "rect", "r", { parentId: "g", cornerRadius: 4, strokes: [{ color: "#112233", opacity: 0.5, width: 2 }] }),
  (d) => add(d, "ellipse", "e"),
  (d) => add(d, "line", "l", { rotation: 45 }),
  (d) => add(d, "path", "p", { points: [{ x: 0, y: 0, out: { x: 4, y: 0 } }, { x: 10, y: 10 }], closed: true }),
  (d) => add(d, "text", "t", { content: "Hi\nthere", fontFamily: "mono", fontWeight: 700, align: "center" }),
);

function mutate(fn: (raw: Record<string, unknown> & { nodes: Record<string, Record<string, unknown>> }) => void): string {
  const raw = JSON.parse(serialize(sample));
  fn(raw);
  return JSON.stringify(raw);
}

describe("serialization", () => {
  it("round-trips every node type and the viewport", () => {
    const withViewport: Doc = { ...sample, viewport: { x: -40, y: 12.5, zoom: 2 } };
    const result = parseDoc(serialize(withViewport));
    expect(result).toEqual({ ok: true, value: withViewport });
  });

  it("rejects malformed documents with a reason", () => {
    const cases: [string, string][] = [
      ["{", "not valid JSON"],
      [JSON.stringify({ version: 2, nodes: {}, viewport: { x: 0, y: 0, zoom: 1 } }), "version"],
      [mutate((raw) => void (raw.nodes.r!.type = "star")), "nodes.r"],
      [mutate((raw) => void (raw.nodes.r!.width = -1)), "width"],
      [mutate((raw) => void (raw.nodes.r!.fills = [{ color: "red", opacity: 1 }])), "color"],
      [mutate((raw) => void (raw.nodes.r!.id = "other")), "has id other"],
      [mutate((raw) => void (raw.nodes.r!.parentId = "ghost")), "missing parent"],
      [mutate((raw) => void (raw.nodes.e!.parentId = "r")), "inside a rect"],
      [mutate((raw) => void (raw.nodes.f!.parentId = "g")), "inside itself"],
      [mutate((raw) => void (raw.nodes.e!.index = "!!")), "order key"],
      [mutate((raw) => void (raw.viewport = { x: 0, y: 0, zoom: 0 })), "viewport.zoom"],
      ["5", "document:"],
    ];
    for (const [json, reason] of cases) {
      const result = parseDoc(json);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain(reason);
    }
  });

  it("accepts only clipboard data it wrote", () => {
    const clip = copyNodes(sample, ["g"]);
    expect(parseClipboard(JSON.stringify(clip))).toEqual(clip);
    expect(parseClipboard("hello")).toBeUndefined();
    expect(parseClipboard(JSON.stringify({ kind: "other" }))).toBeUndefined();
  });

  it("refuses pasted nodes that would break the tree", () => {
    const clip = copyNodes(sample, ["g"])!;
    const child = clip.nodes.findIndex((n) => n.parentId === "g");
    expect(child).toBeGreaterThan(0);
    const broken = (change: (c: typeof clip) => void) => {
      const copy = structuredClone(clip);
      change(copy);
      return parseClipboard(JSON.stringify(copy));
    };
    // Its own parent: cloning the subtree would never end.
    expect(broken((c) => void (c.nodes[child]!.parentId = c.nodes[child]!.id))).toBeUndefined();
    expect(broken((c) => void (c.nodes[child]!.index = "!!"))).toBeUndefined();
    expect(broken((c) => void (c.nodes[0]!.parentId = c.nodes[child]!.id))).toBeUndefined();
    expect(broken((c) => void c.nodes.push(c.nodes[child]!))).toBeUndefined();
    expect(broken((c) => void c.roots.push("nowhere"))).toBeUndefined();
  });
});
