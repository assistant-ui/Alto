// What is over the board for the gesture in hand, for what is picked, and for other peers' live selections and cursors:
// a navy frame with its handles, a line's two ends, the band a mouse draws, the guides an item lines up with, and
// colored peer frames + pointer tags. Drawn in the window's own pixels, over the world, so handles and tags stay crisp
// at every zoom.
import { AiSparklesIcon, RotateClockwiseIcon } from "@hugeicons/core-free-icons";
import { Icon } from "alto-ui/kit";
import { memo, type CSSProperties } from "react";
import type { Color, Item, Peer } from "../shared/board";
import type { View } from "./viewport";
import { boundsOf, endsOf, union, type Box, type ById, type Guide, type Pt } from "../shared/geometry";
import { paint } from "./pickers";

/** Someone else on the board as this page shows them: `unverified`, an agent whose name is its own word. */
export type Other = Peer & { unverified?: boolean };

const CORNERS = ["nw", "ne", "se", "sw"];
const SIDES = ["n", "e", "s", "w"];

export type OverlayProps = {
  view: View;
  picked: readonly Item[];
  byId: ById;
  canEdit: boolean;
  band?: Box;
  guides: Guide[];
  joining?: Item;
  quiet: boolean;
  /** Other connected tabs/people (excluding this tab): their colored selection outlines and live cursors. */
  peers?: readonly Other[];
  /** Where the agent that draws a board is. */
  agent?: Pt;
};

/** `quiet`: a gesture is in hand, and the handles are out of its way. `canEdit`: there are handles at all. */
export function Overlay({
  view,
  picked,
  byId,
  canEdit,
  band,
  guides,
  joining,
  quiet,
  peers = [],
  agent,
}: OverlayProps) {
  const at = (b: Box, rot = 0): CSSProperties => ({ left: b.x * view.k + view.x, top: b.y * view.k + view.y, width: b.w * view.k, height: b.h * view.k, rotate: rot ? `${rot}deg` : undefined });
  const [one] = picked;
  const single = picked.length === 1 ? one : undefined;
  const locked = picked.length > 0 && picked.every((i) => i.lock);
  const handles = canEdit && !quiet && !locked;
  const ends = single?.kind === "line" ? endsOf(single, byId) : undefined;
  const box = one && (single ?? union(picked.map((i) => boundsOf(i, byId))));
  // A handle reaches 11px into what is picked, and a side 6px. Too small to be taken hold of between them, it has fewer: a drag on it still moves it.
  const [w, h] = box ? [box.w * view.k, box.h * view.k] : [0, 0];
  const small = w < 34 && (h < 34 || single?.kind === "text");
  const sides = single ? SIDES.filter((side) => (side === "n" || side === "s" ? h : w) >= 24) : [];
  return (
    <div className="cv-over">
      {peers.map((peer) => {
        const items = peer.selection.flatMap((id) => byId.get(id) ?? []);
        if (!items.length) return null;
        // An agent's work, each thing it made or changed last: its name is at its cursor, and a line has the cursor alone.
        if (peer.agent) return items.map((i) => i.kind !== "line" && <span key={`sel:${peer.id}:${i.id}`} className="cv-peer-sel" data-peer={peer.id} style={{ ...at(i, i.rot), "--peer": paint(peer.color) } as CSSProperties} />);
        const only = items.length === 1 ? items[0] : undefined;
        const box = only ? (only.kind === "line" ? boundsOf(only, byId) : only) : union(items.map((i) => boundsOf(i, byId)));
        const rot = only && only.kind !== "line" ? only.rot : 0;
        const color = paint(peer.color);
        return (
          <span key={`sel:${peer.id}`} className="cv-peer-sel" data-peer={peer.id} style={{ ...at(box, rot), "--peer": color } as CSSProperties}>
            <span className="cv-peer-tag">{peer.name}</span>
          </span>
        );
      })}
      {guides.map((g, i) => (
        <span key={i} className="cv-guide" style={g.axis === "x" ? { left: g.at * view.k + view.x, top: g.from * view.k + view.y, width: 1, height: (g.to - g.from) * view.k } : { left: g.from * view.k + view.x, top: g.at * view.k + view.y, width: (g.to - g.from) * view.k, height: 1 }} />
      ))}
      {joining && <span className="cv-sel is-join" style={at(joining, joining.rot)} />}
      {band && <span className="cv-band" style={at(band)} />}
      {/* Each of several, lightly, and one frame around them all. */}
      {picked.length > 1 && (
        <div className="cv-parts" style={{ left: view.x, top: view.y }}>
          <Parts picked={picked} byId={byId} k={view.k} />
        </div>
      )}
      {ends
        ? handles && (["a", "b"] as const).map((end) => <span key={end} className="cv-handle" data-handle={end} style={{ left: ends[end].x * view.k + view.x, top: ends[end].y * view.k + view.y }} />)
        : box && (
            <span className={locked ? "cv-sel is-locked" : "cv-sel"} style={at(box, single?.rot)}>
              {handles && (
                <>
                  {/* A side can be dragged too, and shows nothing. Text is as tall as its words: only its width is in hand. */}
                  {(single?.kind === "text" ? (small ? ["e"] : ["e", "w"]) : small ? ["se"] : [...sides, ...CORNERS]).map((h) => (
                    <span key={h} className={h.length === 1 && single?.kind !== "text" ? "cv-handle cv-side" : small ? "cv-handle is-beside" : "cv-handle"} data-handle={h} />
                  ))}
                  <span className="cv-handle cv-rotate" data-handle="rotate">
                    <Icon name={RotateClockwiseIcon} size={12} />
                  </span>
                </>
              )}
            </span>
          )}
      {peers.map((peer) => peer.cursor && <Cursor key={`cur:${peer.id}`} id={peer.id} at={peer.cursor} view={view} color={peer.color} name={peer.name} agent={peer.agent} unverified={peer.unverified} />)}
      {agent && <Cursor id="agent" at={agent} view={view} color="purple" name="Agent" agent />}
    </div>
  );
}

/** The frames of several picked items, from the board's corner. Its own component, moved as one, so that panning, which changes none of them, draws none again. */
const Parts = memo(function Parts({ picked, byId, k }: { picked: readonly Item[]; byId: ById; k: number }) {
  return picked.map((item) => {
    const box = item.kind === "line" ? boundsOf(item, byId) : item;
    return <span key={item.id} className="cv-sel is-part" style={{ left: box.x * k, top: box.y * k, width: box.w * k, height: box.h * k, rotate: item.kind !== "line" && item.rot ? `${item.rot}deg` : undefined }} />;
  });
});

/** Someone's cursor on the board, with their name. An agent's has a mark beside it, so no name it gives itself passes for a person's. */
function Cursor({ id, at, view, color, name, agent, unverified }: { id: string; at: Pt; view: View; color: Color; name: string; agent?: boolean; unverified?: boolean }) {
  return (
    <span className="cv-peer-cursor" data-peer={id} style={{ transform: `translate(${at.x * view.k + view.x}px, ${at.y * view.k + view.y}px)`, "--peer": paint(color) } as CSSProperties}>
      <svg width="16" height="18" viewBox="0 0 18 20" aria-hidden>
        <path d="M2 1.5l13.5 7.2-6.1 1.6-3 5.9z" fill="var(--peer)" stroke="#fff" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      {agent ? (
        <span className="cv-peer-tag is-agent">
          <Icon name={AiSparklesIcon} size={12} />
          <span>{name}</span>
          {unverified && <small>· unverified</small>}
        </span>
      ) : (
        <span className="cv-peer-tag">{name}</span>
      )}
    </span>
  );
}
