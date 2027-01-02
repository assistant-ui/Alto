import type { ReactNode } from "react";
import { boxCorners, matrixRotation, multiply, pathData, round, transformPoint, worldMatrix, type Matrix } from "../../shared/model/geometry";
import { childrenOf } from "../../shared/model/tree";
import type { Doc, SceneNode } from "../../shared/model/types";
import { worldToScreen, type Vec, type Viewport } from "../../../shared/viewport";
import { useEditorState } from "../state/editor";
import { CORNERS, HANDLES, HANDLE_SIZE, ROTATE_ZONE, handleCursor, selectionFrame, type HandleId } from "./handles";

const OUTLINED = new Set<SceneNode["type"]>(["ellipse", "path", "line"]);

const screenMatrix = (v: Viewport): Matrix => [v.zoom, 0, 0, v.zoom, v.x, v.y];
const points = (ps: Vec[]) => ps.map((p) => `${round(p.x)},${round(p.y)}`).join(" ");

/** A node's outline in screen space, at a constant 1px (or `width`) regardless of zoom, in the accent or `color`. */
export function Outline({ doc, node, viewport, width = 1, color }: { doc: Doc; node: SceneNode; viewport: Viewport; width?: number; color?: string }) {
  const m = multiply(screenMatrix(viewport), worldMatrix(doc, node));
  const common = { vectorEffect: "non-scaling-stroke" as const, strokeWidth: width, fill: "none", className: color ? undefined : "stroke-mark", stroke: color };
  let shape: ReactNode;
  if (node.type === "ellipse") shape = <ellipse cx={node.width / 2} cy={node.height / 2} rx={node.width / 2} ry={node.height / 2} {...common} />;
  else if (node.type === "line") shape = <line x1={0} y1={0} x2={node.width} y2={0} {...common} />;
  else if (node.type === "path") shape = <path d={pathData(node.points, node.closed)} {...common} />;
  else shape = <rect width={node.width} height={node.height} {...common} />;
  return <g transform={`matrix(${m.join(" ")})`}>{shape}</g>;
}

function FrameLabels({ doc, viewport, selection }: { doc: Doc; viewport: Viewport; selection: readonly string[] }) {
  return (
    <>
      {childrenOf(doc, null)
        .filter((n) => n.type === "frame" && n.visible)
        .map((frame) => {
          const p = worldToScreen(viewport, transformPoint(worldMatrix(doc, frame), { x: 0, y: 0 }));
          const selected = selection.includes(frame.id);
          return (
            <text
              key={frame.id}
              data-frame-label={frame.id}
              x={p.x}
              y={p.y - 6}
              className={`pointer-events-auto cursor-default text-[11px] select-none ${selected ? "fill-mark" : "fill-dim"}`}
            >
              {frame.name}
            </text>
          );
        })}
    </>
  );
}

function Handles({ doc, selection, viewport }: { doc: Doc; selection: readonly string[]; viewport: Viewport }) {
  const readOnly = useEditorState((s) => s.readOnly);
  const frame = selectionFrame(doc, selection);
  if (!frame) return null;
  const m = multiply(screenMatrix(viewport), frame.matrix);
  const toScreen = (h: Vec) => transformPoint(m, { x: h.x * frame.width, y: h.y * frame.height });
  const rotation = matrixRotation(frame.matrix);
  const corners = boxCorners(frame.width, frame.height).map((p) => transformPoint(m, p));
  const center = transformPoint(m, { x: frame.width / 2, y: frame.height / 2 });
  const half = HANDLE_SIZE / 2;
  const square = (id: HandleId, p: Vec, kind: string) => (
    <rect
      key={`${kind}-${id}`}
      data-handle={id}
      data-kind={kind}
      x={p.x - half}
      y={p.y - half}
      width={HANDLE_SIZE}
      height={HANDLE_SIZE}
      transform={`rotate(${rotation} ${p.x} ${p.y})`}
      className="pointer-events-auto fill-white stroke-mark"
      style={{ cursor: kind === "line" ? "crosshair" : handleCursor(id, rotation) }}
    />
  );
  if (frame.node?.type === "line") {
    return readOnly ? null : <>{(["w", "e"] as const).map((id) => square(id, toScreen(HANDLES[id]), "line"))}</>;
  }
  const small = Math.hypot(corners[1]!.x - corners[0]!.x, corners[1]!.y - corners[0]!.y) < 24 || Math.hypot(corners[3]!.x - corners[0]!.x, corners[3]!.y - corners[0]!.y) < 24;
  const ids = (Object.keys(HANDLES) as HandleId[]).filter((id) => !small || CORNERS.includes(id));
  const size = frame.node ? { width: frame.node.width, height: frame.node.height } : frame;
  const bottom = Math.max(...corners.map((c) => c.y));
  return (
    <>
      <polygon points={points(corners)} className="fill-none stroke-mark" />
      {!readOnly && CORNERS.map((id) => {
        const p = toScreen(HANDLES[id]);
        const dx = p.x - center.x;
        const dy = p.y - center.y;
        const length = Math.hypot(dx, dy) || 1;
        return (
          <circle
            key={`rotate-${id}`}
            data-handle={id}
            data-kind="rotate"
            cx={p.x + (dx / length) * (ROTATE_ZONE / 2)}
            cy={p.y + (dy / length) * (ROTATE_ZONE / 2)}
            r={ROTATE_ZONE / 2}
            className="cursor-rotate pointer-events-auto fill-transparent"
          />
        );
      })}
      {!readOnly && ids.map((id) => square(id, toScreen(HANDLES[id]), "resize"))}
      <g transform={`translate(${center.x} ${bottom + 16})`}>
        <rect x={-36} y={-10} width={72} height={18} rx={4} className="fill-mark" />
        <text textAnchor="middle" y={3} className="fill-white text-[11px] tabular-nums">
          {round(size.width)} × {round(size.height)}
        </text>
      </g>
    </>
  );
}

