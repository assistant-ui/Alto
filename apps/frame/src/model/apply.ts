import type { Doc, NodeProps, Op, SceneNode } from "./types";

export interface ApplyResult {
  doc: Doc;
  /** Ops that undo this batch, in the order they must run. */
  inverse: Op[];
}

/**
 * The only way a document changes. Pure: returns a new doc and the inverse batch.
 * Ops on ids that don't exist are skipped (a remote peer may have deleted them),
 * so applying the same batch twice or out of order never throws.
 */
export function apply(doc: Doc, ops: readonly Op[]): ApplyResult {
  const nodes = { ...doc.nodes };
  const inverse: Op[] = [];
  for (const op of ops) {
    if (op.type === "create") {
      const prev = nodes[op.node.id];
      nodes[op.node.id] = op.node;
      inverse.push(prev ? { type: "create", node: prev } : { type: "delete", id: op.node.id });
      continue;
    }
    const prev = nodes[op.id];
    if (!prev) continue;
    if (op.type === "delete") {
      delete nodes[op.id];
      inverse.push({ type: "create", node: prev });
      continue;
    }
    const next: Record<string, unknown> = { ...prev };
    const old: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(op.props)) {
      old[key] = (prev as unknown as Record<string, unknown>)[key];
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    nodes[op.id] = next as unknown as SceneNode;
    inverse.push({ type: "set", id: op.id, props: old as NodeProps });
  }
  inverse.reverse();
  return { doc: { ...doc, nodes }, inverse };
}
