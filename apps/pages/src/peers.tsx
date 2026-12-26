// The other people on a page, in the page itself: each one's caret where they are typing, with their name on a flag
// over it, and what they have selected marked in their color. Where each is comes from the file's list of who is here
// (host.ts's Peer.where), which every open page keeps saying of its own person (whereNow, below).
import { UserIcon } from "@hugeicons/core-free-icons";
import { Avatar } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { PEER_COLORS, type Where } from "../backend/src/doc";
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

/** A block's words as they count: its text, and a line break as one character. */
const COUNTED = NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT;
const counted = (row: HTMLElement) =>
  document.createTreeWalker(row, COUNTED, { acceptNode: (n) => (n.nodeType === Node.TEXT_NODE || n.nodeName === "BR" ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
/** How many characters into a block's words a place in its element is. */
function offsetOf(row: HTMLElement, node: Node, offset: number): number {
  const before = document.createRange();
  before.selectNodeContents(row);
  before.setEnd(node, offset);
  return before.toString().length + before.cloneContents().querySelectorAll("br").length;
}
/** The place in a block's element that many characters into its words: its end where the block has fewer. */
function placeAt(row: HTMLElement, at: number): [Node, number] {
  const walk = counted(row);
  let left = at;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const long = node.nodeType === Node.TEXT_NODE ? node.textContent!.length : 1;
    if (node.nodeType === Node.TEXT_NODE && left <= long) return [node, left];
    if (node.nodeType !== Node.TEXT_NODE && left < 1) return [node.parentNode!, [...node.parentNode!.childNodes].indexOf(node as ChildNode)];
    left -= long;
  }
  return [row, row.childNodes.length];
}

/**
 * Where this page's own person is, to say to the file: their selection in the page's words, the blocks they picked
 * whole (`picks`), or nothing while the keyboard is elsewhere.
 */
export function whereNow(root: HTMLElement | null, picks: string[]): Where | undefined {
  if (picks.length) return { picks: picks.slice(0, 64) };
  const s = getSelection();
  if (!root || !s?.anchorNode || !s.focusNode || !root.contains(s.anchorNode) || !root.contains(s.focusNode)) return undefined;
  const end = (node: Node, offset: number): [string, number] | undefined => {
    const row = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(".blk[data-id]");
    return row ? [row.dataset.id!, offsetOf(row, node, offset)] : undefined;
  };
  const at = end(s.anchorNode, s.anchorOffset);
  const to = end(s.focusNode, s.focusOffset);
  return at && to ? { at, to } : undefined;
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
    const base = layer.current?.getBoundingClientRect();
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
      const [from, upto] = [el(w.at[0]), el(w.to[0])];
      if (!from || !upto) continue;
      const caret = document.createRange();
      caret.setStart(...placeAt(upto, w.to[1]));
      caret.collapse(true);
      // An empty line has no box of its own for a caret: it stands at the start of the block's first line.
      const line = parseFloat(getComputedStyle(upto).lineHeight) || 24;
      const rest = upto.getBoundingClientRect();
      const box = caret.getClientRects()[0] ?? { top: rest.top + parseFloat(getComputedStyle(upto).paddingTop), left: rest.left + parseFloat(getComputedStyle(upto).paddingLeft), height: line };
      next[c.id] = [{ top: Math.round(box.top - base.top), left: Math.round(box.left - base.left), high: Math.round(box.height || line) }];
      if (w.at[0] === w.to[0] && w.at[1] === w.to[1]) continue;
      const picked = document.createRange();
      picked.setStart(...placeAt(from, w.at[1]));
      picked.setEnd(...placeAt(upto, w.to[1]));
      // Selected backwards, the range came out empty: the same two ends the other way round.
      if (picked.collapsed) (picked.setStart(...placeAt(upto, w.to[1])), picked.setEnd(...placeAt(from, w.at[1])));
      marks[Math.max(0, PEER_COLORS.indexOf(c.color))]!.push(picked);
    }
    // Where the browser has no highlights of this kind, the carets still say where each person is.
    if (typeof Highlight !== "undefined" && CSS.highlights) MARKS.forEach((name, i) => CSS.highlights.set(name, new Highlight(...marks[i]!)));
    setSpots((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  };
  useLayoutEffect(place);
  useEffect(() => {
    if (!root.current) return;
    const rows = new MutationObserver(place);
    rows.observe(root.current, { childList: true, subtree: true, characterData: true });
    const size = new ResizeObserver(place);
    size.observe(root.current);
    return () => (rows.disconnect(), size.disconnect());
  }, [root.current]);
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
