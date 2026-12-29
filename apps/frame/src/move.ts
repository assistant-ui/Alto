// A design made on this device, moved into its file's LiveWorker once Alto moved the file to the person's host
// (main.tsx). This origin's IndexedDB is only a cache (Safari wipes it at every quit), so the
// design goes to the file and then leaves here.
import { markOf } from "alto-ui/as-seen";
import { type MoveIn, type MoveWords, type Part } from "alto-ui/move-in";
import { localMatrix, parseDoc, transformPoint } from "./model";
import type { Op, SceneNode, Vec, Viewport } from "./model/types";

const utf8 = new TextEncoder();
/** The most ops, and about the most bytes, one batch sends: the file takes at most 2000 ops and 1 MB in a request. */
const BATCH_OPS = 2000;
const BATCH_BYTES = 512 * 1024;

/** The design this device kept, each node followed by all that is inside it (a node goes in after the frame or group it is inside). */
export function designToMove(json: string): { nodes: SceneNode[]; viewport: Viewport } | undefined {
  const parsed = parseDoc(json);
  if (!parsed.ok) return undefined;
  const inside = new Map<string | null, SceneNode[]>();
  for (const node of Object.values(parsed.value.nodes)) (inside.get(node.parentId) ?? inside.set(node.parentId, []).get(node.parentId)!).push(node);
  const nodes: SceneNode[] = [];
  const waiting = [...(inside.get(null) ?? [])].reverse();
  for (let node = waiting.pop(); node; node = waiting.pop()) {
    nodes.push(node);
    waiting.push(...[...(inside.get(node.id) ?? [])].reverse());
  }
  return { nodes, viewport: parsed.value.viewport };
}

/**
 * `nodes` (designToMove's order) in batches, each within what the file takes in one request. A group goes
 * whole, with all that is inside it: the file fits its box to what is in it at the end of each batch, and takes away one
 * with nothing in it (transact). Only one too large for a request is cut, after something that isn't a group, and the rest
 * is placed by what is there (shiftOf).
 */
