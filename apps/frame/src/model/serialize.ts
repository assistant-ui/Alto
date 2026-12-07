import { generateKeyBetween } from "fractional-indexing";
import { z } from "zod";
import type { ClipboardData } from "./commands";
import type { Doc, SceneNode } from "./types";

const finite = z.number();
const size = z.number().min(0);
const unit = z.number().min(0).max(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const fill = z.object({ color, opacity: unit });
const stroke = z.object({ color, opacity: unit, width: size });
const vec = z.object({ x: finite, y: finite });

const base = {
  id: z.string().min(1),
  parentId: z.string().min(1).nullable(),
  index: z.string().min(1),
  name: z.string(),
  x: finite,
  y: finite,
  width: size,
  height: size,
  rotation: finite,
  opacity: unit,
  visible: z.boolean(),
  locked: z.boolean(),
};
const painted = { ...base, fills: z.array(fill), strokes: z.array(stroke) };

const nodeSchema = z.discriminatedUnion("type", [
  z.object({
    ...painted,
    type: z.literal("frame"),
    cornerRadius: size,
    layoutDirection: z.enum(["none", "horizontal", "vertical"]),
    layoutGap: finite,
    layoutPadding: size,
    clipsContent: z.boolean(),
  }),
  z.object({ ...painted, type: z.literal("rect"), cornerRadius: size }),
  z.object({ ...painted, type: z.literal("ellipse") }),
  z.object({ ...painted, type: z.literal("line") }),
  z.object({
    ...painted,
    type: z.literal("path"),
    points: z.array(z.object({ x: finite, y: finite, in: vec.optional(), out: vec.optional() })),
    closed: z.boolean(),
  }),
  z.object({
    ...painted,
    type: z.literal("text"),
    content: z.string(),
    fontFamily: z.enum(["sans", "serif", "mono"]),
    fontSize: z.number().positive(),
    fontWeight: z.number().int().min(100).max(900),
    align: z.enum(["left", "center", "right"]),
  }),
  z.object({ ...base, type: z.literal("group") }),
]);

const docSchema = z.object({
  version: z.literal(1),
  nodes: z.record(z.string(), nodeSchema),
  viewport: z.object({ x: finite, y: finite, zoom: z.number().positive() }),
});

const clipboardSchema = z.object({
  kind: z.literal("frame/nodes"),
  version: z.literal(1),
  roots: z.array(z.string()),
  sourceParents: z.record(z.string(), z.string().nullable()),
  nodes: z.array(nodeSchema),
});

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function isValidIndex(key: string): boolean {
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/** Structural problems zod can't see: ids, parents and order keys. */
function treeError(nodes: Record<string, SceneNode>): string | undefined {
  for (const [key, node] of Object.entries(nodes)) {
    if (node.id !== key) return `node ${key} has id ${node.id}`;
    if (!isValidIndex(node.index)) return `node ${key} has an invalid order key`;
    if (node.parentId === null) continue;
    const parent = nodes[node.parentId];
    if (!parent) return `node ${key} points to a missing parent`;
    if (parent.type !== "frame" && parent.type !== "group") return `node ${key} is inside a ${parent.type}`;
    const seen = new Set([key]);
    for (let p: SceneNode | undefined = parent; p; p = p.parentId === null ? undefined : nodes[p.parentId]) {
      if (seen.has(p.id)) return `node ${key} is inside itself`;
      seen.add(p.id);
    }
  }
  return undefined;
}

function zodError(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.join(".") || "document"}: ${issue.message}` : "invalid document";
}

export function serialize(doc: Doc): string {
  return JSON.stringify(doc);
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
