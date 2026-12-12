import { useEffect, useRef } from "react";
import { screenToWorld, worldToScreen, type SceneNode, type Vec } from "../model";
import { useEditor, useEditorState } from "../state/editor";
import type { Peer } from "../sync";
import { Outline } from "./Overlay";

/**
 * The other people on a shared file, over the canvas: each one's selection outlined and their pointer with their name,
 * in their color. Tells `onCursor` where this person points, in world coordinates, or null once they leave the canvas.
 */
export function Peers({ peers, names, onCursor }: { peers: Peer[]; names: Readonly<Record<string, string>>; onCursor: (cursor: Vec | null) => void }) {
  const editor = useEditor();
  const doc = useEditorState((s) => s.preview ?? s.doc);
  const viewport = useEditorState((s) => s.viewport);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = ref.current?.parentElement;
    if (!canvas) return;
    const move = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      onCursor(screenToWorld(editor.getState().viewport, { x: e.clientX - r.left, y: e.clientY - r.top }));
    };
    const leave = () => onCursor(null);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerleave", leave);
    return () => {
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerleave", leave);
    };
  }, [editor, onCursor]);

  return (
    <div ref={ref} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <svg className="absolute inset-0 h-full w-full">
        {peers.flatMap((peer) =>
          peer.selection.flatMap((id) => (doc.nodes[id] ? [<Outline key={`${peer.user}:${id}`} doc={doc} node={doc.nodes[id] as SceneNode} viewport={viewport} width={1.5} color={peer.color} />] : [])),
        )}
      </svg>
      {peers.map((peer) => {
        if (!peer.cursor) return null;
        const p = worldToScreen(viewport, peer.cursor);
        return (
          <div key={peer.user} data-peer-cursor={peer.user} className="absolute top-0 left-0" style={{ transform: `translate(${p.x}px, ${p.y}px)` }}>
            <svg width="12" height="18" className="block">
              <path d="M0.5 0.5 L0.5 14 L4 10.5 L7 17 L9.5 16 L6.5 9.5 L11.5 9.5 Z" fill={peer.color} stroke="white" />
            </svg>
            <span className="ml-2.5 block rounded px-1.5 py-0.5 text-[11px] whitespace-nowrap text-white" style={{ background: peer.color }}>
              {names[peer.user] ?? "Someone"}
            </span>
          </div>
        );
      })}
    </div>
  );
}
