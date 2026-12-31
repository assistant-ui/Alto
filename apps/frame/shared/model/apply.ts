import { asSeen, markOf } from "alto-ui/as-seen";
import { lay, layAgain } from "alto-ui/lay";
import { positionForCorner } from "./geometry";
import { MAX_TEXT } from "./serialize";
import { estimateTextWidth, textHeight } from "./text";
import type { Doc, NodeProps, Op, SceneNode } from "./types";

interface ApplyResult {
  doc: Doc;
  /** Ops that undo this batch, in the order they must run. */
  inverse: Op[];
  /** The layers a delete left there: someone else has written in them, or put something in them, since. */
  kept: string[];
  /** The texts new words were for that aren't there any more. */
  gone: string[];
}

/** What a text's size follows from. */
const SIZING = ["content", "fontFamily", "fontSize", "fontWeight"];

/** What a person sees in a layer that goes, for its delete's `saw`: a text's words, as a short mark. */
export const sawIn = (node: SceneNode): string => ("content" in node ? markOf(node.content) : "");

/** The layers the batch's deletes don't take, though they name them (Op's `saw`), each with all it is inside of. `why`: those that keep the others. */
function staying(nodes: Doc["nodes"], ops: readonly Op[]): { all: Set<string>; why: string[] } {
  const all = new Set<string>();
  const why: string[] = [];
  const going = new Map(ops.flatMap((op) => (op.type === "delete" && op.saw !== undefined ? [[op.id, op.saw] as const] : [])));
  if (!going.size) return { all, why };
  const keep = (id: string) => {
    why.push(id);
    for (let node: SceneNode | undefined = nodes[id]; node && !all.has(node.id); node = node.parentId === null ? undefined : nodes[node.parentId]) all.add(node.id);
  };
  for (const [id, saw] of going) {
    const node = nodes[id];
    if (node && !asSeen(sawIn(node), saw)) keep(id);
  }
  const named = new Set(ops.map((op) => (op.type === "create" ? op.node.id : op.id)));
  for (const node of Object.values(nodes)) if (node.parentId !== null && going.has(node.parentId) && !named.has(node.id) && !all.has(node.parentId)) keep(node.parentId);
  return { all, why };
}

/**
 * The only way a document changes. Pure: returns a new doc and the inverse batch.
 * Ops on ids that don't exist are skipped (a remote peer may have deleted them),
 * so applying the same batch twice or out of order never throws.
 */
export function apply(doc: Doc, ops: readonly Op[]): ApplyResult {
  const nodes = { ...doc.nodes };
  const inverse: Op[] = [];
  const gone: string[] = [];
  const stays = staying(doc.nodes, ops);
  for (const sent of ops) {
    let op = sent;
    if (op.type === "create") {
      const prev = nodes[op.node.id];
      if (prev && op.keep) continue;
      if (prev && op.was !== undefined) {
        // There still. A text's words go back in, unless they never left.
        if (!("content" in prev) || !("content" in op.node) || op.was === op.node.content) continue;
        op = { type: "set", id: prev.id, props: { content: op.node.content }, was: op.was };
      } else {
        nodes[op.node.id] = op.node;
        // Undone, it goes: emptied again where it had been, else as it is now.
        inverse.push(prev ? { type: "create", node: prev } : { type: "delete", id: op.node.id, ...(op.was === "" && "content" in op.node ? { was: op.node.content } : { saw: sawIn(op.node) }) });
        continue;
      }
    }
    const prev = nodes[op.id];
    if (!prev) {
      if (op.type === "set" && op.was !== undefined) gone.push(op.id);
      continue;
    }
    if (op.type === "delete" && stays.all.has(op.id)) continue;
    // A text emptied, and so deleted: what someone else has written in it since stays, in it.
    if (op.type === "delete" && op.was !== undefined && "content" in prev && lay(op.was, "", prev.content).text.trim()) op = { type: "set", id: op.id, props: { content: "" }, was: op.was };
    if (op.type === "delete") {
      delete nodes[op.id];
      inverse.push({ type: "create", node: prev, was: op.was !== undefined || !("content" in prev) ? "" : prev.content });
      continue;
    }
    const next: Record<string, unknown> = { ...prev };
    const old: Record<string, unknown> = {};
    const props = { ...op.props } as Record<string, unknown>;
    // Too long together: the writer's own stand, as without `was`.
    if (op.was !== undefined && typeof props.content === "string" && "content" in prev) {
      // Words that go back in by an Undo may be back already, by another one's.
      const both = layAgain(op.was, props.content, prev.content);
      if (both.length <= MAX_TEXT && both !== props.content) {
        props.content = both;
        // The op's box was measured for the writer's own words: with somebody else's too it is as high as they are, and about as wide.
        props.height = textHeight(both, prev.fontSize);
        props.width = Math.max(Number(props.width ?? 0), Math.ceil(estimateTextWidth(both, prev.fontSize)));
      }
    }
    for (const [key, value] of Object.entries(props)) {
      const was = (prev as unknown as Record<string, unknown>)[key];
      // Only what changes goes in the inverse: undoing a width change leaves the height someone set after it.
      if (Object.is(was, value)) continue;
      old[key] = was;
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    if (!Object.keys(old).length) continue;
    // A text as large as its words or font now make it keeps its corner, where that is by now. Undone, it does too: the
    // step says no place, which would undo someone else's move.
    if ("content" in prev && (old.width ?? old.height) !== undefined && old.x === undefined && old.y === undefined && SIZING.some((key) => key in old)) Object.assign(next, positionForCorner(prev, next as unknown as SceneNode));
    nodes[op.id] = next as unknown as SceneNode;
    inverse.push({ type: "set", id: op.id, props: old as NodeProps, ...(typeof old.content === "string" && { was: props.content as string }) });
  }
  inverse.reverse();
  return { doc: { ...doc, nodes }, inverse, kept: stays.why, gone };
}

/**
 * `ops` with each set cut to the props it changes on `doc`: a shared file's host applies a batch to the file as it is
 * by then, where a prop sent unchanged (the height, beside a new width) would undo someone else's change to it.
 */
export function changesOnly(doc: Doc, ops: readonly Op[]): Op[] {
  const nodes: Record<string, SceneNode | undefined> = { ...doc.nodes };
  return ops.flatMap((op): Op[] => {
    if (op.type === "create") nodes[op.node.id] = op.node;
    else if (op.type === "delete") delete nodes[op.id];
    else {
      const prev = nodes[op.id] as unknown as Record<string, unknown> | undefined;
      if (!prev) return [op];
      const props = Object.fromEntries(Object.entries(op.props).filter(([key, value]) => !Object.is(prev[key], value))) as NodeProps;
      if (!Object.keys(props).length) return [];
      nodes[op.id] = { ...prev, ...props } as unknown as SceneNode;
      return [{ ...op, props }];
    }
    return [op];
  });
}
