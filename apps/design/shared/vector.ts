import { z } from "zod";

const tags = z.enum(["svg", "g", "mask", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]);
const names = z.enum([
  "id", "viewBox", "x", "y", "width", "height", "d", "points", "r", "cx", "cy", "rx", "ry", "x1", "x2", "y1", "y2",
  "transform", "opacity", "fill", "fillOpacity", "fillRule", "stroke", "strokeWidth", "strokeOpacity", "strokeLinecap",
  "strokeLinejoin", "strokeDasharray", "strokeDashoffset", "mask", "maskUnits", "preserveAspectRatio",
]);
export type Shape = { tag: z.infer<typeof tags>; attrs: Record<string, string>; children: Shape[] };
const paint = /^(?:#[a-f\d]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla|oklch)\([\d.% ,/+-]+\)|var\(--[\w.-]+\)|\$[\w.-]+)$/i;
const attributes = z.record(z.string(), z.string()).refine((attrs) => Object.entries(attrs).every(([key, v]) => {
  if (!names.safeParse(key).success) return false;
  if (key === "d") return v.length <= 300000 && /^[MmLlHhVvCcSsQqTtAaZzeE\d\s.,+-]+$/.test(v);
  if (key === "points") return v.length <= 300000 && /^[eE\d\s.,+-]+$/.test(v);
  if (v.length > 200) return false;
  if (key === "id") return /^[\w-]+$/.test(v);
  if (key === "mask") return /^url\(#[\w-]+\)$/.test(v);
  if (key === "transform") return /^(?:(?:translate|scale|rotate|matrix|skewX|skewY)\([\d., eE+-]+\)\s*)+$/.test(v);
  if (key === "fill" || key === "stroke") return paint.test(v);
  return /^[\w., %+-]+$/.test(v);
}), "Unsupported vector attribute.");

function shape(depth: number): z.ZodType<Shape> {
  return z.strictObject({ tag: tags, attrs: attributes, children: depth ? z.array(shape(depth - 1)).max(2000) : z.array(z.never()).max(0) });
}
export const vector = shape(12).refine((s) => s.tag === "svg" && parts(s).length <= 3000, "Use an SVG with up to 3,000 shapes.");

export function parts(root: Shape): Shape[] {
  return [root, ...root.children.flatMap(parts)];
}

export function resolveShape(shape: Shape, prefix: string, resolve: (value: string) => string): Shape {
  const attrs = { ...shape.attrs };
  if (attrs.id) attrs.id = prefix + attrs.id;
  if (attrs.mask) attrs.mask = attrs.mask.replace("#", "#" + prefix);
  if (attrs.fill) attrs.fill = resolve(attrs.fill);
  if (attrs.stroke) attrs.stroke = resolve(attrs.stroke);
  return { tag: shape.tag, attrs, children: shape.children.map((c) => resolveShape(c, prefix, resolve)) };
}

export function shapeJsx(shape: Shape, extra = "", resource?: (data: string) => string): string {
  const attrs = Object.entries(shape.attrs).map(([key, value]) => {
    const expression = resource && (key === "d" || key === "points") && value.length >= 64 ? resource(value) : JSON.stringify(value);
    return " " + key + "={" + expression + "}";
  }).join("");
  const start = "<" + shape.tag + attrs + extra;
  return shape.children.length ? start + ">" + shape.children.map((c) => shapeJsx(c, "", resource)).join("") + "</" + shape.tag + ">" : start + " />";
}
