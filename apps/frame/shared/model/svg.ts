import { boundsOfPoints, boxCorners, miterTips, parentMatrix, pathData, round, transformPoint, unionRects, worldMatrix, type Matrix } from "./geometry";
import { estimateTextWidth, FONT_STACKS, textBaseline, textHeight, textLines } from "./text";
import { childrenOf, subtree, topLevelIds } from "./tree";
import type { Doc, Fill, Rect, SceneNode, Stroke, TextNode } from "./types";

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function attrs(values: Record<string, string | number | undefined>): string {
  return Object.entries(values)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => ` ${k}="${typeof v === "number" ? round(v) : escapeXml(v as string)}"`)
    .join("");
}

/** SVG transform for a node within its parent: x/y, then rotation around the center. */
export function nodeTransform(node: SceneNode): string | undefined {
  const parts: string[] = [];
  if (node.x || node.y) parts.push(`translate(${round(node.x)} ${round(node.y)})`);
  if (node.rotation) parts.push(`rotate(${round(node.rotation)} ${round(node.width / 2)} ${round(node.height / 2)})`);
  return parts.length ? parts.join(" ") : undefined;
}

/** The text-anchor and x offset for a text node's alignment. */
function textAnchor(node: TextNode): { anchor: "start" | "middle" | "end"; x: number } {
  if (node.align === "center") return { anchor: "middle", x: node.width / 2 };
  if (node.align === "right") return { anchor: "end", x: node.width };
  return { anchor: "start", x: 0 };
}

/** Paint layers bottom to top: each fill once, then each stroke once (no fill). */
function paintLayers(node: SceneNode): { fill: string; fillOpacity?: number; stroke?: string; strokeOpacity?: number; strokeWidth?: number }[] {
  if (!("fills" in node)) return [];
  const fills = node.fills.map((f: Fill) => ({ fill: f.color, fillOpacity: f.opacity }));
  const strokes = node.strokes.map((s: Stroke) => ({ fill: "none", stroke: s.color, strokeOpacity: s.opacity, strokeWidth: s.width }));
  return [...fills, ...strokes];
}

function shapeElement(node: SceneNode, paint: Record<string, string | number | undefined>): string {
  switch (node.type) {
    case "frame":
    case "rect":
      return `<rect${attrs({ width: node.width, height: node.height, rx: node.cornerRadius || undefined, ...paint })}/>`;
    case "ellipse":
      return `<ellipse${attrs({ cx: node.width / 2, cy: node.height / 2, rx: node.width / 2, ry: node.height / 2, ...paint })}/>`;
    case "line":
      return `<line${attrs({ x1: 0, y1: 0, x2: node.width, y2: 0, ...paint })}/>`;
    case "path":
      return `<path${attrs({ d: pathData(node.points, node.closed), ...paint })}/>`;
    case "text": {
      const { anchor, x } = textAnchor(node);
      const tspans = textLines(node.content)
        .map((line, i) => `<tspan${attrs({ x, y: textBaseline(i, node.fontSize) })}>${escapeXml(line)}</tspan>`)
        .join("");
      // Spaces as typed, as the text box and its measured width have them: SVG would collapse a run of them to one.
      return `<text${attrs({ "xml:space": "preserve", style: "white-space:pre", "font-family": FONT_STACKS[node.fontFamily], "font-size": node.fontSize, "font-weight": node.fontWeight, "text-anchor": anchor, ...paint })}>${tspans}</text>`;
    }
    case "group":
      return "";
  }
}

function paintAttrs(layer: ReturnType<typeof paintLayers>[number]) {
  return {
    fill: layer.fill,
    "fill-opacity": layer.fillOpacity === 1 ? undefined : layer.fillOpacity,
    stroke: layer.stroke,
    "stroke-opacity": layer.strokeOpacity === 1 ? undefined : layer.strokeOpacity,
    "stroke-width": layer.strokeWidth,
  };
}

