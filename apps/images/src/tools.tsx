// Per-tool option bars shown inside Dock: markup, comments, background removal, erase, and resize.
import { ArrowMoveUpRightIcon, CircleIcon, Cursor02Icon, Delete02Icon, HighlighterIcon, PencilIcon, SolidLine01Icon, SquareIcon, SquareLock02Icon, SquareUnlock02Icon, TextIcon } from "@hugeicons/core-free-icons";
import { Icon, IconButton, Item, Menu, NumberField, Pop, Scrubber, Segments, Switch, Tip, useNarrow, type AnyIcon } from "alto-ui/kit";
import { useRef, useState } from "react";
import { fitted, MAX_PIXELS, MAX_SIDE, natural, type Cut, type Look, type Mark, type Size, type Stroke } from "../shared/picture";
import { Colors, Done, Dot, inkName } from "./dock";
import type { Pen } from "./marks";

const HANDS: { hand: Pen["hand"]; label: string; icon: AnyIcon }[] = [
  { hand: "select", label: "Pick and move", icon: Cursor02Icon },
  { hand: "pen", label: "Pen", icon: PencilIcon },
  { hand: "marker", label: "Marker", icon: HighlighterIcon },
  { hand: "arrow", label: "Arrow", icon: ArrowMoveUpRightIcon },
  { hand: "line", label: "Line", icon: SolidLine01Icon },
  { hand: "rect", label: "Box", icon: SquareIcon },
  { hand: "ellipse", label: "Ellipse", icon: CircleIcon },
  { hand: "text", label: "Text", icon: TextIcon },
];
const SHAPES: readonly Pen["hand"][] = ["arrow", "line", "rect", "ellipse"];

/** `mark`: the one that is picked, which the color and the size are then of. Its size comes in `size`. */
export function MarkupOptions({ pen, mark, size, onPen, onColor, onSize, onRemove, onDone }: { pen: Pen; mark?: Mark; size: number; onPen: (pen: Partial<Pen>) => void; onColor: (color: string) => void; onSize: (size: number, end?: { done: boolean }) => void; onRemove: () => void; onDone: () => void }) {
  const narrow = useNarrow();
  const words = (mark?.kind ?? pen.hand) === "text";
  const color = mark?.color ?? pen.color;
  const idle = pen.hand === "select" && !mark;
  // One for each mark: when somebody else takes the mark away in the middle of a drag, the drag ends with it.
  const sizes = <Scrubber key={mark?.id} label="Size" value={Math.round(size)} min={words ? 12 : 1} max={words ? 200 : 40} disabled={idle} onChange={(to) => onSize(to)} onEnd={(to, done) => onSize(to, { done })} />;
  const shape = HANDS.find(({ hand }) => hand === pen.hand && SHAPES.includes(hand)) ?? HANDS[3]!;
  const hand = (one: (typeof HANDS)[number]) => <IconButton key={one.hand} icon={one.icon} label={one.label} side="top" on={pen.hand === one.hand} onClick={() => onPen({ hand: one.hand })} />;
  return (
    <>
      {HANDS.filter(({ hand }) => !narrow || !SHAPES.includes(hand)).slice(0, narrow ? 3 : undefined).map(hand)}
      {narrow && (
        <Menu label="Shapes" side="top" trigger={<IconButton icon={shape.icon} label="Shapes" on={SHAPES.includes(pen.hand)} />}>
          {HANDS.filter(({ hand }) => SHAPES.includes(hand)).map((one) => (
            <Item key={one.hand} icon={one.icon} checked={pen.hand === one.hand} onSelect={() => onPen({ hand: one.hand })}>
              {one.label}
            </Item>
          ))}
        </Menu>
      )}
      {narrow && hand(HANDS.at(-1)!)}
      <span className="pill-line" />
      <Pop
        label={narrow ? "Color and size" : "Color"}
        tip={narrow ? "Color and size" : "Color"}
        side="top"
        offset={12}
        disabled={idle}
        trigger={
          <button type="button" className="ib ink-open" aria-label={`Color: ${inkName(color)}`}>
            <Dot color={color} />
          </button>
        }
      >
        <div className="ink-pop">
          <Colors label="Color" value={color} onChange={(to) => to && onColor(to)} />
          {narrow && sizes}
        </div>
      </Pop>
      {!narrow && <div className="dock-size">{sizes}</div>}
      {mark && <IconButton icon={Delete02Icon} label="Delete" shortcut="delete" side="top" className="is-danger" onClick={onRemove} />}
      <Done onDone={onDone} />
    </>
  );
}

export function CommentOptions({ showing, open, resolved, onShow, onDone }: { showing: "open" | "resolved"; open: number; resolved: number; onShow: (showing: "open" | "resolved") => void; onDone: () => void }) {
  return (
    <>
      <Segments label="Comments" value={showing} options={[{ value: "open", label: open ? `Open ${open}` : "Open" }, { value: "resolved", label: resolved ? `Resolved ${resolved}` : "Resolved" }]} onChange={onShow} />
      <Done onDone={onDone} />
    </>
  );
}

