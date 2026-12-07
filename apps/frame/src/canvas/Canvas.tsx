import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { sceneSvg } from "../model";
import { useEditor, useEditorState } from "../state/editor";
import { Overlay } from "./Overlay";
import { TextEditor } from "./TextEditor";
import { useCanvasInput } from "./useCanvasInput";

const TOOL_CURSORS = { move: "default", hand: "grab", text: "text", pen: "crosshair", frame: "crosshair", rect: "crosshair", ellipse: "crosshair", line: "crosshair" };

/** The infinite canvas: the scene as SVG, with the interactive overlay on top and `children` (other people) over that. */
export function Canvas({ children }: { children?: ReactNode }) {
  const editor = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  useCanvasInput(editor, ref);
  const doc = useEditorState((s) => s.preview ?? s.doc);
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

  const scene = useMemo(() => sceneSvg(doc, editingId ? new Set([editingId]) : undefined), [doc, editingId]);
  const isEmpty = Object.keys(doc.nodes).length === 0 && !editingId;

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
        <g transform={`matrix(${viewport.zoom} 0 0 ${viewport.zoom} ${viewport.x} ${viewport.y})`} dangerouslySetInnerHTML={{ __html: scene }} />
      </svg>
      <Overlay />
      {children}
      <TextEditor />
      {isEmpty && <p className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[13px] text-dim"><span className="pointer-coarse:hidden">Press F to draw a frame</span><span className="hidden pointer-coarse:inline">Pick the frame tool, then drag</span></p>}
    </div>
  );
}
