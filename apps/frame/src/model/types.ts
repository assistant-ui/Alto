export type NodeType = "frame" | "rect" | "ellipse" | "line" | "path" | "text" | "group";

export interface Fill {
  /** `#rrggbb` */
  color: string;
  /** 0..1 */
  opacity: number;
}

export interface Stroke {
  color: string;
  opacity: number;
  width: number;
}

export interface Vec {
  x: number;
  y: number;
}

/** A path anchor in node-local coordinates. Handles are absolute local positions; absent means a corner. */
export interface PathPoint {
  x: number;
  y: number;
  in?: Vec;
  out?: Vec;
}

export type LayoutDirection = "none" | "horizontal" | "vertical";
export type TextAlign = "left" | "center" | "right";
export type FontFamily = "sans" | "serif" | "mono";

interface BaseNode {
  id: string;
  parentId: string | null;
  /** Fractional-index key; siblings sort by it ascending (later draws on top). */
  index: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees, clockwise, around the node's center. */
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
}

interface Painted {
  fills: Fill[];
  strokes: Stroke[];
}

export interface FrameNode extends BaseNode, Painted {
  type: "frame";
  cornerRadius: number;
  layoutDirection: LayoutDirection;
  layoutGap: number;
  layoutPadding: number;
  clipsContent: boolean;
}

export interface RectNode extends BaseNode, Painted {
  type: "rect";
  cornerRadius: number;
}

export interface EllipseNode extends BaseNode, Painted {
  type: "ellipse";
}

/** A segment from (0,0) to (width,0) in local space; `rotation` gives its angle. */
export interface LineNode extends BaseNode, Painted {
  type: "line";
}

export interface PathNode extends BaseNode, Painted {
  type: "path";
  points: PathPoint[];
  closed: boolean;
}

export interface TextNode extends BaseNode, Painted {
  type: "text";
  content: string;
  fontFamily: FontFamily;
  fontSize: number;
  fontWeight: number;
  align: TextAlign;
}

export interface GroupNode extends BaseNode {
  type: "group";
}

export type SceneNode = FrameNode | RectNode | EllipseNode | LineNode | PathNode | TextNode | GroupNode;

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;

type WithoutIdentity<N> = N extends SceneNode ? Omit<N, "id" | "type"> : never;

/** Every settable property across node types. A `set` op carries a subset. */
export type NodeProps = Partial<UnionToIntersection<WithoutIdentity<SceneNode>>>;

export interface Viewport {
  /** Screen offset of the world origin, in CSS px. */
  x: number;
  y: number;
  zoom: number;
}

export interface Doc {
  version: 1;
  nodes: Record<string, SceneNode>;
  viewport: Viewport;
}

export type Op =
  | { type: "create"; node: SceneNode }
  | { type: "delete"; id: string }
  | { type: "set"; id: string; props: NodeProps };

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
