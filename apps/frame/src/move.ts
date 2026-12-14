// A design made on this device, moved into its file's LiveWorker once the file moved to the person's host
// (appos.moveLiveFile, main.tsx). This origin's IndexedDB is only a cache (Safari wipes it at every quit), so the
// design goes to the file and then leaves here.
import { parseDoc } from "./model";
import type { Op, SceneNode, Viewport } from "./model/types";

/** The most ops, and about the most bytes, one batch sends: the file takes at most 2000 ops and 1 MB in a request. */
const BATCH_OPS = 2000;
const BATCH_BYTES = 512 * 1024;

/** The design this device kept, its nodes parents first (a node goes in after the frame or group it is inside). */
export function designToMove(json: string): { nodes: SceneNode[]; viewport: Viewport } | undefined {
  const parsed = parseDoc(json);
  if (!parsed.ok) return undefined;
  const byId = parsed.value.nodes;
  const depth = new Map<string, number>();
  const depthOf = (node: SceneNode): number => {
    let d = 0;
    for (let at = node.parentId; at !== null && d <= Object.keys(byId).length; at = byId[at]?.parentId ?? null) d++;
    return d;
  };
  for (const node of Object.values(byId)) depth.set(node.id, depthOf(node));
  return { nodes: Object.values(byId).sort((a, b) => depth.get(a.id)! - depth.get(b.id)!), viewport: parsed.value.viewport };
}

/** `nodes` as batches of create ops, each within what the file takes in one request. */
export function createBatches(nodes: readonly SceneNode[]): Op[][] {
  const batches: Op[][] = [];
  let batch: Op[] = [];
  let bytes = 0;
  for (const node of nodes) {
    const size = JSON.stringify(node).length + 32;
    if (batch.length && (batch.length >= BATCH_OPS || bytes + size > BATCH_BYTES)) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push({ type: "create", node });
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/**
 * Moves this device's design into the file: the nodes the file doesn't have yet, a batch at a time, through the file's
 * own `apply`. A move cut short (the page closed between batches) finishes on the next open: the file then holds only
 * nodes of this design, and the rest go in. A file with anything else in it (worked on since, elsewhere) is left as it
 * is, and so is the copy here. Answers the viewport to keep once the file holds every node of the design, so the copy
 * here can go; undefined when it stays (the file has other work, or the copy here can't be read).
 */
export async function moveDesign(json: string, fileNodes: Readonly<Record<string, SceneNode>>, apply: (ops: Op[]) => Promise<unknown>): Promise<Viewport | undefined> {
  const design = designToMove(json);
  if (!design) return undefined;
  const ids = new Set(design.nodes.map((n) => n.id));
  if (Object.keys(fileNodes).some((id) => !ids.has(id))) return undefined;
  for (const batch of createBatches(design.nodes.filter((n) => !(n.id in fileNodes)))) await apply(batch);
  return design.viewport;
}
