// The board as it is drawn this frame: its items and what is over them. What this person
// moves is where their pointer has it, at once. What anyone else moves (their drag, an agent's change, an undo in
// another window) comes in steps, and glides from one to the next, with the lines joined to it, its frame and
// their cursor, so all of it stays together. Only this draws every frame while something glides; the board
// works with where things are going. Nothing glides for someone who asked for less motion, or in a hidden tab,
// which shows how things are when it is looked at again.
import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import type { Item, LiveBox } from "../shared/board";
import type { ById } from "../shared/geometry";
import { Glide, Pace, samePlace, sendEvery, type Place } from "./glide";
import { Overlay, type Other, type OverlayProps } from "./overlay";
import { World, type WorldProps } from "./world";

/** How long a change of someone else's takes that comes at once: an agent's, an undo's. */
const ONCE_MS = 160;
/** How long an agent's cursor takes from one thing it changed to the next: long enough to be followed. */
const AGENT_MS = 280;
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)");

const sameOf = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const placeOf = (item: Item): Place => ({ x: item.x, y: item.y, w: item.w, h: item.h, rot: item.rot, ...("size" in item && { size: item.size }) });

/** `item` where someone has it in hand. */
export function held(item: Item, { from, to, ...box }: LiveBox): Item {
  const next = { ...item, ...box } as Item & { from?: string; to?: string };
  // The end of a line in hand is joined to what is under it, or to nothing.
  if (from !== undefined) next.from = from ?? undefined;
  if (to !== undefined) next.to = to ?? undefined;
  return next;
}

type StageProps = Omit<WorldProps, "items" | "byId"> &
  Omit<OverlayProps, "picked" | "byId" | "joining" | "peers"> & {
    /** The board with everything in hand over it: where each thing is, or is going. */
    items: readonly Item[];
    peers: readonly Other[];
    /** Whether this person moved the item: it is where they have it. */
    mine: (id: string) => boolean;
    picked: readonly string[];
    joining?: string;
  };

export function Stage({ items, peers, mine, picked, joining, view, ...rest }: StageProps) {
  const [frame, setFrame] = useState(0);
  const [motion] = useState(() => ({ glide: new Glide(), items: new Map<string, Item>(), peers: new Map<string, { peer: Other; pace: Pace }>(), of: undefined as readonly Item[] | undefined, by: undefined as readonly Other[] | undefined }));
  const { glide } = motion;
  // This frame's time: the one it is drawn for, or now for one that brings something new.
  const news = motion.of !== items || motion.by !== peers;
  const now = news || !frame ? performance.now() : frame;

  if (news) {
    const still = REDUCED.matches || document.hidden;
    /** How long each item in someone's hand takes to its new place: as long as their cursor takes. */
    const held = new Map<string, number>();
    const here = new Map<string, { peer: Other; pace: Pace }>();
    for (const peer of peers) {
      const was = motion.peers.get(peer.id);
      const pace = was?.pace ?? new Pace();
      here.set(peer.id, { peer, pace });
      // Each by their own: the list is made anew whenever anyone's changes, this person's included.
      if (was && sameOf(was.peer.cursor, peer.cursor) && sameOf(was.peer.live, peer.live) && sameOf(was.peer.drawing, peer.drawing)) continue;
      const over = peer.agent ? AGENT_MS : pace.beat(now, sendEvery(peers.length, Object.keys(peer.live ?? {}).length));
      const ms = still ? 0 : over;
      for (const id of Object.keys({ ...was?.peer.live, ...peer.live })) held.set(id, ms);
      if (peer.drawing) held.set(peer.drawing.id, ms);
      if (was?.peer.cursor && peer.cursor) glide.go(`cursor:${peer.id}`, was.peer.cursor, peer.cursor, now, ms);
    }
    motion.peers = here;
    const next = new Map<string, Item>();
    for (const item of items) {
      next.set(item.id, item);
      const was = motion.items.get(item.id);
      if (!was || was === item) continue;
      const to = placeOf(item);
      if (mine(item.id)) glide.go(item.id, to, to, now, 0);
      else if (!samePlace(placeOf(was), to)) glide.go(item.id, placeOf(was), to, now, still ? 0 : (held.get(item.id) ?? ONCE_MS));
    }
    motion.items = next;
    motion.of = items;
    motion.by = peers;
  }

  const moving = glide.moving(now);
  useEffect(() => {
    if (!moving) return;
    // Drawn in this frame, not in a task React finds time for after it.
    const id = requestAnimationFrame((at) => flushSync(() => setFrame(at)));
    return () => cancelAnimationFrame(id);
  });

  // What isn't on its way is the item itself, so only what moves is drawn again.
  const drawn = moving
    ? items.map((item) => {
        const place = glide.at(item.id, now);
        return place ? ({ ...item, ...place } as Item) : item;
      })
    : items;
  const byId: ById = useMemo(() => new Map(drawn.map((item) => [item.id, item])), [drawn]);
  const others = moving ? peers.map((peer) => ({ ...peer, cursor: peer.cursor && (glide.at(`cursor:${peer.id}`, now) ?? peer.cursor) })) : peers;
  const { parts, editing, faint, ready, pictures, onText, onLong, onFit, ...over } = rest;
  const chosen = useMemo(() => (editing ? [] : picked.flatMap((id) => byId.get(id) ?? [])), [picked, byId, editing]);
  return (
    <>
      <div className="cv-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        <World items={drawn} byId={byId} parts={parts} editing={editing} faint={faint} ready={ready} pictures={pictures} onText={onText} onLong={onLong} onFit={onFit} />
      </div>
      <Overlay {...over} view={view} picked={chosen} byId={byId} joining={joining ? byId.get(joining) : undefined} peers={others} />
    </>
  );
}
