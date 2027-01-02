import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import { FONT_FAMILIES, LAYOUT_DIRECTIONS, TEXT_ALIGNS, type ClipboardData, type Doc, type Op, type SceneNode, type Viewport } from "./types";

const finite = z.number();
const size = z.number().min(0);
const unit = z.number().min(0).max(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const fill = z.object({ color, opacity: unit });
const stroke = z.object({ color, opacity: unit, width: size });
const vec = z.object({ x: finite, y: finite });
// newId()'s ids only: nodes are keys of a plain object, where an id like "__proto__" would replace its prototype.
const nodeId = z.string().regex(/^[0-9a-z]{16}$/);
// Caps far past anything drawn by hand, so one node stays small. The file's total is the backend's (host.ts MAX_SIZE).
export const MAX_TEXT = 100_000;
const MAX_POINTS = 10_000;
const MAX_PAINTS = 100;
const MAX_LABEL = 1000;

const base = {
  id: nodeId,
  place: vec.optional(),
  parentId: nodeId.nullable(),
  index: z.string().min(1).max(MAX_LABEL),
  name: z.string().max(MAX_LABEL),
  x: finite,
  y: finite,
  width: size,
  height: size,
  rotation: finite,
  opacity: unit,
  visible: z.boolean(),
  locked: z.boolean(),
};
const painted = { ...base, fills: z.array(fill).max(MAX_PAINTS), strokes: z.array(stroke).max(MAX_PAINTS) };

const frameProps = {
  cornerRadius: size,
  layoutDirection: z.enum(LAYOUT_DIRECTIONS),
  layoutGap: finite,
  layoutPadding: size,
  clipsContent: z.boolean(),
};
const pathProps = { points: z.array(z.object({ x: finite, y: finite, in: vec.optional(), out: vec.optional() })).max(MAX_POINTS), closed: z.boolean() };
const textProps = {
  content: z.string().max(MAX_TEXT),
  fontFamily: z.enum(FONT_FAMILIES),
  fontSize: z.number().positive(),
  fontWeight: z.number().int().min(100).max(900),
  align: z.enum(TEXT_ALIGNS),
};

const fit = z.object({ box: vec, origin: vec });
const nodeSchema = z.discriminatedUnion("type", [
  z.object({ ...painted, type: z.literal("frame"), ...frameProps }),
  z.object({ ...painted, type: z.literal("rect"), cornerRadius: size }),
  z.object({ ...painted, type: z.literal("ellipse") }),
  z.object({ ...painted, type: z.literal("line") }),
  z.object({ ...painted, type: z.literal("path"), ...pathProps }),
  z.object({ ...painted, type: z.literal("text"), ...textProps }),
  z.object({ ...base, type: z.literal("group"), fit: fit.optional() }),
]);

/**
 * What a `set` op may carry: any settable property of any node type, each checked on its own. Whether they fit the
 * node's type is the node's own check once the op ran (parseNode).
 */
const propsSchema = z.strictObject({ ...painted, ...frameProps, ...pathProps, ...textProps }).omit({ id: true, place: true }).partial();

const opSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("create"), node: nodeSchema, was: z.string().max(MAX_TEXT).optional(), keep: z.literal(true).optional(), origin: vec.optional() }),
  z.object({ type: z.literal("delete"), id: nodeId, seen: z.string().max(100).optional(), saw: z.string().max(100).optional(), was: z.string().max(MAX_TEXT).optional() }),
  z.object({ type: z.literal("set"), id: nodeId, props: propsSchema, at: vec.optional(), place: vec.nullish(), fit: fit.nullish(), layout: z.object({ id: nodeId, mark: z.string().max(100) }).optional(), origin: vec.optional(), seen: z.record(z.string(), z.string().max(100)).optional(), was: z.string().max(MAX_TEXT).optional() }),
]);

const viewportSchema = z.object({ x: finite, y: finite, zoom: z.number().positive() });

const docSchema = z.object({
  version: z.literal(1),
  nodes: z.record(z.string(), nodeSchema),
  viewport: viewportSchema,
});

