import type { Vec, Viewport } from "../../../shared/viewport";

export type { Rect, Vec, Viewport } from "../../../shared/viewport";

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

/** A path anchor in node-local coordinates. Handles are absolute local positions; absent means a corner. */
export interface PathPoint {
  x: number;
  y: number;
  in?: Vec;
  out?: Vec;
}

export const LAYOUT_DIRECTIONS = ["none", "horizontal", "vertical"] as const;
export type LayoutDirection = (typeof LAYOUT_DIRECTIONS)[number];
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];
export const FONT_FAMILIES = ["sans", "serif", "mono"] as const;
export type FontFamily = (typeof FONT_FAMILIES)[number];

interface BaseNode {
  id: string;
  parentId: string | null;
  /** Fractional-index key; siblings sort by it ascending (later draws on top). */
  index: string;
  name: string;
  x: number;
  y: number;
  /** Exact position before fitting, when subtracting the shift would lose precision. */
  place?: Vec;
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

interface RectNode extends BaseNode, Painted {
  type: "rect";
  cornerRadius: number;
}

interface EllipseNode extends BaseNode, Painted {
  type: "ellipse";
}

/** A segment from (0,0) to (width,0) in local space; `rotation` gives its angle. */
export interface LineNode extends BaseNode, Painted {
  type: "line";
}

interface PathNode extends BaseNode, Painted {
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

interface GroupNode extends BaseNode {
  type: "group";
  /** Accumulated shifts from fitting, in parent axes and child axes. Absent until the first fit. */
  fit?: { box: Vec; origin: Vec };
}

export type SceneNode = FrameNode | RectNode | EllipseNode | LineNode | PathNode | TextNode | GroupNode;

type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;

type WithoutIdentity<N> = N extends SceneNode ? Omit<N, "id" | "type" | "fit" | "place"> : never;

/** Every settable property across node types. A `set` op carries a subset. */
export type NodeProps = Partial<UnionToIntersection<WithoutIdentity<SceneNode>>>;

export interface Doc {
  version: 1;
  nodes: Record<string, SceneNode>;
  viewport: Viewport;
}

export interface ClipboardData {
  kind: "frame/nodes";
  version: 1;
  /** Top-level copied node ids, bottom to top. Their x/y/rotation are in world coordinates. */
  roots: string[];
  /** Where each root came from, to paste back into the same parent when it still exists. */
  sourceParents: Record<string, string | null>;
  nodes: SceneNode[];
}

export type Op =
  /**
   * `was`: it brings back a layer that was deleted. One that is there still stays as it is (what someone else did to it
   * since kept it); a text gets its words back, changed from `was`, beside what is in it now. `keep`: one that is there
   * already stays as it is, whole.
   */
  | { type: "create"; node: SceneNode; was?: string; keep?: true; origin?: Vec }
  /**
   * `seen` marks the whole layer. Older pages check its words (`saw`) or merge an edit that emptied it (from `was`).
   * A frame or group stays if it still has children after the batch.
   */
  | { type: "delete"; id: string; saw?: string; seen?: string; was?: string }
  /**
   * `origin` on a create or reparent is the destination group’s child origin when the coordinates were chosen.
   * `at` is the local position before moving a group or a layer inside one. `fit` shifts the group’s child origin.
   * `layout` ties the inverse of a fit to the geometry that produced it.
   * `seen` marks just the properties being changed, in pairs for position and size.
   * `was`: the words a text's new `content` was changed from, so what someone else wrote in it since stays (alto-ui/lay).
   */
  | { type: "set"; id: string; props: NodeProps; at?: Vec; place?: Vec | null; fit?: GroupNode["fit"] | null; layout?: { id: string; mark: string }; origin?: Vec; seen?: Record<string, string>; was?: string };
