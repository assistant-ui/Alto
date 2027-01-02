import { asSeen, byRule, markOf, ruleMark } from "alto-ui/as-seen";
import { lay, layAgain } from "alto-ui/lay";
import { normalizeAngle } from "./geometry";
import { MAX_TEXT } from "./serialize";
import { estimateTextWidth, textHeight } from "./text";
import { childrenOf } from "./tree";
import type { Doc, NodeProps, Op, SceneNode, Vec } from "./types";

interface ApplyResult {
  doc: Doc;
  /** Ops that undo this batch, in the order they must run. */
  inverse: Op[];
  /** Layers with changes left alone because someone changed them since. */
  kept: string[];
  /** The texts new words were for that aren't there any more. */
  gone: string[];
  /** Layers whose new words need to be given back to copy. */
  unsaved: string[];
}

/** What a person sees in a layer that goes, for its delete's `saw`: a text's words, as a short mark. */
export const sawIn = (node: SceneNode): string => ("content" in node ? markOf(node.content) : "");

/** Parsing a node can reorder its keys, including those of fills and path points. */
function ordered(value: unknown, number = (n: number) => n): unknown {
  if (Array.isArray(value)) return value.map((field) => ordered(field, number));
  if (typeof value === "number") return number(value);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, field]) => [key, ordered(field, number)]));
}

/** The place outside the shifts made by fitting. All siblings share an origin, so moving the group
 * leaves their places alone. A fit changes the box and the origin together, even in a rotated group. */
export function outside(node: SceneNode, parent?: SceneNode) {
  if (node.place) return node.place;
  const box = node.type === "group" ? node.fit?.box : undefined;
  const origin = parent?.type === "group" ? parent.fit?.origin : undefined;
  const axis = (key: keyof Vec) => node[key] - (box?.[key] ?? 0) + (origin?.[key] ?? 0);
  return { x: axis("x"), y: axis("y") };
}

function compared(node: SceneNode, parent?: SceneNode): Props {
  const fields: Props = { ...node, ...outside(node, parent), rotation: normalizeAngle(node.rotation) };
  delete fields.place;
  if (node.type === "group") {
    delete fields.fit;
    delete fields.width;
    delete fields.height;
  }
  if (node.visible && parent?.type === "frame" && parent.layoutDirection !== "none") {
    delete fields.x;
    delete fields.y;
  }
  return fields;
}

export const layerMark = (node: SceneNode, parent?: SceneNode) => marked(compared(node, parent));

export function subtreeMark(node: SceneNode, nodes: Layers, withChildren = false): string {
  return (withChildren ? "+" : "") + layerMark(node, nodes[node.parentId ?? ""]);
}

/** The rule of the marks: what `compared`, `parts` and `marked` make of a layer. Another number with each change of it. */
export const RULE = 2;

/**
 * A mark is made on a page and compared in the file, and the two add up a group's fits in their own order: a hair apart.
 * So numbers are rounded for it. What is stored, and what Undo puts back, isn't. The offset keeps the numbers people
 * give (7.5, 1/128, 0.0000005) off the edge between two steps, where a hair would still tell.
 */
const marked = (value: unknown) => ruleMark(RULE, ordered(value, (n) => Math.round(n * 1e6 + 1 / Math.PI)));

/** An op from a page of another build, whose marks say nothing here: it counts as one without them. */
function understood(op: Op): Op {
  if (op.type === "create" || op.seen === undefined) return op;
  const marks = typeof op.seen === "string" ? [op.seen.replace(/^\+/, "")] : Object.values(op.seen);
  return marks.every((mark) => byRule(RULE, mark)) ? op : { ...op, seen: undefined };
}

type Props = Record<string, unknown>;
/** Layers by id, where one asked for may be gone. */
type Layers = Readonly<Record<string, SceneNode | undefined>>;

