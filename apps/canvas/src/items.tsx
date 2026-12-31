// How each item of a board is drawn: a shape and its words, a sticky note, text, a pen stroke, a line with its heads,
// a picture. Each is one element on the board's world, placed and turned by its own box; the world's
// transform pans and zooms them all. Colors are the board's inks, so each has its dark sheet.
import { Skeleton, SkeletonReveal } from "alto-ui/kit";
import { escapes } from "alto-ui/keys";
import { Base, lay, type Kept, type Save } from "alto-ui/lay";
import { onPageAway } from "alto-ui/on-page-away";
import { ownUndo } from "alto-ui/own-undo";
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { MAX_CHARS, type Color, type Dash, type Fill, type Font, type Item, type LineItem, type NoteItem, type PenItem, type ShapeItem, type TextItem } from "../shared/board";
import { arrowPath, linePath, shapePath, strokePath, type Pt } from "../shared/geometry";

const inkOf = (color: Color) => `var(--c-${color})`;
export const fillOf = (fill: Fill) => (fill === "none" ? "none" : fill === "paper" ? "var(--surface)" : fill.endsWith("-soft") ? `var(--s-${fill.slice(0, -5)})` : `var(--c-${fill})`);
/** The ink that reads on a fill: the page's own, or over a strong fill the one made for it. */
const onFill = (fill: Fill) => (fill === "none" || fill === "paper" || fill.endsWith("-soft") ? "var(--ink)" : `var(--on-${fill})`);
const fontOf = (font: Font) => (font === "serif" ? "var(--serif)" : font === "mono" ? "var(--mono)" : "var(--font)");
const dashOf = (dash: Dash, sw: number) => (dash === "dash" ? `${sw * 3} ${sw * 2.5}` : dash === "dot" ? `0.1 ${sw * 2.2}` : undefined);

/** A picture's data by its name: from the board's file, once. null: it isn't there. */
export type Pictures = (id: string) => Promise<string | null>;

export type Wordy = ShapeItem | NoteItem | TextItem;

/**
 * Why words are given to the board: their person paused (PAUSE_MS), the page goes out of sight or away, or the caret left
 * them. `text` is undefined when nothing was typed since they were last given: the board's own may be someone else's by
 * then. Answers whether the board took them; words it didn't are given again.
 */
type Given = "pause" | "hidden" | "left";
/** `from`: the board's words these were changed from; `caret`: where the caret is in them. */
export type OnText = (id: string, text: string | undefined, need: number, how: Given, from: string, caret: number) => Promise<Kept>;
/** An item's words are as long as they may be, and what came didn't go in: typed, or `pasted` (`blank`: into an item with no words). */
export type OnLong = (id: string, pasted?: { text: string; blank: boolean }) => void;
/** Where the caret goes in an item's words as they are next written in, by its id: all of them are picked else. */
export const resumeAt = new Map<string, number>();
/** How long a pause in typing is, before what was typed is given to the board. */
const PAUSE_MS = 600;

/** An element's text nodes and line breaks, in order, each with where it starts in the text. */
function leaves(el: Node): { node: Node; at: number; size: number }[] {
  const out: { node: Node; at: number; size: number }[] = [];
  let at = 0;
  const walk = (node: Node) => {
    const size = node.nodeType === Node.TEXT_NODE ? (node as Text).length : node.nodeName === "BR" ? 1 : 0;
    if (size || node.nodeType === Node.TEXT_NODE) {
      out.push({ node, at, size });
      at += size;
    } else node.childNodes.forEach(walk);
  };
  walk(el);
  return out;
}
/** Where the selection begins and ends in an element's text. Undefined: it isn't in it. */
function selectionIn(el: HTMLElement): [number, number] | undefined {
  const s = getSelection();
  if (!s?.rangeCount || !el.contains(s.anchorNode) || !el.contains(s.focusNode)) return undefined;
  const all = leaves(el);
  const place = (node: Node, offset: number) => {
    const own = all.find((leaf) => leaf.node === node);
    if (own) return own.at + offset;
    const next = node.childNodes[offset];
    const after = next && all.find((leaf) => next === leaf.node || next.contains(leaf.node));
    return after ? after.at : all.reduce((end, leaf) => (node.contains(leaf.node) ? leaf.at + leaf.size : end), 0);
  };
  const r = s.getRangeAt(0);
  return [place(r.startContainer, r.startOffset), place(r.endContainer, r.endOffset)];
}
function wordsIn(el: HTMLElement) {
  return el.innerText.replace(/\n$/, "");
}
/** Puts words into an element that is being written in, and the selection where it is to be in them. */
function setWords(el: HTMLElement, text: string, [start, end]: [number, number]) {
  // A line break that ends them has no line of its own to show without another.
  const words = document.createTextNode(text.endsWith("\n") ? `${text}\n` : text);
  el.replaceChildren(words);
  getSelection()?.setBaseAndExtent(words, Math.min(start, text.length), words, Math.min(end, text.length));
}

