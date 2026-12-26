// How each item of a board is drawn: a shape and its words, a sticky note, text, a pen stroke, a line with its heads,
// a picture. Each is one element on the board's world (board.tsx), placed and turned by its own box; the world's
// transform pans and zooms them all. Colors are the board's inks (styles.css), so each has its dark sheet.
import { Skeleton, SkeletonReveal } from "alto-ui/kit";
import { escapes } from "alto-ui/keys";
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { Color, Dash, Fill, Font, Item, LineItem, NoteItem, PenItem, ShapeItem, TextItem } from "../backend/src/board";
import { arrowPath, linePath, shapePath, strokePath, type Pt } from "./geometry";

export const inkOf = (color: Color) => `var(--c-${color})`;
export const fillOf = (fill: Fill) => (fill === "none" ? "none" : fill === "paper" ? "var(--surface)" : fill.endsWith("-soft") ? `var(--s-${fill.slice(0, -5)})` : `var(--c-${fill})`);
/** The ink that reads on a fill: the page's own, or over a strong fill the one made for it. */
const onFill = (fill: Fill) => (fill === "none" || fill === "paper" || fill.endsWith("-soft") ? "var(--ink)" : `var(--on-${fill})`);
export const fontOf = (font: Font) => (font === "serif" ? "var(--serif)" : font === "mono" ? "var(--mono)" : "var(--font)");
export const dashOf = (dash: Dash, sw: number) => (dash === "dash" ? `${sw * 3} ${sw * 2.5}` : dash === "dot" ? `0.1 ${sw * 2.2}` : undefined);

/** A picture's data by its name: from the board's file, once. null: it isn't there. */
export type Pictures = (id: string) => Promise<string | null>;

type Wordy = ShapeItem | NoteItem | TextItem;

/**
 * An item's words, written where they are. While `editing` they are the person's: the board's copy isn't put over what
 * is being typed, and what was typed is given to `onText` as the caret leaves, with the height the words need.
 */
function Words({ item, editing, ready, onText, onFit }: { item: Wordy; editing: boolean; ready: boolean; onText: (text: string, need: number) => void; onFit: (item: Item, need: number) => void }) {
  const node = useRef<HTMLDivElement>(null);
  /** The height the item needs to hold its words: a text is as tall as they are, a note has its margins around them. */
  const need = () => (item.kind === "text" ? node.current!.parentElement!.offsetHeight : node.current!.offsetHeight + 32);
  useLayoutEffect(() => {
    const el = node.current!;
    if (!editing && el.textContent !== item.text) el.textContent = item.text;
    // Measured once the fonts are here: words in a font still on its way come to another height.
    if (!editing && ready && item.kind !== "shape") onFit(item, need());
  }, [item, editing, ready]);
  useEffect(() => {
    if (!editing) return;
    const el = node.current!;
    el.focus({ preventScroll: true });
    const all = document.createRange();
    all.selectNodeContents(el);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(all);
  }, [editing]);
  const color = item.color !== "auto" ? inkOf(item.color) : item.kind === "text" ? "var(--ink)" : onFill(item.fill);
  return (
    <div
      ref={node}
      className="cv-words"
      style={{ color, fontFamily: fontOf(item.font), fontSize: item.size, fontWeight: item.bold ? 500 : 400, fontStyle: item.italic ? "italic" : undefined, textAlign: item.align }}
      contentEditable={editing ? "plaintext-only" : undefined}
      suppressContentEditableWarning
      spellCheck={false}
      onBlur={editing ? (e) => onText(e.currentTarget.innerText.replace(/\n$/, ""), need()) : undefined}
      onKeyDown={
        editing
          ? (e) => {
              e.stopPropagation();
              // Escape leaves the words as typed; the board has the next one.
              if (escapes(e)) e.currentTarget.blur();
            }
          : undefined
      }
    />
  );
}

function Picture({ id, pictures }: { id: string; pictures: Pictures }) {
  const [src, setSrc] = useState<string | null>();
  useEffect(() => {
    let dead = false;
    void pictures(id).then(
      (data) => !dead && setSrc(data),
      () => !dead && setSrc(null),
    );
    return () => {
      dead = true;
    };
  }, [id, pictures]);
  if (src === null) return <div className="cv-missing">This picture didn't load.</div>;
  return (
    <SkeletonReveal loading={!src} skeleton={<Skeleton width="100%" height="100%" radius={8} />}>
      {src && <img src={src} alt="" draggable={false} />}
    </SkeletonReveal>
  );
}

