import { cut } from "../../../packages/protocol/src/cut";
import { z } from "zod";
import { parts, vector } from "./vector";

const key = z.string().regex(/^[a-zA-Z0-9_-][\w.-]{0,79}$/).refine((s) => !(s in Object.prototype));
const kinds = ["board", "box", "text", "button", "input", "image", "calendar", "date", "popover", "instance", "vector"] as const;
export type Kind = typeof kinds[number];
export const maxDimension = 65536;
export const roundedWidth = "calc-size(max-content, round(up, size, 1px))";
export const limits = {
  layers: 6000, rendered: 12000, shapes: 12000, boards: 100, depth: 20,
  layout: 1_600_000, assets: 3_000_000, edit: 5_000_000, reply: 1_200_000,
} as const;
export const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const dimensions = z.number().int().min(64).max(maxDimension);
const coord = z.number().int().min(-1_000_000).max(1_000_000);
const position = z.strictObject({ x: coord, y: coord, width: dimensions, height: dimensions });
const styleNames = new Set([
  "display flex flexDirection flexWrap flexGrow flexShrink flexBasis alignSelf alignItems alignContent justifyContent gap rowGap columnGap",
  "padding paddingTop paddingRight paddingBottom paddingLeft paddingInline paddingBlock margin marginTop marginBottom marginLeft marginRight marginInline marginBlock",
  "width height minWidth minHeight maxWidth maxHeight position top right bottom left inset zIndex rotate boxSizing",
  "background backgroundColor backgroundImage backgroundPosition backgroundSize backgroundRepeat backdropFilter filter color borderRadius border borderWidth borderStyle borderColor opacity boxShadow",
  "outline outlineColor outlineWidth outlineStyle outlineOffset fontFeatureSettings fontVariantNumeric",
  ...["Top", "Right", "Bottom", "Left"].map((edge) => ["", "Width", "Style", "Color"].map((prop) => "border" + edge + prop).join(" ")),
  "borderTopLeftRadius borderTopRightRadius borderBottomLeftRadius borderBottomRightRadius",
  "fontSize fontFamily fontWeight fontStyle fontSynthesis WebkitFontSmoothing MozOsxFontSmoothing textAlign textTransform textDecoration lineHeight letterSpacing whiteSpace objectFit aspectRatio overflow overflowWrap wordBreak",
].flatMap((line) => line.split(" ")));
const cssFunctions = new Set([
  "calc", "calc-size", "round", "min", "max", "clamp", "fit-content", "blur", "saturate",
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "light-dark",
  "linear-gradient", "radial-gradient", "conic-gradient", "repeating-linear-gradient", "repeating-radial-gradient", "repeating-conic-gradient",
]);
/** The letters of a name in any script: Hindi and Thai write vowels as marks (`\p{M}`), Sinhala and Persian join and part letters. */
const letters = String.raw`\p{L}\p{M}\u200c\u200d`;
const call = new RegExp(String.raw`([${letters}\w-]+)\s*\(`, "gu");
/** Whether every function in a value is one of those. A minus before a bracket is no name. */
const onlyKnown = (value: string) => [...value.matchAll(call)].every(([, name]) => name === "-" || cssFunctions.has(name!.toLowerCase()));
const known = "Use colors, gradients or sizing functions.";
const variable = /var\(\s*--([\w.-]+)\s*\)/g;
const css = z.union([
  z.number().min(-10000).max(10000),
  z.string().min(1).max(200).normalize().regex(new RegExp(`^[${letters}\\w #$%.,()+/'"-]+$`, "u"))
    .refine((s) => !/\d{6}|\d[eE][+-]?\d/.test(s.replace(/#[a-f0-9]{3,8}/gi, "")))
    .refine((s) => onlyKnown(s.replace(variable, "0")), known),
]);
const styleKey = z.string().refine((k) => styleNames.has(k));
const style = z.record(styleKey, css);
export const maxScreenshot = 850_000;
export const picture = z.string().max(400000).regex(/^data:image\/(png|jpeg|webp|gif);base64,[\w+/]+=*$/);
const reference = z.string().regex(/^asset-\d+$/);
const image = z.union([reference, picture]);
const font = z.string().max(400000).regex(/^data:font\/woff2;base64,d09GM[g-v][\w+/]+=*$/);
const family = z.string().trim().normalize().regex(new RegExp(`^[\\p{L}\\d][${letters}\\d _-]{0,63}$`, "u"));
export const firstFamily = (list: string) => list.split(",")[0]!.trim().replace(/^['"]|['"]$/g, "").trim().normalize();
const weight = z.string().regex(/^[1-9]00$/);
const asset = z.union([picture, font]);
const fields = z.strictObject({
  name: z.string().trim().min(1).max(100),
  text: z.string().max(16000),
  src: image.optional(),
  fill: image.optional(),
  frame: position.optional(),
  autoHeight: z.boolean().optional(),
  vector: vector.optional(),
  component: z.boolean().optional(),
  hidden: z.boolean().optional(),
  locked: z.boolean().optional(),
  source: key.optional(),
  bind: key.optional(),
  to: key.optional(),
  input: z.enum(["text", "email", "password"]).optional(),
});
const base = fields.extend({ id: key, kind: z.enum(kinds), style });
export type Layer = z.infer<typeof base> & { children: Layer[] };
export type Frame = z.infer<typeof position>;
export type Style = Layer["style"];
export const container = (n: Layer) => n.kind === "board" || n.kind === "box";
const layer = (depth: number): z.ZodType<Layer> => base.extend({
  children: depth === 0 ? z.array(z.never()).max(0) : z.array(layer(depth - 1)).max(limits.layers),
});
const node = layer(limits.depth);
const values = z.record(key, z.string().max(16000));
const design = z.strictObject({
  boards: z.array(node).max(limits.boards),
  tokens: z.record(key, css),
  data: values,
  assets: z.record(reference, asset).default({}),
  fonts: z.record(family, z.record(weight, z.union([reference, font]))).default({}),
});
export type Design = z.infer<typeof design>;
export const blank = (): Design => ({ boards: [], tokens: {}, data: {}, assets: {}, fonts: {} });
/** A token's value as it was typed: a number stays one, as React adds px only to numbers. */
export const tokenValue = (value: string | number) => typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : typeof value === "string" ? value.trim() : value;
export const uid = () => crypto.randomUUID();
export const layerId = () => uid().replaceAll("-", "").slice(0, 22);
export function layers(nodes: Layer[]) {
  const list: Layer[] = [];
  function visit(n: Layer) {
    list.push(n);
    n.children.forEach(visit);
  }
  nodes.forEach(visit);
  return list;
}
export const canLink = (n: Layer) => ["vector", "box", "image", "text", "button"].includes(n.kind);

function findLayer(doc: Design, id: string) {
  type Position = { node: Layer; board: Layer; parent: Layer | undefined; siblings: Layer[]; index: number; lock: Layer | undefined };
  function find(siblings: Layer[], root?: Layer, parent?: Layer, ancestor?: Layer): Position | undefined {
    for (const [index, node] of siblings.entries()) {
      const board = root ?? node;
      const lock = ancestor ?? (node.locked ? node : undefined);
      if (node.id === id) return { node, board, parent, siblings, index, lock };
      if (node.children.length) {
        const match = find(node.children, board, node, lock);
        if (match) return match;
      }
    }
  }
  return find(doc.boards);
}

export function lockedBy(doc: Design, id: string) {
  return findLayer(doc, id)?.lock;
}

export function locate(doc: Design, id: string) {
  const found = findLayer(doc, id);
  if (!found) throw new Error("Layer not found. Read the design again.");
  return found;
}

/** What a layer is drawn as: an instance, as its component. */
export const drawnAs = (doc: Design, n: Layer): Layer => (n.source ? locate(doc, n.source).node : n);
/** Whether a layer has words of its own: a container draws only what is in it. */
export const hasText = (doc: Design, n: Layer): boolean => !container(drawnAs(doc, n)) && drawnAs(doc, n).kind !== "vector";

/** The text a layer shows: the shared data it is bound to, or its own. An instance without either shows its component's. */
export function shownText(doc: Design, n: Layer, source = drawnAs(doc, n)) {
  const bind = n.bind ?? (n.text ? undefined : source.bind);
  return bind ? doc.data[bind]! : n.text || source.text;
}

export function moveTo(doc: Design, id: string, target: string, side: "before" | "after" | "inside"): Op | undefined {
  if (target === id) return;
  const from = locate(doc, id);
  if (from.lock) return;
  const dest = locate(doc, target);
  const parent = side === "inside" ? dest.node : dest.parent;
  const locked = dest.lock && (side === "inside" || dest.lock !== dest.node);
  if (parent && (!container(parent) || locked || layers([from.node]).some((n) => n.id === parent.id))) return;
  if (!!from.parent !== !!parent) return;
  if (side === "inside") return { type: "move", id, parent: target };
  const index = dest.index + Number(side === "after") - Number(from.parent?.id === parent?.id && from.index < dest.index);
  return { type: "move", id, parent: parent?.id ?? null, index };
}

export function make(kind: Kind, name: string, props: Partial<Layer> = {}): Layer {
  return { id: layerId(), kind, name, text: "", style: {}, children: [], ...props };
}

export function artboard(doc: Design, name: string, width = 390, height = 844, children: Layer[] = []) {
  return make("board", name, {
    frame: { x: right(doc), y: 0, width, height },
    style: { display: "flex", flexDirection: "column", gap: 16, padding: 24, background: "#ffffff", color: "#191922" },
    children,
  });
}

const right = (doc: Design) => Math.max(0, ...doc.boards.map(({ frame: f }) => f!.x + f!.width + 80));
/** Copies of these layers, but of one inside another only with that. A copied link to, or instance of, a layer copied with it follows that copy; any other keeps the original. */
export function duplicate(doc: Design, chosen: string[]) {
  let x = right(doc);
  const all = [...new Set(chosen)].map((id) => locate(doc, id));
  const inside = new Set(all.flatMap((f) => layers(f.node.children)));
  const ops = all.filter((f) => !inside.has(f.node)).map(({ node, parent, index }, i, tops) => {
    // An artboard goes after all the others, in the order given. Another layer goes right after its own, past the copies already put in before that.
    const moved = tops.slice(0, i).filter((f) => f.parent === parent && (!parent || f.index < index)).length;
    const copy: Layer = JSON.parse(JSON.stringify(node));
    copy.name = cut(copy.name, 95) + " copy";
    if (copy.frame) {
      copy.frame.x = x;
      x += copy.frame.width + 80;
    }
    return { type: "insert" as const, parent: parent?.id ?? null, index: (parent ? index + 1 : doc.boards.length) + moved, node: copy };
  });
  const copies = layers(ops.map((op) => op.node));
  const ids = new Map(copies.map((n) => [n.id, layerId()]));
  for (const n of copies) {
    n.id = ids.get(n.id)!;
    if (n.source) n.source = ids.get(n.source) ?? n.source;
    if (n.to) n.to = ids.get(n.to) ?? n.to;
  }
  return ops;
}

const place = { parent: key.nullable(), index: z.number().int().min(0).max(limits.layers).optional() };
const op = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("insert"), ...place, node }),
  z.strictObject({ type: z.literal("move"), id: key, ...place }),
  z.strictObject({ type: z.literal("remove"), id: key }),
  z.strictObject({ type: z.literal("convert"), id: key, kind: z.enum(["text", "button", "input"]) }),
  z.strictObject({ type: z.literal("style"), id: key, style: z.record(styleKey, css.nullable()) }),
  z.strictObject({ type: z.literal("asset"), ref: reference, data: picture }),
  z.strictObject({ type: z.literal("set"), id: key, fields: fields.partial().extend({ bind: key.nullish(), to: key.nullish(), fill: image.nullish() }) }),
  z.strictObject({ type: z.literal("font"), family, weight, value: font.nullable() }),
  z.strictObject({ type: z.literal("token"), key, value: css.nullable() }),
  z.strictObject({ type: z.literal("data"), values }),
]);
export type Op = z.infer<typeof op>;
export function drawing(request: string, ops: Op[]) {
  const added = ops.flatMap((op) => op.type === "insert" ? [op.node.id] : []);
  const changed = ops.flatMap((op) => "id" in op && op.type !== "remove" ? [op.id] : []);
  return { request, added, changed };
}

const batch = z.array(op).min(1).max(400);
export function usage(doc: Design) {
  return {
    layers: layers(doc.boards).length,
    layout: bytes({ ...doc, assets: {} }),
    assets: Object.values(doc.assets).reduce((sum, file) => sum + file.length, 0),
  };
}

export function checkCapacity({ layers: count, layout: size, assets }: ReturnType<typeof usage>) {
  if (count > limits.layers) throw new Error("This page would have " + count + " layers. Keep up to " + limits.layers + " per page.");
  if (size > limits.layout) throw new Error("The layout exceeds " + limits.layout / 1000000 + " MB. Put some artboards on another page.");
  if (assets > limits.assets) throw new Error("Images and fonts exceed " + limits.assets / 1000000 + " MB. Use smaller files or a separate page.");
}

export function checkSize(value: unknown) {
  if (bytes(value) > limits.edit) throw new Error("The edit exceeds " + limits.edit / 1000000 + " MB. Import fewer layers at a time.");
}

function collectAssets(doc: Design, list: Layer[]) {
  const used: Design["assets"] = {};
  const refs = new Map<string, string>();
  let next = 1, total = 0;
  function take(value: string, kind: "image" | "font") {
    const data = value.startsWith("data:") ? value : doc.assets[value];
    if (!data?.startsWith("data:" + kind + "/")) throw new Error("Missing " + kind + ". Include its data in this edit.");
    const known = refs.get(data);
    if (known) return known;
    total += data.length;
    while (doc.assets["asset-" + next] || used["asset-" + next]) next++;
    const ref = value.startsWith("data:") ? "asset-" + next++ : value;
    refs.set(data, ref);
    used[ref] = data;
    return ref;
  }
  for (const n of list) {
    if (n.src) n.src = take(n.src, "image");
    if (n.fill) n.fill = take(n.fill, "image");
  }
  for (const faces of Object.values(doc.fonts)) {
    for (const [w, value] of Object.entries(faces)) faces[w] = take(value, "font");
  }
  doc.assets = used;
  return total;
}

export function tokenNames(value: string | number) {
  if (typeof value !== "string") return [];
  return value.startsWith("$") ? [value.slice(1)] : Array.from(value.matchAll(variable), (m) => m[1]!);
}

export function resolveValue(tokens: Style, value: string | number) {
  function lookup(name: string) {
    if (!Object.hasOwn(tokens, name)) throw new Error("Missing design token --" + name + ".");
    return tokens[name]!;
  }
  if (typeof value !== "string") return value;
  return value.startsWith("$") ? lookup(value.slice(1)) : value.replace(variable, (_, k: string) => String(lookup(k)));
}

const literal = (value: string | number) => typeof value !== "string" || !value.includes("var(");

/** A value as it is drawn and exported. Undefined for one that readDesign refuses: a page kept from before may still have it. */
export function drawnValue(tokens: Style, value: string | number) {
  const resolved = resolveValue(tokens, value);
  return onlyKnown(String(resolved)) ? resolved : undefined;
}

/**
 * A kept design as it is drawn, in place: without the tokens and styles an earlier version took and readDesign refuses,
 * over which it wouldn't open and no edit would be taken. What names a token that was never there stays.
 */
export function asDrawn(doc: Design): Design {
  const gone = new Set(Object.entries(doc.tokens).flatMap(([name, v]) => literal(v) && css.safeParse(v).success ? [] : [name]));
  const refused = (v: string | number) => {
    const names = tokenNames(v);
    return names.some((name) => gone.has(name)) || names.every((name) => Object.hasOwn(doc.tokens, name)) && drawnValue(doc.tokens, v) === undefined;
  };
  for (const { style, vector } of layers(doc.boards)) {
    for (const [prop, v] of Object.entries(style)) if (refused(v)) delete style[prop];
    if (vector) for (const { attrs } of parts(vector)) for (const paint of ["fill", "stroke"]) if (attrs[paint] && refused(attrs[paint])) attrs[paint] = "none";
  }
  for (const name of gone) delete doc.tokens[name];
  // Kept from before family names were normalized.
  const fonts: Design["fonts"] = {};
  for (const [name, faces] of Object.entries(doc.fonts ?? {})) fonts[name.normalize()] = { ...faces, ...fonts[name.normalize()] };
  doc.fonts = fonts;
  return doc;
}

export function filters(value: string | number = "none") {
  if (value === "none") return { blur: 0, saturation: 100 };
  const match = /^(?:blur\((\d{1,2})px\)(?: +saturate\((\d{1,3})%\))?|saturate\((\d{1,3})%\))$/.exec(String(value));
  const blur = Number(match?.[1] ?? 0), saturation = Number(match?.[2] ?? match?.[3] ?? 100);
  if (!match || blur > 20 || saturation > 200) throw new Error("Use blur of 0 to 20px and saturation of 0 to 200%.");
  return { blur, saturation };
}

export function readDesign(input: unknown): Design {
  const doc = design.parse(input);
  const list = layers(doc.boards);
  for (const value of Object.values(doc.tokens)) if (!literal(value)) throw new Error("Token values must be literal.");
  const assets = collectAssets(doc, list);
  checkCapacity({ layers: list.length, layout: bytes({ ...doc, assets: {} }), assets });
  const byId = new Map(list.map((n) => [n.id, n]));
  if (byId.size !== list.length) throw new Error("Every layer needs a unique ID.");
  let rendered = 0;
  let characters = 2_000_000;
  let graphics = 0;
  function visit(n: Layer, depth: number) {
    if (depth > limits.depth) throw new Error("Too many nested layers or circular instances.");
    if (n.kind !== "instance" && ++rendered > limits.rendered) throw new Error("A page can display up to " + limits.rendered + " layers including component contents.");
    characters -= n.bind ? doc.data[n.bind]?.length ?? 0 : n.text.length;
    if (characters < 0) throw new Error("Too much repeated content. Use fewer instances or smaller images.");
    if ((depth === 0) !== (n.kind === "board") || (n.kind === "board") !== !!n.frame) throw new Error("Only artboards go on the canvas.");
    if (!container(n) && n.children.length) throw new Error("Add children to an artboard or container.");
    if ((n.kind === "vector") !== !!n.vector) throw new Error("A vector layer needs an SVG.");
    if (n.vector) for (const part of parts(n.vector)) {
      if (++graphics > limits.shapes) throw new Error("Too many repeated vector shapes.");
      for (const paint of [part.attrs.fill, part.attrs.stroke]) if (paint && drawnValue(doc.tokens, paint) === undefined) throw new Error(known);
    }
    if (n.autoHeight && !n.frame) throw new Error("Only artboards can fit their contents.");
    if (container(n) && (n.text || n.bind)) throw new Error("Add a text layer inside this container.");
    if (n.input && n.kind !== "input") throw new Error("An input type belongs on an input layer.");
    if ((n.kind === "image") !== !!n.src) throw new Error("Choose a PNG, WebP, GIF or JPEG for the image.");
    if (n.to && (!canLink(n) || byId.get(n.to)?.kind !== "board")) throw new Error("Choose an existing artboard for the interaction.");
    if (n.bind && !Object.hasOwn(doc.data, n.bind)) throw new Error("This data field is in use or missing.");
    if (n.component && (n.kind === "board" || n.kind === "instance")) throw new Error("Choose a layer as the component.");
    if ((n.kind === "instance") !== !!n.source) throw new Error("Only instances have a component source.");
    for (const [prop, v] of Object.entries(n.style)) {
      // Again as it is drawn: a token's value joins what stands around it.
      const resolved = drawnValue(doc.tokens, v);
      if (resolved === undefined) throw new Error(known);
      if (prop === "backgroundImage" && resolved !== "none" && !/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/.test(String(resolved))) throw new Error("Choose an image fill or a gradient.");
      if (prop === "position" && resolved !== "relative" && resolved !== "absolute" && resolved !== "static") throw new Error("Position must be relative, absolute or static.");
      if (prop === "backdropFilter" || prop === "filter") filters(resolved);
    }
    if (n.source) {
      const source = byId.get(n.source);
      if (!source?.component) throw new Error("This component is missing or still in use.");
      visit(source, depth + 1);
    }
    for (const child of n.children) visit(child, depth + 1);
  }
  for (const board of doc.boards) visit(board, 0);
  return doc;
}

/** Where a layer has its fill: imported ones may have a backgroundColor, and the later of two is drawn. */
export const fillOf = (n: Layer) => Object.keys(n.style).findLast((key) => key === "background" || key === "backgroundColor") ?? "background";

/** Whether `key` is a part of the value `whole` that the inspector has a row for, as Side padding is of Padding. */
const isPart = (key: string, whole: string) => whole === "borderRadius" ? /^border.+Radius$/.test(key)
  : key.startsWith(whole) && /^(padding(Inline|Block)|flex(Grow|Shrink)|border(Top|Right|Bottom|Left)(Width|Style|Color)?)$/.test(key);

/** An instance's own styles over its component's. A whole value that only the instance has goes under the component's parts of it: those stay until it has its own, which goes in the same place. */
export function styleOver(component: Style, own: Style): Style {
  const style: Style = {};
  for (const [key, value] of Object.entries(component)) {
    // With both its own, they are drawn in its own order.
    const its = Object.entries(own).filter(([name]) => name === key || (!(name in component) && isPart(key, name)));
    Object.assign(style, Object.fromEntries(its), !(key in own) && { [key]: value });
  }
  return Object.assign(style, own);
}

export function apply(doc: Design, changes: Op[]): Design {
  checkSize(changes);
  const next: Design = { ...JSON.parse(JSON.stringify({ ...doc, assets: {} })), assets: { ...doc.assets } };
  for (const change of batch.parse(changes)) {
    const parent = "parent" in change && change.parent;
    if (parent && lockedBy(next, parent)) throw new Error("Unlock the destination first.");
    if ("id" in change) {
      const lock = lockedBy(next, change.id);
      const unlocking = change.type === "set" && change.fields.locked === false && Object.keys(change.fields).length === 1;
      if (lock && !(lock.id === change.id && unlocking)) throw new Error("Unlock " + lock.name + " first.");
      if (change.type === "remove" && layers(locate(next, change.id).node.children).some((child) => child.locked)) {
        throw new Error("Unlock the layers inside before deleting this group.");
      }
    }
    if (change.type === "data") next.data = change.values;
    else if (change.type === "asset") {
      if (next.assets[change.ref] && next.assets[change.ref] !== change.data) throw new Error("This image reference is already in use.");
      next.assets[change.ref] = change.data;
    } else if (change.type === "font") {
      const faces = { ...next.fonts[change.family] };
      if (change.value === null) delete faces[change.weight];
      else faces[change.weight] = change.value;
      if (Object.keys(faces).length) next.fonts[change.family] = faces;
      else delete next.fonts[change.family];
    } else if (change.type === "token") {
      if (change.value === null) delete next.tokens[change.key];
      else next.tokens[change.key] = change.value;
    } else if (change.type === "insert" || change.type === "move") {
      const from = change.type === "move" ? locate(next, change.id) : null;
      const n = change.type === "insert" ? change.node : from!.node;
      if (from) from.siblings.splice(from.index, 1);
      const dest = change.parent === null ? next.boards : locate(next, change.parent).node.children;
      dest.splice(change.index ?? dest.length, 0, n);
    } else {
      const { node, siblings, index } = locate(next, change.id);
      if (change.type === "remove") siblings.splice(index, 1);
      else if (change.type === "convert") {
        if (!["text", "button", "input"].includes(node.kind)) throw new Error("Choose a text layer, button or input.");
        if (node.to && change.kind === "input") throw new Error("Remove the prototype link first.");
        node.kind = change.kind;
        if (node.kind !== "input") delete node.input;
      } else if (change.type === "set") {
        const { bind, to, fill, ...rest } = change.fields;
        if (fill === null) delete node.fill;
        else if (fill) node.fill = fill;
        Object.assign(node, rest);
        if (bind === null) delete node.bind;
        else if (bind) node.bind = bind;
        if (to === null) delete node.to;
        else if (to) node.to = to;
      } else for (const [k, v] of Object.entries(change.style)) {
        if (v === null) delete node.style[k];
        else {
          // A new whole value goes under the parts already there: the later is drawn.
          const parts = k in node.style ? [] : Object.entries(node.style).filter(([key]) => isPart(key, k));
          for (const [key] of parts) delete node.style[key];
          Object.assign(node.style, { [k]: v }, Object.fromEntries(parts));
        }
      }
    }
  }
  return readDesign(next);
}

/** Whether two values of a design are the same. An open page isn't sent a change of the order of keys, but for a style's, which is drawn by it. */
function same(a: unknown, b: unknown, ordered = false): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x), others = Object.keys(y);
  return keys.length === others.length && keys.every((k, i) => (ordered ? others[i] === k : Object.hasOwn(y, k)) && same(x[k], y[k], k === "style"));
}

/** `doc` with `changes`, or nothing where they leave it as it was. The revision goes up only for the former, in the file and at once on the page. */
export function edited(doc: Design, changes: Op[]): Design | undefined {
  // As the file gets them: what holds undefined isn't sent.
  const next = apply(doc, JSON.parse(JSON.stringify(changes)));
  return same(next, readDesign(doc)) ? undefined : next;
}