/** How Undo reads and writes the words (alto-ui/own-undo). */
const WORDS = {
  read: wordsIn,
  caret: (el: HTMLElement) => selectionIn(el)?.[1] ?? wordsIn(el).length,
  editable: (el: HTMLElement) => el.isContentEditable,
  write: (el: HTMLElement, text: string, caret: number) => setWords(el, text, [caret, caret]),
};

/**
 * An item's words, written where they are. While `editing`, what was typed is given to `onText`, with the height the words
 * need: at each pause, as the page goes, and as the caret leaves. What somebody else writes in them meanwhile is laid
 * together with what is typed (alto-ui/lay), the caret staying where it is in the words; not while a word is being
 * composed. `at` has the words and the board's they were changed from, always both in one step with the element: a key
 * may come before the next draw.
 */
function Words({ item, editing, ready, onText, onLong, onFit }: { item: Wordy; editing: boolean; ready: boolean; onText: (text: string | undefined, need: number, how: Given, from: string, caret: number) => Promise<Kept>; onLong: OnLong; onFit: (item: Item, need: () => number) => void }) {
  const node = useRef<HTMLDivElement>(null);
  /** The page's Undo while these words are written in. */
  const undo = useRef<ReturnType<typeof ownUndo<HTMLElement>>>(undefined);
  /** The height the item needs to hold its words: a text is as tall as they are, a note has its margins around them. */
  const need = () => (item.kind === "text" ? node.current!.parentElement!.offsetHeight : node.current!.offsetHeight + 32);
  /** `given`: the words as the board last got them from here, or had them; undefined when it didn't take them. `typed`: something was, since the caret came. `fits`: the words as they last were within MAX_CHARS. */
  const [at] = useState(() => ({ board: item.text, text: item.text, base: new Base(item.text), failed: [] as Save[], waits: undefined as Given | undefined, given: undefined as string | undefined, caret: 0, fits: item.text, typed: false, composing: false, open: false }));
  at.board = item.text;
  const [, drawAgain] = useState(0);
  useLayoutEffect(() => {
    const el = node.current!;
    if (!at.open && el.textContent !== item.text) el.textContent = item.text;
    // Measured once the fonts are here: words in a font still on its way come to another height.
    if (!editing && ready && item.kind !== "shape") onFit(item, need);
  }, [item, editing, ready]);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const written = () => wordsIn(node.current!);
  /** Lays what somebody else wrote since together with what is here. */
  const hear = () => {
    const el = node.current;
    if (!el || !at.open || at.composing || at.base.begins || at.board === at.base.from) return;
    const mine = written();
    // No room for what each of them wrote: these go in an item of their own as they are given (words.ts).
    if (lay(at.base.from, mine, at.board).text.length > MAX_CHARS) return;
    const { from, later } = at.base.heard(at.board);
    const both = lay(from, mine, at.board, false, later);
    at.given = at.board;
    at.text = at.fits = both.text;
    if (both.text === mine) return;
    const [start, end] = selectionIn(el) ?? [at.caret, at.caret];
    const [to, till] = [both.move(start), both.move(end)];
    // Words picked that somebody changed are picked no more: typing would take out what isn't seen yet.
    setWords(el, both.text, [both.text.slice(to, till) === mine.slice(start, end) ? to : till, till]);
    undo.current?.heard();
    at.caret = till;
  };
  /** What the board didn't take, once this is drawn without it: until then `item` still has those words, as if the board did. */
  const settle = () => {
    for (const sent of at.failed.splice(0)) {
      if (!at.base.failed(sent, at.board) || !node.current) continue;
      // The board's words were heard without them, and so these are too by now.
      const again = lay(sent.from, sent.text, written());
      if (again.text !== at.text) {
        setWords(node.current, (at.text = at.fits = again.text), [again.text.length, again.text.length]);
        undo.current?.heard();
      }
    }
    if (at.base.begins) return;
    // What came while the first words were on their way.
    hear();
    const how = at.waits;
    at.waits = undefined;
    if (how) give(how);
  };
  /** Takes back what was typed, dropped or composed past what the item holds, and says so. */
  const cut = () => {
    const text = written();
    if (text.length <= MAX_CHARS || text.length <= at.fits.length) return void (at.fits = text);
    setWords(node.current!, (at.text = at.fits), [at.caret, at.caret]);
    undo.current?.heard();
    onLong(item.id);
  };
  useLayoutEffect(() => settle());
  useLayoutEffect(hear, [item.text]);
  const give = (how: Given) => {
    clearTimeout(pause.current);
    const el = node.current;
    if (!at.open) return;
    // Past what the item holds while a word is composed: it is looked at once that is done (cut).
    if (how === "pause" && at.composing && written().length > MAX_CHARS) return;
    if (at.failed.length || at.base.begins) {
      // Until the next draw nobody knows what these words are changed from. As they go from the page nothing waits.
      if (how !== "left" && how !== "hidden") return void (at.waits = how);
      settle();
    }
    if (el) at.text = written();
    const { text, base } = at;
    const typed = text !== at.given || !el;
    if (how === "left") at.open = false;
    // Text with no words goes as the caret leaves it, not before.
    if (how !== "left" && (!typed || (item.kind === "text" && !text.trim()))) return;
    at.given = text;
    const sent = base.sent(text);
    const { begins } = base;
    // Without the least height the item keeps meanwhile: the words' own, and the margins around them.
    void onText(typed ? text : undefined, el ? el.offsetHeight + (item.kind === "text" ? 8 : 32) : 0, how, sent.from, at.caret).then((took) => {
      if (took) base.kept(sent, took);
      else if (at.open) {
        at.failed.push(sent);
        at.given = undefined;
      }
      if (at.open && (!took || begins)) drawAgain((n) => n + 1);
    });
  };
  const latest = useRef(give);
  latest.current = give;
  useEffect(() => {
    if (!editing) return;
    const el = node.current!;
    at.open = true;
    at.typed = at.composing = false;
    // The same Base: words given before the caret left can still be refused.
    at.base.heard(item.text);
    at.waits = undefined;
    at.given = at.text = at.fits = written();
    // Before what else hears the page go, which sends or keeps what the board has by then.
    const offAway = onPageAway(() => latest.current("hidden"), undefined, true);
    el.focus({ preventScroll: true });
    const resume = resumeAt.get(item.id);
    resumeAt.delete(item.id);
    const all = document.createRange();
    all.selectNodeContents(el);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(all);
    if (resume !== undefined) setWords(el, at.text, [resume, resume]);
    undo.current = ownUndo<HTMLElement>(el, WORDS);
    return () => {
      // The board's own Undo has these words from here on.
      undo.current?.forget();
      clearTimeout(pause.current);
      offAway();
      // Gone from the board while it was written in: its words are given all the same (keepWords).
      if (!node.current && at.typed) latest.current("hidden");
      at.open = false;
    };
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
      onInput={
        editing
          ? () => {
              at.typed = true;
              if (!at.composing) cut();
              at.text = written();
              at.caret = selectionIn(node.current!)?.[1] ?? at.text.length;
              clearTimeout(pause.current);
              pause.current = setTimeout(() => latest.current("pause"), PAUSE_MS);
            }
          : undefined
      }
      onSelect={editing ? () => void (at.caret = selectionIn(node.current!)?.[1] ?? at.caret) : undefined}
      onCompositionStart={editing ? () => void (at.composing = true) : undefined}
      onCompositionEnd={
        editing
          ? () => {
              at.composing = false;
              cut();
              hear();
              clearTimeout(pause.current);
              pause.current = setTimeout(() => latest.current("pause"), PAUSE_MS);
            }
          : undefined
      }
      onPaste={
        editing
          ? (e) => {
              const text = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
              const now = written();
              const [start, end] = selectionIn(node.current!) ?? [now.length, now.length];
              if (now.length - (end - start) + text.length <= MAX_CHARS) return;
              e.preventDefault();
              onLong(item.id, { text, blank: !now.trim() });
            }
          : undefined
      }
      onBlur={
        editing
          ? (e) => {
              give("left");
              // Not from a panel just opened, such as Fill: it closes as it loses the focus.
              if (!e.relatedTarget?.closest("[role=dialog]")) e.currentTarget.closest<HTMLElement>("[data-refocus]")?.focus({ preventScroll: true });
            }
          : undefined
      }
      onKeyDown={
        editing
          ? (e) => {
              // Undo is heard on the window (own-undo). The board leaves keys pressed in words alone (board.tsx).
              if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
              // The Enter that opened them, still held: all the words are selected, and it would take their place.
              if (e.key === "Enter" && e.repeat && !at.typed) e.preventDefault();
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
 * One item where it is. `ax` to `by` and `flat`: a line's ends as they are now, and the way it leaves them
 * (endsOf), so it follows what it is joined to; `upTo`: how much of the line is drawn, 0 to 1. `faint`: the eraser is over it.
 */
export const ItemView = memo(function ItemView({ item, ax = 0, ay = 0, bx = 0, by = 0, flat = true, upTo = 1, editing, faint, ready, pictures, onText, onLong, onFit }: {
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
  onText: OnText;
  onLong: OnLong;
  onFit: (item: Item, need: () => number) => void;
}) {
  const box: CSSProperties = item.kind === "line" ? { left: 0, top: 0 } : { left: item.x, top: item.y, width: item.w, height: item.kind === "text" ? undefined : item.h, minHeight: item.kind === "text" ? item.h : undefined, rotate: item.rot ? `${item.rot}deg` : undefined };
  const words = item.kind === "shape" || item.kind === "note" || item.kind === "text" ? <Words item={item} editing={editing} ready={ready} onText={(text, need, how, from, caret) => onText(item.id, text, need, how, from, caret)} onLong={onLong} onFit={onFit} /> : null;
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