function Stroke({ item }: { item: PenItem }) {
  const d = strokePath(item.points, item.w, item.h);
  return (
    <svg className="cv-svg" width={item.w} height={item.h}>
      <path d={d} fill="none" stroke={inkOf(item.color)} strokeWidth={item.sw} strokeLinecap="round" strokeLinejoin="round" opacity={item.hl ? 0.4 : undefined} />
      <path className="cv-hit" d={d} strokeWidth={Math.max(item.sw, 14)} />
    </svg>
  );
}

function Line({ item, a, b, flat, upTo }: { item: LineItem; a: Pt; b: Pt; flat: boolean; upTo: number }) {
  const { d, intoA, intoB } = linePath(a, b, item.route, flat);
  const ink = inkOf(item.color);
  const head = (kind: LineItem["start"], at: Pt, into: Pt) =>
    kind === "arrow" ? <path d={arrowPath(at, into, item.sw)} fill="none" stroke={ink} strokeWidth={item.sw} strokeLinecap="round" strokeLinejoin="round" /> : kind === "dot" ? <circle cx={at.x} cy={at.y} r={2.5 + item.sw} fill={ink} /> : null;
  return (
    <svg className="cv-svg" width={1} height={1}>
      <path d={d} fill="none" stroke={ink} strokeWidth={item.sw} strokeLinecap="round" strokeLinejoin="round" {...(upTo < 1 ? { pathLength: 1, strokeDasharray: `${upTo} 2` } : { strokeDasharray: dashOf(item.dash, item.sw) })} />
      {head(item.start, a, intoA)}
      {upTo === 1 && head(item.end, b, intoB)}
      <path className="cv-hit" d={d} strokeWidth={Math.max(item.sw, 14)} />
    </svg>
  );
}

/**
 * One item where it is. `ax` to `by` and `flat`: a line's ends as they are now, and the way it leaves them (geometry.ts
 * endsOf), so it follows what it is joined to; `upTo`: how much of the line is drawn, 0 to 1 (draw.ts). `faint`: the eraser is over it.
 */
export const ItemView = memo(function ItemView({ item, ax = 0, ay = 0, bx = 0, by = 0, flat = true, upTo = 1, editing, faint, ready, pictures, onText, onFit }: {
  item: Item;
  ax?: number;
  ay?: number;
  bx?: number;
  by?: number;
  flat?: boolean;
  upTo?: number;
  editing: boolean;
  faint: boolean;
  /** The page's fonts are loaded. */
  ready: boolean;
  pictures: Pictures;
  onText: (id: string, text: string, need: number) => void;
  onFit: (item: Item, need: number) => void;
}) {
  const box: CSSProperties = item.kind === "line" ? { left: 0, top: 0 } : { left: item.x, top: item.y, width: item.w, height: item.kind === "text" ? undefined : item.h, minHeight: item.kind === "text" ? item.h : undefined, rotate: item.rot ? `${item.rot}deg` : undefined };
  const words = item.kind === "shape" || item.kind === "note" || item.kind === "text" ? <Words item={item} editing={editing} ready={ready} onText={(text, need) => onText(item.id, text, need)} onFit={onFit} /> : null;
  return (
    <div className="cv-item" data-id={item.id} data-kind={item.kind} data-faint={faint || undefined} data-editing={editing || undefined} style={{ ...box, background: item.kind === "note" ? fillOf(item.fill) : undefined }}>
      {item.kind === "shape" && (
        <svg className="cv-svg" width={item.w} height={item.h}>
          <path d={shapePath(item.shape, item.w, item.h)} fill={fillOf(item.fill)} stroke={item.stroke === "none" ? "none" : inkOf(item.stroke)} strokeWidth={item.sw} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={dashOf(item.dash, item.sw)} />
        </svg>
      )}
      {item.kind === "pen" && <Stroke item={item} />}
      {item.kind === "line" && <Line item={item} a={{ x: ax, y: ay }} b={{ x: bx, y: by }} flat={flat} upTo={upTo} />}
      {item.kind === "image" && <Picture id={item.image} pictures={pictures} />}
      {words}
    </div>
  );
});
