import { apply } from "../../../apps/frame/src/model/apply";
import { makeNode } from "../../../apps/frame/src/model/nodes";
import { emptyDoc } from "../../../apps/frame/src/model/nodes";
import { topIndex } from "../../../apps/frame/src/model/tree";
import type { Doc, NodeProps, NodeType, SceneNode } from "../../../apps/frame/src/model/types";

/** Adds a node with a fixed id on top of its parent's children. */
export function add(doc: Doc, type: NodeType, id: string, props: NodeProps & { parentId?: string | null } = {}): Doc {
  const parentId = props.parentId ?? null;
  const node = {
    ...makeNode(type, { parentId, index: topIndex(doc, parentId), name: id, x: 0, y: 0, width: 10, height: 10 }),
    ...props,
    id,
  } as SceneNode;
  return apply(doc, [{ type: "create", node }]).doc;
}

export function docWith(...steps: ((doc: Doc) => Doc)[]): Doc {
  return steps.reduce((doc, step) => step(doc), emptyDoc());
}

export function node(doc: Doc, id: string): SceneNode {
  const n = doc.nodes[id];
  if (!n) throw new Error(`missing node ${id}`);
  return n;
}
