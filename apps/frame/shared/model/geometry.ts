import { ancestorsOf } from "./tree";
import type { Doc, PathPoint, Rect, SceneNode, Vec } from "./types";

/** 2D affine matrix [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `m · n`: applies `n` first, then `m`. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2];
  if (det === 0) return IDENTITY;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export function transformPoint(m: Matrix, p: Vec): Vec {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/** Transforms a direction (ignores translation). */
export function transformVector(m: Matrix, v: Vec): Vec {
  return { x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y };
}

export function translate(x: number, y: number): Matrix {
  return [1, 0, 0, 1, x, y];
}

export function rotate(degrees: number): Matrix {
  const r = (degrees * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [cos, sin, -sin, cos, 0, 0];
}

/** Rotation of a matrix in degrees. */
export function matrixRotation(m: Matrix): number {
  return (Math.atan2(m[1], m[0]) * 180) / Math.PI;
}

/** Maps node-local coordinates (box from 0,0 to width,height) into its parent's. */
export function localMatrix(node: SceneNode): Matrix {
  const cx = node.width / 2;
  const cy = node.height / 2;
  if (!node.rotation) return translate(node.x, node.y);
  return multiply(translate(node.x + cx, node.y + cy), multiply(rotate(node.rotation), translate(-cx, -cy)));
}

/** Maps a node's parent coordinates into world coordinates. */
export function parentMatrix(doc: Doc, node: SceneNode): Matrix {
  return ancestorsOf(doc, node.id).reduceRight<Matrix>((m, a) => multiply(m, localMatrix(a)), IDENTITY);
}

/** Maps node-local coordinates into world coordinates. */
export function worldMatrix(doc: Doc, node: SceneNode): Matrix {
  return multiply(parentMatrix(doc, node), localMatrix(node));
}

export function worldRotation(doc: Doc, node: SceneNode): number {
  return matrixRotation(worldMatrix(doc, node));
}

export function boundsOfPoints(points: readonly Vec[]): Rect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionRects(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  return boundsOfPoints(rects.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y + r.height }]));
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/** Corners of the box 0,0 → width,height, clockwise from top-left. */
export function boxCorners(width: number, height: number): Vec[] {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

/** Axis-aligned bounds of a node's box after `m`. */
function transformedBounds(m: Matrix, node: SceneNode): Rect {
  return boundsOfPoints(boxCorners(node.width, node.height).map((p) => transformPoint(m, p)));
}

/** Axis-aligned bounds of a node in world coordinates. */
export function worldBounds(doc: Doc, node: SceneNode): Rect {
  return transformedBounds(worldMatrix(doc, node), node);
}

/** Axis-aligned bounds of a node in its parent's coordinates. */
export function parentBounds(node: SceneNode): Rect {
  return transformedBounds(localMatrix(node), node);
}

export function rectCenter(r: Rect): Vec {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

/** Where a node's x/y must be so its center lands on `center` (in parent coordinates). */
export function positionForCenter(node: Pick<SceneNode, "width" | "height">, center: Vec): Vec {
  return { x: center.x - node.width / 2, y: center.y - node.height / 2 };
}

/** Where a node's x/y must be for its top left corner to stay where it is at another size: a turned one turns about its middle. */
export function positionForCorner(node: SceneNode, size: Pick<SceneNode, "width" | "height">): Vec {
  return node.rotation ? positionForCenter(size, transformPoint(localMatrix(node), { x: size.width / 2, y: size.height / 2 })) : { x: node.x, y: node.y };
}

function cubic(a: number, b: number, c: number, d: number, t: number): number {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
}

/** Path segments as cubic control points (straight segments get handles on their ends). */
function pathSegments(points: readonly PathPoint[], closed: boolean): [Vec, Vec, Vec, Vec][] {
  const segments: [Vec, Vec, Vec, Vec][] = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    segments.push([a, a.out ?? a, b.in ?? b, b]);
  }
  return segments;
}

/** Points along a path, `steps` per segment, for bounds and hit testing. */
export function samplePath(points: readonly PathPoint[], closed: boolean, steps = 16): Vec[] {
  const first = points[0];
  if (!first) return [];
  const result: Vec[] = [{ x: first.x, y: first.y }];
  for (const [p0, p1, p2, p3] of pathSegments(points, closed)) {
    const straight = p1 === p0 && p2 === p3;
    for (let s = 1; s <= (straight ? 1 : steps); s++) {
      const t = s / (straight ? 1 : steps);
      result.push({ x: cubic(p0.x, p1.x, p2.x, p3.x, t), y: cubic(p0.y, p1.y, p2.y, p3.y, t) });
    }
  }
  return result;
}

/** The tips of a path's sharp corners, which its stroke draws past half its width (SVG's miter joins, up to their default limit of 4). */
export function miterTips(points: readonly PathPoint[], closed: boolean, width: number): Vec[] {
  // Points on the same spot make no corner of their own.
  const segments = pathSegments(points, closed).filter(([start, ...rest]) => rest.some((p) => p.x !== start.x || p.y !== start.y));
  const toward = (from: Vec, ...to: Vec[]): Vec => {
    const p = to.find((t) => t.x !== from.x || t.y !== from.y) ?? from;
    const length = Math.hypot(p.x - from.x, p.y - from.y) || 1;
    return { x: (p.x - from.x) / length, y: (p.y - from.y) / length };
  };
  return segments.flatMap(([start, p1, p2, at], i) => {
    const next = segments[i + 1] ?? (closed ? segments[0] : undefined);
    if (!next) return [];
    const back = toward(at, p2, p1, start);
    const on = toward(at, next[1], next[2], next[3]);
    const inward = { x: back.x + on.x, y: back.y + on.y };
    const sinHalf = Math.hypot(back.x - on.x, back.y - on.y) / 2;
    const length = Math.hypot(inward.x, inward.y);
    if (sinHalf < 1 / 4 || length === 0) return [];
    const reach = width / 2 / sinHalf / length;
    return [{ x: at.x - inward.x * reach, y: at.y - inward.y * reach }];
  });
}

/** SVG `d` for a path node's points. */
export function pathData(points: readonly PathPoint[], closed: boolean): string {
  const first = points[0];
  if (!first) return "";
  let d = `M${round(first.x)} ${round(first.y)}`;
  for (const [p0, p1, p2, p3] of pathSegments(points, closed)) {
    if (p1 === p0 && p2 === p3) d += ` L${round(p3.x)} ${round(p3.y)}`;
    else d += ` C${round(p1.x)} ${round(p1.y)} ${round(p2.x)} ${round(p2.y)} ${round(p3.x)} ${round(p3.y)}`;
  }
  return closed ? `${d} Z` : d;
}

/** Rounds to 2 decimals for compact output. */
export function round(v: number): number {
  return Math.round(v * 100) / 100;
}

export function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function pointInPolygon(p: Vec, polygon: readonly Vec[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (!a || !b) continue;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Snaps an angle (degrees) to the nearest multiple of `step`. */
export function snapAngle(degrees: number, step: number): number {
  return Math.round(degrees / step) * step;
}

/** Normalizes degrees to (-180, 180]. */
export function normalizeAngle(degrees: number): number {
  let a = degrees % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

/** x/y/width/rotation of a line node running from `a` to `b` (parent coordinates). */
export function lineBetween(a: Vec, b: Vec): { x: number; y: number; width: number; height: number; rotation: number } {
  const width = Math.hypot(b.x - a.x, b.y - a.y);
  const rotation = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return { x: (a.x + b.x) / 2 - width / 2, y: (a.y + b.y) / 2, width, height: 0, rotation };
}

/** `p` moved so the direction from `origin` is a multiple of `step` degrees, keeping its distance. */
export function constrainAngle(origin: Vec, p: Vec, step: number): Vec {
  const length = Math.hypot(p.x - origin.x, p.y - origin.y);
  const angle = (snapAngle((Math.atan2(p.y - origin.y, p.x - origin.x) * 180) / Math.PI, step) * Math.PI) / 180;
  return { x: origin.x + Math.cos(angle) * length, y: origin.y + Math.sin(angle) * length };
}
