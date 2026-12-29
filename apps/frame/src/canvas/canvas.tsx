import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { nodeTransform, sceneSvg, type Doc } from "../model";
import { useEditor, useEditorState } from "../state/editor";
import { Overlay } from "./overlay";
import { TextEditor } from "./text-editor";
import { useCanvasInput } from "./use-canvas-input";

const TOOL_CURSORS = { move: "default", hand: "grab", text: "text", pen: "crosshair", frame: "crosshair", rect: "crosshair", ellipse: "crosshair", line: "crosshair" };

function positionGroups(groups: Map<string, SVGGElement>, doc: Doc) {
  for (const [id, group] of groups) {
    const transform = nodeTransform(doc.nodes[id]);
    if (transform) group.setAttribute("transform", transform);
    else group.removeAttribute("transform");
  }
}

/** The infinite canvas: the scene as SVG, with the interactive overlay on top and `children` (other people) over that. */
export function Canvas({ children }: { children?: ReactNode }) {
  const editor = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  useCanvasInput(editor, ref);
  const doc = useEditorState((s) => s.preview ?? s.doc);
  const move = useEditorState((s) => s.preview?.move);
  const viewport = useEditorState((s) => s.viewport);
  const editingId = useEditorState((s) => s.textEdit?.node.id ?? null);
  const tool = useEditorState((s) => s.tool);
  const spacePan = useEditorState((s) => s.spacePan);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) editor.set({ canvasSize: { width: entry.contentRect.width, height: entry.contentRect.height } });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [editor]);

  const base = move?.base ?? doc;
  const ids = move?.ids;
  const scene = useMemo(() => ({ __html: sceneSvg(base, editingId ? new Set([editingId]) : undefined) }), [base, editingId]);
  const isEmpty = useMemo(() => Object.keys(base.nodes).length === 0, [base.nodes]) && !editingId;
  const root = useRef<SVGGElement>(null);
  const moving = useRef(new Map<string, SVGGElement>());

  useLayoutEffect(() => {
    if (!ids || !root.current) return;
    const selected = new Set(ids);
    const groups = moving.current;
    for (const group of root.current.querySelectorAll<SVGGElement>("g[data-node]")) {
      const id = group.getAttribute("data-node");
      if (id && selected.has(id)) groups.set(id, group);
      if (groups.size === selected.size) break;
    }
    return () => {
      positionGroups(groups, base);
      groups.clear();
    };
  }, [base, ids, scene]);

  useLayoutEffect(() => {
    if (ids) positionGroups(moving.current, doc);
  }, [doc, ids, scene]);

  return (
    <div
      ref={ref}
      className="absolute inset-0 touch-none overflow-hidden bg-canvas select-none"
      style={{ cursor: spacePan ? "grab" : TOOL_CURSORS[tool] }}
      role="application"
      aria-label="Canvas"
      aria-roledescription="design canvas"
    >
      <svg className="absolute inset-0 h-full w-full" aria-hidden="true">
        <g ref={root} transform={`matrix(${viewport.zoom} 0 0 ${viewport.zoom} ${viewport.x} ${viewport.y})`} dangerouslySetInnerHTML={scene} />
      </svg>
      <Overlay />
      {children}
      <TextEditor />
      {isEmpty && <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[13px] text-dim"><span className="pointer-coarse:hidden">Press F to draw a frame</span><span className="hidden pointer-coarse:inline">Pick the frame tool, then drag</span></p>}
    </div>
  );
}