/** A new parent changes the axes of the position and rotation, and the siblings the index sorts among. */
function parts(props: Props, merging: boolean) {
  const keys = new Set(Object.keys(props));
  const groups: string[][] = [];
  const take = (...group: string[]) => {
    groups.push(group);
    for (const key of group) keys.delete(key);
  };
  if (keys.has("parentId")) take("parentId", "index", "x", "y", "rotation");
  else {
    if (keys.has("index")) take("index", "parentId");
    if (keys.has("x") || keys.has("y")) take("x", "y", "parentId");
  }
  // Merged words can need a new box even when the writer's own fitted the old one.
  if (keys.has("width") || keys.has("height") || merging) take("width", "height");
  if (merging) keys.delete("content");
  for (const key of keys) take(key);
  return groups;
}

const markPart = (node: Props, group: string[]) => marked(group.map((key) => node[key]));

function destination(parent: SceneNode | undefined) {
  return parent?.type === "group" ? { origin: parent.fit?.origin ?? { x: 0, y: 0 } } : {};
}

function shift(point: Vec, origin: Vec, parent: SceneNode | undefined) {
  const now = destination(parent).origin;
  return { x: point.x + (origin.x - (now?.x ?? 0)), y: point.y + (origin.y - (now?.y ?? 0)) };
}

function seenProps(node: SceneNode, props: NodeProps, merging: boolean, nodes: Layers) {
  const parent = nodes[node.parentId ?? ""];
  const fields = compared(node, parent);
  const grouped = (node.type === "group" || parent?.type === "group") && (props.x !== undefined || props.y !== undefined);
  const seen = Object.fromEntries(parts(props, merging).map((group) => [group[0]!, markPart(fields, group)]));
  if (grouped && props.parentId === undefined) {
    const target = compared({ ...node, ...props, place: undefined }, parent);
    seen.to = markPart(target, ["x", "y", "parentId"]);
  }
  return { seen, ...destination(nodes[props.parentId ?? ""]), ...(grouped && props.parentId === undefined && { at: { x: node.x, y: node.y } }) };
}

const same = (a: unknown, b: unknown) => a === b || (typeof a === "object" && typeof b === "object" && markOf(ordered(a)) === markOf(ordered(b)));