/** A node with what is in it, as SVG markup in its parent's coordinates; `canvas`: for the canvas, with each node's id on its group and without those in `exclude`. */
export function nodeSvg(doc: Doc, node: SceneNode, canvas?: { exclude: ReadonlySet<string> }, transform?: string): string {
  if (!node.visible || canvas?.exclude.has(node.id)) return "";
  const layers = paintLayers(node).map((layer) => shapeElement(node, paintAttrs(layer)));
  let children = childrenOf(doc, node.id)
    .map((child) => nodeSvg(doc, child, canvas))
    .join("");
  let defs = "";
  if (node.type === "frame" && node.clipsContent && children) {
    const id = `clip-${node.id}`;
    defs = `<clipPath${attrs({ id })}><rect${attrs({ width: node.width, height: node.height, rx: node.cornerRadius || undefined })}/></clipPath>`;
    children = `<g${attrs({ "clip-path": `url(#${id})` })}>${children}</g>`;
  }
  const g = attrs({ "data-node": canvas ? node.id : undefined, transform: transform ?? nodeTransform(node), opacity: node.opacity === 1 ? undefined : node.opacity });
  return `<g${g}>${defs}${layers.join("")}${children}</g>`;
}

function matrixAttr(m: Matrix, node: SceneNode): string | undefined {
  const own = nodeTransform(node);
  const isIdentity = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
  if (isIdentity) return own;
  return [`matrix(${m.join(" ")})`, own].filter(Boolean).join(" ");
}

/**
 * The whole scene as SVG markup in world coordinates (no `<svg>` wrapper), for
 * the canvas to draw. Sharing this with export keeps both pictures identical.
 */
export function sceneSvg(doc: Doc, exclude: ReadonlySet<string> = new Set()): string {
  const canvas = { exclude };
  return childrenOf(doc, null)
    .map((node) => nodeSvg(doc, node, canvas))
    .join("");
}

/** How wide a text node's lines are drawn: the canvas measures them with the browser's fonts. */
export type MeasureText = (node: TextNode) => number;

/**
 * World bounds of what a node paints: its box padded by half its widest stroke, that stroke's sharp corners, a text
 * node's lines as drawn (they can be longer or more than its box holds), and what is inside it (a group has no paint
 * of its own), except where a frame clips it. A hidden node paints nothing.
 */
function paintedBounds(doc: Doc, node: SceneNode, measure: MeasureText): Rect[] {
  if (!node.visible) return [];
  const m = worldMatrix(doc, node);
  let box: Rect = { x: 0, y: 0, width: node.width, height: node.height };
  if (node.type === "text") {
    const width = measure(node);
    const { x } = textAnchor(node);
    const left = node.align === "center" ? x - width / 2 : node.align === "right" ? x - width : x;
    box = unionRects([box, { x: left, y: 0, width, height: textHeight(node.content, node.fontSize) }]) as Rect;
  }
  const own = node.type === "group" ? [] : [boundsOfPoints(boxCorners(box.width, box.height).map((p) => transformPoint(m, { x: p.x + box.x, y: p.y + box.y })))];
  const pad = "strokes" in node ? Math.max(0, ...node.strokes.map((s) => s.width / 2)) : 0;
  const rects = own.map((b) => ({ x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 }));
  // A sharp corner of a stroke reaches further than half its width.
  const tips =
    node.type === "path" ? miterTips(node.points, node.closed, pad * 2)
    : (node.type === "rect" || node.type === "frame") && !node.cornerRadius ? boxCorners(node.width + pad * 2, node.height + pad * 2).map((p) => ({ x: p.x - pad, y: p.y - pad }))
    : [];
  if (pad && tips.length) rects.push(boundsOfPoints(tips.map((p) => transformPoint(m, p))));
  if (node.type === "frame" && node.clipsContent) return rects;
  return [...rects, ...childrenOf(doc, node.id).flatMap((child) => paintedBounds(doc, child, measure))];
}

/** World bounds of what the nodes paint. */
function exportBounds(doc: Doc, ids: readonly string[], measure: MeasureText): Rect | undefined {
  return unionRects(topLevelIds(doc, ids).flatMap((id) => paintedBounds(doc, doc.nodes[id] as SceneNode, measure)));
}

/** A standalone SVG of the nodes (with their contents), cropped to what they paint. */
export function exportSvg(doc: Doc, ids: readonly string[], measure: MeasureText = (n) => estimateTextWidth(n.content, n.fontSize)): string | undefined {
  const bounds = exportBounds(doc, ids, measure);
  if (!bounds) return undefined;
  // In the canvas's paint order, bottom first, whatever order they were selected in.
  const order = new Map(childrenOf(doc, null).flatMap((n) => subtree(doc, n.id)).map((n, i) => [n.id, i]));
  const body = topLevelIds(doc, ids)
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map((id) => {
      const node = doc.nodes[id] as SceneNode;
      return nodeSvg(doc, node, undefined, matrixAttr(parentMatrix(doc, node), node));
    })
    .join("");
  const width = Math.max(1, Math.ceil(bounds.width));
  const height = Math.max(1, Math.ceil(bounds.height));
  return (
    `<svg xmlns="http://www.w3.org/2000/svg"${attrs({ width, height, viewBox: `${round(bounds.x)} ${round(bounds.y)} ${width} ${height}` })}>` +
    body +
    `</svg>`
  );
}