const clipboardSchema = z.object({
  kind: z.literal("frame/nodes"),
  version: z.literal(1),
  roots: z.array(z.string()),
  sourceParents: z.record(z.string(), z.string().nullable()),
  nodes: z.array(nodeSchema),
});

type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isValidIndex(key: string): boolean {
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/** Structural problems zod can't see: ids, parents and order keys. Answers the first, or undefined for a sound tree. */
export function treeError(nodes: Record<string, SceneNode>): string | undefined {
  const entries = Object.entries(nodes);
  for (const [key, node] of entries) {
    if (node.id !== key) return `node ${key} has id ${node.id}`;
    if (!isValidIndex(node.index)) return `node ${key} has an invalid order key`;
    if (node.parentId === null) continue;
    const parent = nodes[node.parentId];
    if (!parent) return `node ${key} points to a missing parent`;
    if (parent.type !== "frame" && parent.type !== "group") return `node ${key} is inside a ${parent.type}`;
    // A sound tree has fewer ancestors than nodes: a walk longer than that, or back to the node, runs in a loop.
    let depth = 0;
    for (let p: SceneNode | undefined = parent; p; p = p.parentId === null ? undefined : nodes[p.parentId]) {
      if (p.id === key || ++depth > entries.length) return `node ${key} is inside itself`;
    }
  }
  return undefined;
}

function zodError(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.join(".") || "document"}: ${issue.message}` : "invalid document";
}

/** Parses and validates a saved document. Never throws. */
export function parseDoc(json: string): ParseResult<Doc> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: "not valid JSON" };
  }
  const result = docSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: zodError(result.error) };
  const doc: Doc = result.data;
  const error = treeError(doc.nodes);
  return error ? { ok: false, error } : { ok: true, value: doc };
}

/** Reads a batch of ops from a peer: each op's shape and every value it carries. Never throws. */
export function parseOps(raw: unknown): ParseResult<Op[]> {
  const result = z.array(opSchema).safeParse(raw);
  return result.success ? { ok: true, value: result.data } : { ok: false, error: zodError(result.error) };
}

/** Checks one node whole, a property of another node type included (a `set` can carry one). */
export function parseNode(raw: unknown): ParseResult<SceneNode> {
  const result = nodeSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: zodError(result.error) };
  const node: SceneNode = result.data;
  const foreign = Object.keys(raw as object).find((key) => !(key in node));
  return foreign ? { ok: false, error: `${foreign}: not a property of a ${node.type}` } : { ok: true, value: node };
}

/** The path of the first key that was `sent` and isn't in what was `read` of it ("strokes.0.dash"): the schemas leave out what they don't know. */
export function leftOut(sent: unknown, read: unknown): string | undefined {
  if (typeof sent !== "object" || sent === null) return undefined;
  for (const [key, value] of Object.entries(sent)) {
    if (!Object.hasOwn(read as object, key)) return key;
    const inner = leftOut(value, (read as Record<string, unknown>)[key]);
    if (inner) return `${key}.${inner}`;
  }
  return undefined;
}

/** Parses a viewport saved on this device; undefined for anything else. */
export function parseViewport(json: string): Viewport | undefined {
  try {
    const result = viewportSchema.safeParse(JSON.parse(json));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parses clipboard text written by `copyNodes`; anything else is rejected. Pasted text can come from anywhere, so the
 * nodes get the document's tree checks too: copyNodes writes each root at the top (parentId null), and a node that is
 * its own ancestor would never stop being cloned.
 */
export function parseClipboard(text: string): ClipboardData | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return undefined;
  }
  const result = clipboardSchema.safeParse(raw);
  if (!result.success) return undefined;
  const clip: ClipboardData = result.data;
  const nodes = Object.fromEntries(clip.nodes.map((n) => [n.id, n]));
  const isWellFormed =
    Object.keys(nodes).length === clip.nodes.length && clip.roots.every((id) => nodes[id]?.parentId === null) && !treeError(nodes);
  return isWellFormed ? clip : undefined;
}
