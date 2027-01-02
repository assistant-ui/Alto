// The other people on a page, in the page itself: each one's caret where they are typing, with their name on a flag
// over it, and what they have selected marked in their color. Where each is comes from the file's list of who is here
// (host.ts's Peer.where), which every open page keeps saying of its own person (whereNow, below).
import { UserIcon } from "@hugeicons/core-free-icons";
import { Avatar } from "alto-ui/kit";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { PEER_COLORS, type Where } from "../shared/doc";
import { usePlaced } from "./placed";
import { offsetOf, placeAt } from "./words";
import "./peers.css";

/** Someone else on the page: the page they have it open in, their name and picture as far as Alto has said them, their color, and where they are. */
export type Cursor = { id: string; name?: string; image?: string; color: string; where?: Where };

/** A person's flag: their face and their name, on their color. */
const Flag = ({ cursor }: { cursor: Cursor }) => (
  <>
    <Avatar name={cursor.name} image={cursor.image} icon={cursor.name || cursor.image ? undefined : UserIcon} size={16} />
    <span>{cursor.name ?? "Someone"}</span>
  </>
);

/**
 * Where this page's own person is, to say to the file: their selection in the page's words, the blocks they picked
 * whole (`picks`), or nothing while the keyboard is elsewhere.
 */
export function whereNow(root: HTMLElement | null, picks: string[]): Where | undefined {
  if (picks.length) return { picks: picks.slice(0, 64) };
  const s = getSelection();
  if (!root || !s?.anchorNode || !s.focusNode || !root.contains(s.anchorNode) || !root.contains(s.focusNode)) return undefined;
  return stretch([s.anchorNode, s.anchorOffset], [s.focusNode, s.focusOffset]);
}

/** Words on the page as a place in its blocks, which `rangeIn` finds again on a page that was drawn anew. */
type Stretch = Exclude<Where, { picks: string[] }>;
function stretch(...ends: [from: [Node, number], to: [Node, number]]): Stretch | undefined {
  const [at, to] = ends.map(([node, offset]): [string, number] | undefined => {
    const row = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(".blk[data-id]");
    return row ? [row.dataset.id!, offsetOf(row, node, offset)] : undefined;
  });
  return at && to ? { at, to } : undefined;
}
/** `el`: a block's element. Undefined where a block is gone. */
function rangeIn(el: (block: string) => HTMLElement | null | undefined, { at, to }: Stretch): Range | undefined {
  const [from, upto] = [el(at[0]), el(to[0])];
  if (!from || !upto) return undefined;
  const range = document.createRange();
  range.setStart(...placeAt(from, at[1]));
  range.setEnd(...placeAt(upto, to[1]));
  // Selected backwards, the range came out empty: the same two ends the other way round.
  if (range.collapsed) (range.setStart(...placeAt(upto, to[1])), range.setEnd(...placeAt(from, at[1])));
  return range;
}

/** WebKit has no box for a caret after the last letter of words written right to left: it stands at that letter's left. */
function endOf({ startContainer: node, startOffset: at }: Range): { top: number; left: number; height: number } | undefined {
  if (!(node instanceof Text) || !at || node.data[at - 1] === "\n" || getComputedStyle(node.parentElement!).direction !== "rtl") return undefined;
  const letter = document.createRange();
  letter.setStart(node, at - 1);
  letter.setEnd(node, at);
  return [...letter.getClientRects()].at(-1);
}

/** A caret on the page, from the layer's own corner, and how high its line is. `whole`: a block picked whole, as a box instead. */
type Spot = { top: number; left: number; high: number; whole?: { width: number } };
/** The names the page's styles know each color's selection by (the CSS Custom Highlight API). */
const MARKS = PEER_COLORS.map((_, i) => `pages-peer-${i}`);

/**
 * `root`: the page's words. `el`: a block's element. `cursors`: everyone else who has the page open. Each caret is a
 * thin line in its person's color where their selection ends, with their face and name on a flag over it for a moment after
 * it moves, and again under the pointer; what they selected has their color under it (a highlight over the editor's
 * own text, which changes nothing in it). A block they picked whole has their color around it.
 */