function PenPreview({ viewport }: { viewport: Viewport }) {
  const pen = useEditorState((s) => s.pen);
  if (!pen || pen.points.length === 0) return null;
  const s = (v: Vec) => worldToScreen(viewport, v);
  const screenPoints = pen.points.map((p) => ({ ...s(p), ...(p.in ? { in: s(p.in) } : {}), ...(p.out ? { out: s(p.out) } : {}) }));
  const last = screenPoints.at(-1)!;
  const cursor = pen.cursor && s(pen.cursor);
  return (
    <g>
      <path d={pathData(screenPoints, false)} className="fill-none stroke-mark" strokeWidth={1.5} />
      {cursor && <line x1={last.x} y1={last.y} x2={cursor.x} y2={cursor.y} className="stroke-mark" strokeDasharray="4 3" />}
      {last.in && last.out && (
        <g className="stroke-mark">
          <line x1={last.in.x} y1={last.in.y} x2={last.out.x} y2={last.out.y} />
          <circle cx={last.in.x} cy={last.in.y} r={3} className="fill-white" />
          <circle cx={last.out.x} cy={last.out.y} r={3} className="fill-white" />
        </g>
      )}
      {screenPoints.map((p, i) => (
        <rect key={i} x={p.x - 3.5} y={p.y - 3.5} width={7} height={7} className={i === 0 ? "fill-mark stroke-mark" : "fill-white stroke-mark"} />
      ))}
    </g>
  );
}

/** Screen-space layer over the scene: labels, outlines, handles, guides, marquee and pen preview. */
export function Overlay() {
  const doc = useEditorState((s) => s.preview ?? s.doc);
  const viewport = useEditorState((s) => s.viewport);
  const selection = useEditorState((s) => s.selection);
  const hoverId = useEditorState((s) => s.hoverId);
  const dropTargetId = useEditorState((s) => s.dropTargetId);
  const guides = useEditorState((s) => s.guides);
  const marquee = useEditorState((s) => s.marquee);
  const editingId = useEditorState((s) => s.textEdit?.node.id ?? null);
  const hovered = hoverId && !selection.includes(hoverId) ? doc.nodes[hoverId] : undefined;
  const dropTarget = dropTargetId ? doc.nodes[dropTargetId] : undefined;
  const selected = selection.flatMap((id) => (doc.nodes[id] ? [doc.nodes[id] as SceneNode] : []));
  return (
    <svg className="on-canvas stays-light pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
      <FrameLabels doc={doc} viewport={viewport} selection={selection} />
      {hovered && <Outline doc={doc} node={hovered} viewport={viewport} width={1.5} />}
      {dropTarget && <Outline doc={doc} node={dropTarget} viewport={viewport} width={2} />}
      {selected.length > 1 && selected.map((node) => <Outline key={node.id} doc={doc} node={node} viewport={viewport} />)}
      {/* A single box-shaped node is outlined by its handles' frame already. */}
      {selected.length === 1 && OUTLINED.has(selected[0]!.type) && <Outline doc={doc} node={selected[0]!} viewport={viewport} />}
      {!editingId && <Handles doc={doc} selection={selection} viewport={viewport} />}
      {guides.map((g, i) => {
        const a = worldToScreen(viewport, g.axis === "x" ? { x: g.pos, y: g.from } : { x: g.from, y: g.pos });
        const b = worldToScreen(viewport, g.axis === "x" ? { x: g.pos, y: g.to } : { x: g.to, y: g.pos });
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-guide" />;
      })}
      {marquee && (
        <rect
          x={marquee.x * viewport.zoom + viewport.x}
          y={marquee.y * viewport.zoom + viewport.y}
          width={marquee.width * viewport.zoom}
          height={marquee.height * viewport.zoom}
          className="fill-mark/10 stroke-mark"
        />
      )}
      <PenPreview viewport={viewport} />
    </svg>
  );
}