export function createBatches(nodes: readonly SceneNode[]): SceneNode[][] {
  const batches: SceneNode[][] = [];
  /** The outermost group each node is in, or is. */
  const groups = new Map<string, string>();
  const sizes = new Map<string, number>();
  let batch: SceneNode[] = [];
  let bytes = 0;
  for (const node of nodes) {
    const group = (node.parentId === null ? undefined : groups.get(node.parentId)) ?? (node.type === "group" ? node.id : undefined);
    if (group) groups.set(node.id, group);
    const size = utf8.encode(JSON.stringify(node)).length + 32;
    sizes.set(node.id, size);
    if (batch.length && (batch.length >= BATCH_OPS || bytes + size > BATCH_BYTES)) {
      let end = group ? batch.findIndex((n) => n.id === group) : -1;
      if (end < 1) end = batch.length;
      if (end === batch.length) while (end > 1 && batch[end - 1]!.type === "group") end--;
      batches.push(batch.slice(0, end));
      batch = batch.slice(end);
      bytes = batch.reduce((sum, n) => sum + sizes.get(n.id)!, 0);
    }
    batch.push(node);
    bytes += size;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/**
 * How far the file moved the inside of a group that came in parts: it fits a group's box to what is in it, and moves its
 * layers' x and y with the box's corner. Told by the layers of it that are there, each here (`kept`) and there. Most say
 * the same; one that was moved there since doesn't count.
 */
function shiftOf(group: string, kept: ReadonlyMap<string, SceneNode>, file: Readonly<Record<string, SceneNode>>): Vec {
  const votes = new Map<string, { by: Vec; n: number }>();
  for (const there of Object.values(file)) {
    const here = there.parentId === group && kept.get(there.id);
    if (!here) continue;
    let by = { x: here.x - there.x, y: here.y - there.y };
    if (here.type === "group") {
      // Its own box may have moved too: by where its inside is.
      const inside = shiftOf(here.id, kept, file);
      const [a, b] = [transformPoint(localMatrix(here), { x: 0, y: 0 }), transformPoint(localMatrix(there), { x: -inside.x, y: -inside.y })];
      by = { x: a.x - b.x, y: a.y - b.y };
    }
    const key = `${by.x.toFixed(2)} ${by.y.toFixed(2)}`;
    const vote = votes.get(key) ?? { by, n: 0 };
    vote.n++;
    votes.set(key, vote);
  }
  return [...votes.values()].reduce((most, vote) => (vote.n > most.n ? vote : most), { by: { x: 0, y: 0 }, n: 0 }).by;
}

/** A design this device kept for the file before it moved to a host: how to read it, and how to delete it here once moved, if it is still `json`. */
export type Kept = { id: string; load: () => Promise<string | undefined>; forget: (json: string) => Promise<boolean> };

/**
 * How it moves into the file `to` (alto-ui/move-in): the nodes the file doesn't have yet, a batch at a time, through the
 * file's own `apply`, and first the viewport, which this device keeps (`look`).
 */
export function moveOf({ id, load, forget }: Kept, to: string, file: () => Readonly<Record<string, SceneNode>>, apply: (ops: Op[]) => Promise<unknown>, look: (viewport: Viewport) => Promise<unknown>): MoveIn {
  /** As it was read last: another tab may still change it. */
  let json: string | undefined;
  let design: ReturnType<typeof designToMove>;
  const nodes = (parts: Part[]) => parts.map((p) => p.what as SceneNode);
  /** Every node that goes in, as it is here: the design's, and the copies made of them. */
  const kept = new Map<string, SceneNode>();
  const add = async (parts: Part[]) => {
    for (const batch of createBatches(nodes(parts))) {
      const here = new Set(batch.map((node) => node.id));
      const shifts = new Map<string, Vec>();
      // `keep`: a batch thought lost may still arrive after the one sent for it, when somebody has changed what is there.
      await apply(
        batch.map((node): Op => {
          if (node.parentId === null || here.has(node.parentId)) return { type: "create", node, keep: true };
          // Inside something somebody deleted there meanwhile: it stands on its own, or the file would refuse it.
          const parent = file()[node.parentId];
          if (!parent) return { type: "create", node: { ...node, parentId: null }, keep: true };
          if (parent.type !== "group") return { type: "create", node, keep: true };
          const by = shifts.get(parent.id) ?? shiftOf(parent.id, kept, file());
          shifts.set(parent.id, by);
          return { type: "create", node: { ...node, x: node.x - by.x, y: node.y - by.y }, keep: true };
        }),
      );
    }
  };
  return {
    key: `frame:${id}`,
    to,
    async read() {
      const now = await load();
      if (now !== json) {
        json = now;
        design = json === undefined ? undefined : designToMove(json);
        for (const node of design?.nodes ?? []) kept.set(node.id, node);
      }
      if (json === undefined) return undefined;
      return design ? { parts: design.nodes.map((node) => ({ id: node.id, what: node })), own: design.viewport } : { parts: [{ id: "design", what: json }] };
    },
    cant: () => (design ? undefined : { text: "A design you made signed out is only on this device", detail: "It can't be read, so it can't go into this file." }),
    empty: () => !Object.keys(file()).length,
    there: (node) => file()[node],
    whole: true,
    next: (left) => left.slice(0, createBatches(nodes(left))[0]!.length),
    add,
    copy: (root, id, _copied, all) => {
      const ids = new Map<string, string>();
      return all.flatMap(({ id: of, what }) => {
        const node = what as SceneNode;
        const parent = node.parentId === null ? undefined : ids.get(node.parentId);
        if (of !== root.id && !parent) return [];
        const copy = (of === root.id ? id : markOf([id, of, node])).padStart(16, "0");
        ids.set(of, copy);
        // Beside the one there, and right over it.
        const made: SceneNode = { ...node, id: copy, ...(parent ? { parentId: parent } : { x: node.x + 16, y: node.y + 16, index: `${node.index}V` }) };
        kept.set(copy, made);
        return [{ of, part: { id: copy, what: made } }];
      });
    },
    addOwn: (viewport) => look(viewport as Viewport),
    drop: () => forget(json!),
  };
}

export const MOVE_WORDS: MoveWords = {
  moving: "Moving your design from this device…",
  parts: (n) => `${n} ${n === 1 ? "layer" : "layers"}`,
  own: "A design you made signed out",
  file: "this design",
  elsewhere: { text: "Part of a design you made signed out may still be only on this device", detail: "To finish, open the design it was moving into in this browser." },
};