/** `was`: the background is gone in the file already, so it can be put back. */
export function CutOptions({ cut, behind, was, onCut, onBehind, onKeep, onDone, onCancel }: { cut: Cut; behind: string | null; was: boolean; onCut: (cut: Cut) => void; onBehind: (color: string | null) => void; onKeep: () => void; onDone: () => void; onCancel: () => void }) {
  return (
    <>
      <div className="dock-size is-wide">
        <Scrubber label="Reach" value={cut.reach} onChange={(reach) => onCut({ ...cut, reach })} />
      </div>
      <Tip label="Also take it out where the subject closes around it" side="top">
        <div role="group" aria-label="Holes">
          <label className="dock-switch">
            Holes
            <Switch label="Holes" on={cut.inside} onChange={(inside) => onCut({ ...cut, inside })} />
          </label>
        </div>
      </Tip>
      <Pop
        label="Color behind it"
        side="top"
        offset={12}
        trigger={
          <button type="button" className="tb" aria-label={`Behind it: ${behind ? inkName(behind) : "nothing"}`}>
            <Dot color={behind} />
            Behind
          </button>
        }
      >
        <div className="ink-pop">
          <Colors label="Color behind it" value={behind} none onChange={onBehind} />
        </div>
      </Pop>
      {was && (
        <button type="button" className="tb" onClick={onKeep}>
          Put it back
        </button>
      )}
      <Done onDone={onDone} onCancel={onCancel} />
    </>
  );
}

export type Brush = { kind: Stroke["kind"]; size: number };
export const BRUSH: Brush = { kind: "fill", size: 48 };
export const BRUSHES = { least: 4, most: 240 };
export function EraseOptions({ brush, onBrush, onDone }: { brush: Brush; onBrush: (brush: Partial<Brush>) => void; onDone: () => void }) {
  return (
    <>
      <Segments label="What the brush does" value={brush.kind} options={[{ value: "fill", label: "Fill in" }, { value: "erase", label: "Erase" }, { value: "restore", label: "Bring back" }]} onChange={(kind) => onBrush({ kind })} />
      <div className="dock-size">
        <Scrubber label="Brush" value={brush.size} min={BRUSHES.least} max={BRUSHES.most} onChange={(size) => onBrush({ size })} />
      </div>
      <Done onDone={onDone} />
    </>
  );
}

const PARTS = [0.25, 0.5, 0.75, 1, 1.5, 2];
export function ResizeOptions({ look, full, size, onSize, onDone, onCancel }: { look: Look; full: Size; size: Size; onSize: (size: Size | null) => void; onDone: () => void; onCancel: () => void }) {
  const [locked, setLocked] = useState(true);
  const is = natural(look, full);
  /** The last size that was made in a shape that is kept. Whole pixels are a little off it, and would be farther off with each size made of the one before. */
  const last = useRef<{ size: Size; shape: Size }>(undefined);
  const like = (Math.abs((size.w * is.h) / is.w - size.h) < 1 || Math.abs((size.h * is.w) / is.h - size.w) < 1) && is;
  const shape = last.current?.size.w === size.w && last.current.size.h === size.h ? last.current.shape : like || size;
  /** No larger than a picture may be, with its shape kept where it is locked. */
  const put = (to: Size) => {
    const next = fitted(to);
    last.current = locked ? { size: next, shape } : undefined;
    onSize(next);
  };
  return (
    <>
      <div className="dock-number">
        <NumberField label="Width" before="W" value={size.w} min={1} max={MAX_SIDE} onChange={(w) => put({ w: Math.round(w), h: locked ? Math.max(1, Math.round((w * shape.h) / shape.w)) : size.h })} />
      </div>
      <IconButton icon={locked ? SquareLock02Icon : SquareUnlock02Icon} label={locked ? "Its shape is kept" : "Width and height by themselves"} side="top" swap on={locked} onClick={() => setLocked(!locked)} />
      <div className="dock-number">
        <NumberField label="Height" before="H" value={size.h} min={1} max={MAX_SIDE} onChange={(h) => put({ h: Math.round(h), w: locked ? Math.max(1, Math.round((h * shape.w) / shape.h)) : size.w })} />
      </div>
      <Menu
        label="Size"
        side="top"
        align="center"
        trigger={
          <button type="button" className="tb">
            {Math.round((size.w / is.w) * 100)}%
            <Icon name="chevron-down" size={14} />
          </button>
        }
      >
        {PARTS.map((part) => {
          const to = { w: Math.round(is.w * part), h: Math.round(is.h * part) };
          return (
            <Item key={part} disabled={to.w * to.h > MAX_PIXELS || Math.max(to.w, to.h) > MAX_SIDE} checked={to.w === size.w && to.h === size.h} end={`${to.w} × ${to.h}`} onSelect={() => onSize(part === 1 ? null : to)}>
              {part * 100}%
            </Item>
          );
        })}
      </Menu>
      <Done onDone={onDone} onCancel={onCancel} />
    </>
  );
}
