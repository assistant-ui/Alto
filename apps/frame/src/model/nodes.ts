import { newId } from "./id";
import type { Doc, FrameNode, NodeType, SceneNode, Viewport } from "./types";

export const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

export function emptyDoc(): Doc {
  return { version: 1, nodes: {}, viewport: { ...DEFAULT_VIEWPORT } };
}

const TYPE_NAMES: Record<NodeType, string> = {
  frame: "Frame",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  path: "Path",
  text: "Text",
  group: "Group",
};

/** "Rectangle 3": one more than the highest number used by that type's default names. */
export function nextName(doc: Doc, type: NodeType): string {
  const base = TYPE_NAMES[type];
  let highest = 0;
  for (const node of Object.values(doc.nodes)) {
    const match = node.type === type ? new RegExp(`^${base} (\\d+)$`).exec(node.name) : null;
    if (match?.[1]) highest = Math.max(highest, Number(match[1]));
  }
  return `${base} ${highest + 1}`;
}

interface Placement {
  parentId: string | null;
  index: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const SHAPE_FILL = { color: "#d4d4d4", opacity: 1 };
const INK = { color: "#1f1f1f", opacity: 1 };

/** A node of `type` with the defaults new nodes get when drawn. */
export function makeNode(type: NodeType, placement: Placement): SceneNode {
  const base = { id: newId(), ...placement, rotation: 0, opacity: 1, visible: true, locked: false };
  switch (type) {
    case "frame":
      return {
        ...base,
        type,
        fills: [{ color: "#ffffff", opacity: 1 }],
        strokes: [],
        cornerRadius: 0,
        layoutDirection: "none",
        layoutGap: 8,
        layoutPadding: 8,
        clipsContent: true,
      } satisfies FrameNode;
    case "rect":
      return { ...base, type, fills: [{ ...SHAPE_FILL }], strokes: [], cornerRadius: 0 };
    case "ellipse":
      return { ...base, type, fills: [{ ...SHAPE_FILL }], strokes: [] };
    case "line":
      return { ...base, type, height: 0, fills: [], strokes: [{ ...INK, width: 1 }] };
    case "path":
      return { ...base, type, fills: [], strokes: [{ ...INK, width: 1 }], points: [], closed: false };
    case "text":
      return { ...base, type, fills: [{ ...INK }], strokes: [], content: "", fontFamily: "sans", fontSize: 16, fontWeight: 400, align: "left" };
    case "group":
      return { ...base, type };
  }
}
