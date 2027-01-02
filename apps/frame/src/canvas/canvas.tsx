import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { nodeSvg, nodeTransform, sceneSvg } from "../../shared/model/svg";
import type { Doc, SceneNode } from "../../shared/model/types";
import { TOOL_CURSORS, useEditor, useEditorState } from "../state/editor";
import { Overlay } from "./overlay";
import { TextEditor } from "./text-editor";
import { useCanvasInput } from "./use-canvas-input";

/** Puts each layer's group under `root` in `groups`, by its id. */
function collect(root: Element, groups: Map<string, SVGGElement>) {
  for (const group of root.querySelectorAll<SVGGElement>("g[data-node]")) groups.set(group.getAttribute("data-node")!, group);
}

/** Whether `node` is drawn as `was` but for its `transform`. A group paints nothing itself, so its size shows only there: its layers are drawn on their own. */
function onlyMoved(was: SceneNode, node: SceneNode): boolean {
  const place = node.type === "group" ? ["x", "y", "rotation", "width", "height"] : ["x", "y", "rotation"];
  return Object.entries(node).every(([key, value]) => place.includes(key) || value === was[key as keyof SceneNode]);
}

/** Redraws the layers in `groups` that differ between `from` and `to`: one that only moved or turned gets its new `transform`, any other its new markup, with what is in it. */
function redraw(groups: Map<string, SVGGElement>, from: Doc, to: Doc, exclude: ReadonlySet<string>) {
  for (const [id, group] of groups) {
    const was = from.nodes[id];
    const node = to.nodes[id];
    if (!was || !node || was === node) continue;
    if (!onlyMoved(was, node)) {
      const drawn = document.createElementNS("http://www.w3.org/2000/svg", "g");
      drawn.innerHTML = nodeSvg(to, node, { exclude });
      collect(drawn, groups);
      group.replaceWith(...drawn.childNodes);
      continue;
    }
    const transform = nodeTransform(node);
    if (transform) group.setAttribute("transform", transform);
    else group.removeAttribute("transform");
  }
}

/** Whether the same layers are drawn in the same order in both, whatever else is changed in them. */
function sameTree(a: Doc, b: Doc): boolean {
  const ids = Object.keys(b.nodes);
  return (
    ids.length === Object.keys(a.nodes).length &&
    ids.every((id) => {
      const was = a.nodes[id];
      const node = b.nodes[id]!;
      return was === node || (!!was && was.parentId === node.parentId && was.index === node.index && was.visible === node.visible);
    })
  );
}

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
  const readOnly = useEditorState((s) => s.readOnly);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) editor.set({ canvasSize: { width: entry.contentRect.width, height: entry.contentRect.height } });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [editor]);

  const saved = useEditorState((s) => s.preview?.base) ?? doc;
  /** The document as it was last drawn whole: what changed in its layers since is redrawn in place. */
  const [{ base, editing }, drawWhole] = useState({ base: saved, editing: editingId });
  if (editing !== editingId || (base !== saved && !sameTree(base, saved))) drawWhole({ base: saved, editing: editingId });
  const exclude = useMemo(() => new Set(editing ? [editing] : []), [editing]);
  const scene = useMemo(() => ({ __html: sceneSvg(base, exclude) }), [base, exclude]);
  const isEmpty = useMemo(() => Object.keys(base.nodes).length === 0, [base.nodes]) && !editingId;
  const root = useRef<SVGGElement>(null);
  const drawn = useRef({ doc: base, groups: new Map<string, SVGGElement>() });

  const inPlace = base !== doc;
  useLayoutEffect(() => {
    if (!inPlace) return;
    const now = drawn.current;
    now.doc = base;
    collect(root.current!, now.groups);
    return () => {
      redraw(now.groups, now.doc, base, exclude);
      now.groups.clear();
    };
  }, [base, inPlace, scene]);

  useLayoutEffect(() => {
    if (!inPlace) return;
    redraw(drawn.current.groups, drawn.current.doc, doc, exclude);
    drawn.current.doc = doc;
  }, [doc, inPlace, scene]);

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
      {isEmpty && !readOnly && <p className="on-canvas stays-light pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[13px] text-dim"><span className="pointer-coarse:hidden">Press F to draw a frame</span><span className="hidden pointer-coarse:inline">Pick the frame tool, then drag</span></p>}
    </div>
  );
}