export function Peers({ root, el, cursors }: { root: { current: HTMLElement | null }; el: (block: string) => HTMLElement | null | undefined; cursors: Cursor[] }) {
  const layer = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Record<string, Spot[]>>({});
  const place = () => {
    // With nobody else here the page isn't read, which would have the browser lay it out.
    const base = cursors.length ? layer.current?.getBoundingClientRect() : new DOMRect();
    if (!base) return;
    const next: Record<string, Spot[]> = {};
    const marks = PEER_COLORS.map((): Range[] => []);
    for (const c of cursors) {
      const w = c.where;
      if (!w) continue;
      if ("picks" in w) {
        next[c.id] = w.picks.flatMap((id) => {
          const box = el(id)?.getBoundingClientRect();
          return box ? [{ top: Math.round(box.top - base.top), left: Math.round(box.left - base.left), high: Math.round(box.height), whole: { width: Math.round(box.width) } }] : [];
        });
        continue;
      }
      const upto = el(w.to[0]);
      const picked = rangeIn(el, w);
      if (!upto || !picked) continue;
      const caret = document.createRange();
      caret.setStart(...placeAt(upto, w.to[1]));
      caret.collapse(true);
      // An empty line has no box of its own for a caret: it stands at the start of the block's first line.
      const line = parseFloat(getComputedStyle(upto).lineHeight) || 24;
      const rest = upto.getBoundingClientRect();
      const box = caret.getClientRects()[0] ?? endOf(caret) ?? { top: rest.top + parseFloat(getComputedStyle(upto).paddingTop), left: rest.left + parseFloat(getComputedStyle(upto).paddingLeft), height: line };
      next[c.id] = [{ top: Math.round(box.top - base.top), left: Math.round(box.left - base.left), high: Math.round(box.height || line) }];
      if (w.at[0] === w.to[0] && w.at[1] === w.to[1]) continue;
      marks[Math.max(0, PEER_COLORS.indexOf(c.color))]!.push(picked);
    }
    // Where the browser has no highlights of this kind, the carets still say where each person is.
    if (typeof Highlight !== "undefined" && CSS.highlights) MARKS.forEach((name, i) => CSS.highlights.set(name, new Highlight(...marks[i]!)));
    setSpots((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  };
  usePlaced(root, place);
  // A caret takes no clicks, so :hover never matches it: what is under the pointer is found here, also as the page scrolls under it.
  useEffect(() => {
    let at: { x: number; y: number } | undefined;
    const mark = () => {
      for (const caret of layer.current?.querySelectorAll(".peer-caret") ?? []) {
        // A little wider than the caret looks, so the pointer finds it.
        const r = at && caret.getBoundingClientRect();
        const near = !!r && at!.x >= r.left - 4 && at!.x <= r.right + 4 && at!.y >= r.top - 2 && at!.y <= r.bottom + 2;
        // On the flag, which is made anew where the caret goes, so the mark doesn't go with it.
        caret.firstElementChild?.toggleAttribute("data-under", near);
      }
    };
    const point = ({ clientX: x, clientY: y }: PointerEvent) => ((at = { x, y }), mark());
    // Out of the page, or the browser took the pointer: it is on nothing here.
    const leave = (e: PointerEvent) => void (!e.relatedTarget && ((at = undefined), mark()));
    const stop = new AbortController();
    const on = { signal: stop.signal };
    addEventListener("pointermove", point, on);
    addEventListener("pointerout", leave, on);
    addEventListener("pointercancel", leave, on);
    addEventListener("scroll", mark, { ...on, capture: true, passive: true });
    return () => stop.abort();
  }, []);
  useEffect(() => () => MARKS.forEach((name) => CSS.highlights?.delete(name)), []);
  return (
    <div ref={layer} className="peers" aria-hidden>
      {cursors.flatMap((c) =>
        (spots[c.id] ?? []).map((spot, i) =>
          spot.whole ? (
            <div key={`${c.id}:${i}`} className="peer-box" style={{ top: spot.top, left: spot.left, width: spot.whole.width, height: spot.high, "--color": c.color } as CSSProperties}>
              {i === 0 && (
                <span className="peer-flag">
                  <Flag cursor={c} />
                </span>
              )}
            </div>
          ) : (
            // Keyed by where it is, so the flag shows again each time the caret moves.
            <div key={c.id} className="peer-caret" style={{ top: spot.top, left: spot.left, height: spot.high, "--color": c.color } as CSSProperties}>
              <span key={`${spot.top}:${spot.left}`} className="peer-flag">
                <Flag cursor={c} />
              </span>
            </div>
          ),
        ),
      )}
    </div>
  );
}