/** The layers older pages' deletes don't take, though they name them (Op's `saw`), each with all it is inside of. `why`: those that keep the others. */
function staying(nodes: Doc["nodes"], ops: readonly Op[]): { all: Set<string>; why: string[] } {
  const all = new Set<string>();
  const why: string[] = [];
  const going = new Map(ops.flatMap((op) => (op.type === "delete" && op.seen === undefined && op.saw !== undefined ? [[op.id, op.saw] as const] : [])));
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

/** An inverse can restore a fit exactly only while the group and its layers still stand as they did.
 * Check again on arrival. Otherwise transact fits the layers where they are now. */
export function layoutMarks(doc: Doc) {
  const marks = new Map<string, string>();
  const box = (node: SceneNode) => [node.id, node.parentId, node.x, node.y, node.width, node.height, node.rotation, outside(node, doc.nodes[node.parentId ?? ""])];
  return (id: string) => {
    let mark = marks.get(id);
    if (!mark) {
      const group = doc.nodes[id];
      mark = markOf([group && box(group), ...childrenOf(doc, id).map(box)]);
      marks.set(id, mark);
    }
    return mark;
  };
}

/**
 * The only way a document changes. Pure: returns a new doc and the inverse batch.
 * Ops on ids that don't exist are skipped (a remote peer may have deleted them),
 * so applying the same batch twice or out of order never throws.
 */
export function apply(doc: Doc, ops: readonly Op[], layout = layoutMarks(doc)): ApplyResult {
  ops = ops.map(understood);
  const nodes = { ...doc.nodes };
  const parentOf = (node: SceneNode) => nodes[node.parentId ?? ""];
  const mark = (node: SceneNode) => layerMark(node, parentOf(node));
  const inverse: Op[] = [];
  const gone: string[] = [];
  const stays = staying(doc.nodes, ops);
  const kept = new Set(stays.why);
  const unsaved = new Set<string>();
  const removed = new Map<string, Extract<Op, { type: "create" }>>();
  for (const sent of ops) {
    if (sent.type === "set" && sent.layout && layout(sent.layout.id) !== sent.layout.mark) continue;
    let op = sent;
    if (op.type === "create") {
      if (op.origin) op = { ...op, node: { ...op.node, ...shift(op.node, op.origin, parentOf(op.node)) } };
      const prev = nodes[op.node.id];
      if (prev && op.keep) {
        if (mark(prev) !== mark(op.node)) {
          kept.add(prev.id);
          if ("content" in op.node && (!("content" in prev) || prev.content !== op.node.content)) unsaved.add(prev.id);
        }
        continue;
      }
      if (prev && op.was !== undefined) {
        // There still. A text's words go back in, unless they never left.
        if (!("content" in prev) || !("content" in op.node) || op.was === op.node.content) continue;
        op = { type: "set", id: prev.id, props: { content: op.node.content }, was: op.was };
      } else {
        nodes[op.node.id] = op.node;
        // Undone, it goes: emptied again where it had been, else as it is now.
        inverse.push(prev ? { type: "create", node: prev } : { type: "delete", id: op.node.id, seen: subtreeMark(op.node, nodes), ...(op.was === "" && "content" in op.node ? { was: op.node.content } : { saw: sawIn(op.node) }) });
        continue;
      }
    }
    const prev = nodes[op.id];
    if (!prev) {
      if (op.type === "set" && op.was !== undefined) gone.push(op.id);
      else if (op.type === "set" && op.seen) kept.add(op.id);
      continue;
    }
    if (op.type === "delete" && stays.all.has(op.id)) continue;
    if (op.type === "delete" && op.seen !== undefined && op.seen !== subtreeMark(prev, prev.parentId && removed.has(prev.parentId) ? doc.nodes : nodes, op.seen.startsWith("+"))) {
      kept.add(op.id);
      continue;
    }
    // A text emptied, and so deleted: what someone else has written in it since stays, in it.
    if (op.type === "delete" && op.was !== undefined && "content" in prev && lay(op.was, "", prev.content).text.trim()) op = { type: "set", id: op.id, props: { content: "" }, was: op.was };
    if (op.type === "delete") {
      delete nodes[op.id];
      const back: Extract<Op, { type: "create" }> = { type: "create", node: prev, ...destination(parentOf(prev)), was: op.was !== undefined || !("content" in prev) ? "" : prev.content };
      inverse.push(back);
      if (op.seen !== undefined) removed.set(op.id, back);
      continue;
    }
    const before: Props = { ...prev };
    const props: NodeProps & Props = { ...op.props };
    if (op.origin && op.props.parentId) Object.assign(props, shift({ ...prev, ...op.props }, op.origin, nodes[op.props.parentId]));
    if (op.seen && typeof props.content === "string" && !("content" in prev)) {
      kept.add(op.id);
      unsaved.add(op.id);
      delete props.content;
    }
    if (op.was !== undefined && typeof props.content === "string" && "content" in prev) {
      // Words that go back in by an Undo may be back already, by another one's.
      const both = layAgain(op.was, props.content, prev.content);
      // Older pages send no marks and cannot recover skipped words from the answer.
      if (both.length > MAX_TEXT && (op.seen || sent.type === "create")) {
        kept.add(op.id);
        unsaved.add(op.id);
        delete props.content;
        delete props.width;
        delete props.height;
      } else if (both.length <= MAX_TEXT && both !== props.content) {
        props.content = both;
        // The op's box was measured for the writer's own words: with somebody else's too it is as high as they are, and about as wide.
        props.height = textHeight(both, prev.fontSize);
        props.width = Math.max(Number(props.width ?? prev.width), Math.ceil(estimateTextWidth({ ...prev, content: both })));
      }
    }
    if (op.seen) {
      const fields = compared(prev, parentOf(prev));
      const measured = prev.type === "text" && (op.was !== undefined || "fontSize" in props || "fontFamily" in props || "fontWeight" in props);
      for (const group of parts(props, op.was !== undefined)) {
        if (asSeen(markPart(fields, group), op.seen[group[0]!])) {
          // The target is in the old group's axes. Carry the displacement across a fit.
          if (group[0] === "x" && op.at) {
            if (typeof props.x === "number") props.x += prev.x - op.at.x;
            if (typeof props.y === "number") props.y += prev.y - op.at.y;
          }
          continue;
        }
        if (group[0] === "x" && op.seen.to) {
          if (op.seen.to !== markPart(fields, group) && !measured) kept.add(op.id);
          delete props.x;
          delete props.y;
          continue;
        }
        // A text edit carries the measured box and aligned position. Keeping a newer box isn't a failed edit.
        if (measured && (group[0] === "width" || group[0] === "x" || group[0] === "name")) {
          for (const key of group) delete props[key];
          // Another writer measured their lines. Fit the merged lines while preserving their width and any manual height.
          if (group[0] === "width" && op.was !== prev.content && typeof props.content === "string" && prev.height === textHeight(prev.content, prev.fontSize)) {
            props.height = textHeight(props.content, prev.fontSize);
          }
          continue;
        }
        for (const key of group) {
          if (key in props && !same(before[key], props[key])) {
            kept.add(op.id);
            if (key === "content") unsaved.add(op.id);
          }
          delete props[key];
        }
      }
    }
    const old: NodeProps = {};
    for (const [key, value] of Object.entries(props)) {
      if (!same(before[key], value)) Object.assign(old, { [key]: before[key] });
    }
    if (!Object.keys(old).length) continue;
    const next: SceneNode = { ...prev, ...props };
    for (const [key, value] of Object.entries(props)) if (value === undefined) Reflect.deleteProperty(next, key);
    if (op.fit !== undefined && next.type === "group") {
      if (op.fit) next.fit = op.fit;
      else delete next.fit;
    }
    // A fit changes local coordinates without changing the position being marked. Subtracting the
    // shift again need not recover that number exactly, especially near zero.
    const positioned = old.x !== undefined || old.y !== undefined || old.parentId !== undefined || op.fit !== undefined;
    if (positioned) {
      delete next.place;
      if (op.place) next.place = op.place;
    }
    nodes[op.id] = next;
    const words = typeof old.content === "string";
    inverse.push({
      type: "set", id: op.id, props: old,
      ...seenProps(next, old, words, nodes),
      ...(positioned && (prev.place || next.place) && { place: prev.place ?? null }),
      ...(op.layout && { layout: op.layout }),
      ...(op.fit !== undefined && prev.type === "group" && { fit: prev.fit ?? null }),
      ...(words && { was: props.content }),
    });
  }
  // A new child, a kept child or a move out that couldn't run needs its ancestors, in either deletion order.
  const restored = new Set<Op>();
  if (removed.size) {
    for (const node of Object.values(nodes)) {
      let parent = node.parentId;
      while (parent && !nodes[parent]) {
        const back = removed.get(parent);
        if (!back) break;
        restored.add(back);
        nodes[parent] = back.node;
        kept.add(parent);
        parent = back.node.parentId;
      }
    }
  }
  return { doc: { ...doc, nodes }, inverse: inverse.reverse().filter((op) => !restored.has(op)), kept: [...kept], gone, unsaved: [...unsaved] };
}

/** Trim unchanged props and mark what the page saw, including earlier ops in the same batch. A gesture may already
 * have marked its start, before a remote change arrived. */
export function changesOnly(doc: Doc, ops: readonly Op[]): Op[] {
  const nodes: Record<string, SceneNode | undefined> = { ...doc.nodes };
  return ops.flatMap((op): Op[] => {
    if (op.type === "create") {
      if (!nodes[op.node.id]) nodes[op.node.id] = op.node;
      return [op.was === undefined ? { ...destination(nodes[op.node.parentId ?? ""]), ...op, keep: true } : op];
    }
    const node = nodes[op.id];
    if (!node) return op.seen !== undefined || op.was !== undefined ? [op] : [];
    if (op.type === "delete") {
      delete nodes[op.id];
      return [{ ...op, seen: op.seen ?? subtreeMark(node, nodes) }];
    }
    const prev: Props = { ...node };
    const props: NodeProps = op.seen ? op.props : Object.fromEntries(Object.entries(op.props).filter(([key, value]) => !same(prev[key], value)));
    if (!Object.keys(props).length) return [];
    const marked = op.seen ? op : { ...op, props, ...seenProps(node, props, op.was !== undefined, nodes) };
    const next = { ...node, ...props };
    if (props.x !== undefined || props.y !== undefined || props.parentId !== undefined) delete next.place;
    nodes[op.id] = next;
    return [marked];
  });
}
