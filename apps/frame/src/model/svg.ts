import { parentMatrix, pathData, round, unionRects, worldBounds, type Matrix } from "./geometry";
import { FONT_STACKS, textBaseline, textLines } from "./text";
import { childrenOf, topLevelIds } from "./tree";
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
export function textAnchor(node: TextNode): { anchor: "start" | "middle" | "end"; x: number } {
  if (node.align === "center") return { anchor: "middle", x: node.width / 2 };
  if (node.align === "right") return { anchor: "end", x: node.width };
  return { anchor: "start", x: 0 };
}

/** Paint layers bottom to top: each fill once, then each stroke once (no fill). */
export function paintLayers(node: SceneNode): { fill: string; fillOpacity?: number; stroke?: string; strokeOpacity?: number; strokeWidth?: number }[] {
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
      return `<text${attrs({ "font-family": FONT_STACKS[node.fontFamily], "font-size": node.fontSize, "font-weight": node.fontWeight, "text-anchor": anchor, ...paint })}>${tspans}</text>`;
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

function nodeSvg(doc: Doc, node: SceneNode, exclude: ReadonlySet<string>, transform?: string): string {
  if (!node.visible || exclude.has(node.id)) return "";
  const layers = paintLayers(node).map((layer) => shapeElement(node, paintAttrs(layer)));
  let children = childrenOf(doc, node.id)
    .map((child) => nodeSvg(doc, child, exclude))
    .join("");
  let defs = "";
  if (node.type === "frame" && node.clipsContent && children) {
    const id = `clip-${node.id}`;
    defs = `<clipPath${attrs({ id })}><rect${attrs({ width: node.width, height: node.height, rx: node.cornerRadius || undefined })}/></clipPath>`;
    children = `<g${attrs({ "clip-path": `url(#${id})` })}>${children}</g>`;
  }
  const g = attrs({ transform: transform ?? nodeTransform(node), opacity: node.opacity === 1 ? undefined : node.opacity });
  return `<g${g}>${defs}${layers.join("")}${children}</g>`;
}

function matrixAttr(m: Matrix, node: SceneNode): string | undefined {
  const own = nodeTransform(node);
  const isIdentity = m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
  if (isIdentity) return own;
  return [`matrix(${m.map(round).join(" ")})`, own].filter(Boolean).join(" ");
}

/**
 * The whole scene as SVG markup in world coordinates (no `<svg>` wrapper), for
 * the canvas to draw. Sharing this with export keeps both pictures identical.
 */
export function sceneSvg(doc: Doc, exclude: ReadonlySet<string> = new Set()): string {
  return childrenOf(doc, null)
    .map((node) => nodeSvg(doc, node, exclude))
    .join("");
}

/** World bounds of the nodes, padded by half their widest stroke. */
export function exportBounds(doc: Doc, ids: readonly string[]): Rect | undefined {
  return unionRects(
    topLevelIds(doc, ids).map((id) => {
      const node = doc.nodes[id] as SceneNode;
      const b = worldBounds(doc, node);
      const pad = "strokes" in node ? Math.max(0, ...node.strokes.map((s) => s.width / 2)) : 0;
      return { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 };
    }),
  );
}

/** A standalone SVG of the nodes (with their contents), cropped to their bounds. */
export function exportSvg(doc: Doc, ids: readonly string[]): string | undefined {
  const bounds = exportBounds(doc, ids);
  if (!bounds) return undefined;
  const body = topLevelIds(doc, ids)
    .map((id) => {
      const node = doc.nodes[id] as SceneNode;
      return nodeSvg(doc, node, new Set(), matrixAttr(parentMatrix(doc, node), node));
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
