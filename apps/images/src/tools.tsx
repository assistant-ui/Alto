// The tools at the foot of the page: a bar with a button for each, which turns into the one that is pressed. Done keeps
// what it did, and Cancel, where there is something to give up, takes it back. The bar can be dragged by its grip.
import { AiBackgroundEraserIcon, ArrowMoveUpRightIcon, CircleIcon, CommentAdd01Icon, CropIcon, Cursor02Icon, Delete02Icon, DragDropVerticalIcon, EraserIcon, HighlighterIcon, PencilIcon, ImageUpscaleIcon, SlidersHorizontalIcon, SolidLine01Icon, SquareIcon, SquareLock02Icon, SquareUnlock02Icon, TextIcon } from "@hugeicons/core-free-icons";
import { radioKeys } from "alto-ui/keys";
import { ColorPicker, Icon, IconButton, Item, Menu, NumberField, Pop, Scrubber, Segments, Switch, Tip, useNarrow, type AnyIcon } from "alto-ui/kit";
import { keep, kept } from "alto-ui/kept";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { INKS, MAX_PIXELS, MAX_SIDE, natural, PLAIN_COLOR, type Color, type Cut, type Ink, type Look, type Mark, type Size, type Stroke } from "../shared/picture";
import type { Pen } from "./marks";
import type { Shown } from "./picture";
import { canvasOf, compose, type Painted } from "./render";

export const TOOLS = [
  { tool: "markup", label: "Markup", icon: HighlighterIcon },
  { tool: "comment", label: "Comment", icon: CommentAdd01Icon },
  { tool: "cut", label: "Remove BG", icon: AiBackgroundEraserIcon },
  { tool: "erase", label: "Erase", icon: EraserIcon },
  { tool: "crop", label: "Crop", icon: CropIcon },
  { tool: "resize", label: "Resize", icon: ImageUpscaleIcon },
  { tool: "adjust", label: "Adjust", icon: SlidersHorizontalIcon },
] as const satisfies readonly { tool: string; label: string; icon: AnyIcon }[];
export type Tool = (typeof TOOLS)[number]["tool"];

type Off = { x: number; y: number };
const HOME: Off = { x: 0, y: 0 };

/** `note`: a line over the bar, for what a tool has to say. `children`: the options of the tool in hand; without one, all the tools. */
export function Dock({ tool, note, open, children, onPick }: { tool: Tool | undefined; note?: ReactNode; open: number; children?: ReactNode; onPick: (tool: Tool) => void }) {
  const narrow = useNarrow();
  const node = useRef<HTMLDivElement>(null);
  const [off, setOff] = useState<Off>(() => kept<Off>("dock") ?? HOME);
  const drag = useRef<{ x: number; y: number; from: Off } | undefined>(undefined);
  const box = useRef<{ w: number; h: number } | undefined>(undefined);

  /** Where it goes, all of it on the page. */
  const settled = ({ x, y }: Off): Off => {
    const self = node.current!;
    const room = self.offsetParent as HTMLElement | null;
    if (!room) return { x, y };
    const side = Math.max(0, (room.clientWidth - self.offsetWidth) / 2 - 8);
    return { x: Math.max(-side, Math.min(side, x)), y: Math.max(48 - self.offsetTop, Math.min(0, y)) };
  };
  useLayoutEffect(() => {
    const self = node.current!;
    const place = () => {
      const { x, y } = narrow ? HOME : settled(off);
      self.style.translate = narrow ? "" : `calc(-50% + ${x}px) ${y}px`;
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  });
  // From one tool's width to the next one's.
  useLayoutEffect(() => {
    const self = node.current!;
    const [was, now] = [box.current, { w: self.offsetWidth, h: self.offsetHeight }];
    box.current = now;
    if (!was || narrow || (was.w === now.w && was.h === now.h) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    self.animate([{ width: `${was.w}px`, height: `${was.h}px` }, { width: `${now.w}px`, height: `${now.h}px` }], { duration: 260, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
  }, [tool, narrow]);

  const put = (to: Off) => {
    const there = settled(to);
    setOff(there);
    keep("dock", there.x || there.y ? there : undefined);
  };
  const grip = {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, y: e.clientY, from: settled(off) };
    },
    onPointerMove: (e: PointerEvent) => {
      const from = drag.current;
      if (from) put({ x: from.from.x + e.clientX - from.x, y: from.from.y + e.clientY - from.y });
    },
    onPointerUp: () => (drag.current = undefined),
    onPointerCancel: () => (drag.current = undefined),
    onDoubleClick: () => put(HOME),
    onKeyDown: (e: KeyboardEvent) => {
      const by = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
      if (!by) return;
      e.preventDefault();
      put({ x: off.x + by[0]!, y: off.y + by[1]! });
    },
  };

  return (
    <div ref={node} className="dock" data-tool={tool} role="toolbar" aria-label={tool ? TOOLS.find((one) => one.tool === tool)!.label : "Tools"}>
      {note && (
        <p className="dock-note" role="status">
          {note}
        </p>
      )}
      <div className="dock-in" key={tool ?? "all"}>
        {!narrow && <IconButton icon={DragDropVerticalIcon} label="Move the tools" side="top" className="dock-grip" {...grip} />}
        {children ??
          TOOLS.map(({ tool, label, icon }) =>
            narrow ? (
              <IconButton key={tool} icon={icon} label={label} side="top" size={18} onClick={() => onPick(tool)} />
            ) : (
              <button key={tool} type="button" className="tb" onClick={() => onPick(tool)}>
                <Icon name={icon} size={16} />
                {label}
                {tool === "comment" && open > 0 && <span className="count">{open}</span>}
              </button>
            ),
          )}
      </div>
    </div>
  );
}

const Done = ({ onDone, onCancel, busy }: { onDone: () => void; onCancel?: () => void; busy?: boolean }) => (
  <span className="dock-done">
    {onCancel && (
      <button type="button" className="tb" onClick={onCancel}>
        Cancel
      </button>
    )}
    <button type="button" className="solid-btn" disabled={busy} onClick={onDone}>
      Done
    </button>
  </span>
);

const inkName = (color: string) => {
  const ink = Object.entries(INKS).find(([, hex]) => hex === color)?.[0];
  return ink ? ink[0]!.toUpperCase() + ink.slice(1) : color;
};
/** Colors to choose one of, as dots, and any other in the field under them. */
function Colors({ label, value, none, onChange }: { label: string; value: string | null; none?: boolean; onChange: (color: string | null) => void }) {
  const options: (string | null)[] = [...(none ? [null] : []), ...(Object.keys(INKS) as Ink[]).map((ink) => INKS[ink])];
  const stop = options.includes(value) ? value : options[0];
  return (
    <>
      <div className="inks" role="radiogroup" aria-label={label} onKeyDown={(e) => radioKeys(e, (i) => onChange(options[i]!))}>
        {options.map((color) => {
          const name = color === null ? "None" : inkName(color);
          return (
            <Tip key={name} label={name}>
              <button type="button" role="radio" tabIndex={color === stop ? 0 : -1} aria-checked={color === value} aria-label={name} onMouseDown={(e) => e.preventDefault()} onClick={() => onChange(color)}>
                <span data-none={color === null || undefined} style={color ? { background: color } : undefined} />
              </button>
            </Tip>
          );
        })}
      </div>
      <ColorPicker label={label} value={value ?? "#ffffff"} onChange={onChange} />
    </>
  );
}
const Dot = ({ color }: { color: string | null }) => <span className="ink-dot" data-none={color === null || undefined} style={color ? { background: color } : undefined} />;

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
export function MarkupOptions({ pen, mark, size, onPen, onColor, onSize, onRemove, onDone }: { pen: Pen; mark?: Mark; size: number; onPen: (pen: Partial<Pen>) => void; onColor: (color: string) => void; onSize: (size: number, done: boolean) => void; onRemove: () => void; onDone: () => void }) {
  const narrow = useNarrow();
  const words = (mark?.kind ?? pen.hand) === "text";
  const color = mark?.color ?? pen.color;
  const idle = pen.hand === "select" && !mark;
  const sizes = <Scrubber label="Size" value={Math.round(size)} min={words ? 12 : 1} max={words ? 200 : 40} disabled={idle} onChange={(to) => onSize(to, false)} onDone={(to) => onSize(to, true)} />;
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
  /** No larger than a picture may be, with its shape kept where it is locked. */
  const put = (to: Size) => {
    const by = Math.min(1, MAX_SIDE / Math.max(to.w, to.h), Math.sqrt(MAX_PIXELS / (to.w * to.h)));
    onSize({ w: Math.max(1, Math.floor(to.w * by + 1e-6)), h: Math.max(1, Math.floor(to.h * by + 1e-6)) });
  };
  return (
    <>
      <div className="dock-number">
        <NumberField label="Width" before="W" value={size.w} min={1} max={MAX_SIDE} onChange={(w) => put({ w: Math.round(w), h: locked ? Math.max(1, Math.round((w * size.h) / size.w)) : size.h })} />
      </div>
      <IconButton icon={locked ? SquareLock02Icon : SquareUnlock02Icon} label={locked ? "Its shape is kept" : "Width and height by themselves"} side="top" swap on={locked} onClick={() => setLocked(!locked)} />
      <div className="dock-number">
        <NumberField label="Height" before="H" value={size.h} min={1} max={MAX_SIDE} onChange={(h) => put({ h: Math.round(h), w: locked ? Math.max(1, Math.round((h * size.w) / size.h)) : size.w })} />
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

const LOOKS: { name: string; color: Color }[] = [
  { name: "Original", color: PLAIN_COLOR },
  { name: "Vivid", color: { light: 4, contrast: 18, color: 40, warmth: 4 } },
  { name: "Warm", color: { light: 4, contrast: 4, color: 8, warmth: 45 } },
  { name: "Cool", color: { light: 0, contrast: 6, color: -6, warmth: -45 } },
  { name: "Fade", color: { light: 20, contrast: -34, color: -20, warmth: 10 } },
  { name: "Mono", color: { light: 0, contrast: 14, color: -100, warmth: 0 } },
];
const same = (a: Color, b: Color) => a.light === b.light && a.contrast === b.contrast && a.color === b.color && a.warmth === b.warmth;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

export function AdjustOptions({ shown, look, onColor, onDone, onCancel }: { shown: Shown; look: Look; onColor: (color: Color) => void; onDone: () => void; onCancel: () => void }) {
  const { color } = look;
  const { painted, full } = shown;
  /** The picture small, once, for all six. */
  const small = useMemo((): Painted => {
    const by = Math.min(1, 240 / Math.max(full.w, full.h));
    const [canvas, ctx] = canvasOf({ w: Math.max(1, Math.round(full.w * by)), h: Math.max(1, Math.round(full.h * by)) });
    ctx.drawImage(painted.picture, 0, 0, canvas.width, canvas.height);
    return { picture: canvas, key: `${painted.key}|small` };
  }, [painted, full]);
  return (
    <div className="adjust">
      <div className="looks" role="radiogroup" aria-label="Looks" onKeyDown={(e) => radioKeys(e, (i) => onColor(LOOKS[i]!.color))}>
        {LOOKS.map((one, i) => {
          const on = same(one.color, color);
          return (
            <button key={one.name} type="button" role="radio" aria-checked={on} tabIndex={on || (i === 0 && !LOOKS.some((other) => same(other.color, color))) ? 0 : -1} onClick={() => onColor(one.color)}>
              <Small painted={small} look={{ ...look, size: null, color: one.color }} full={full} />
              <span>{one.name}</span>
            </button>
          );
        })}
      </div>
      <div className="tones">
        <Scrubber label="Light" min={-100} value={color.light} format={signed} onChange={(light) => onColor({ ...color, light })} />
        <Scrubber label="Contrast" min={-100} value={color.contrast} format={signed} onChange={(contrast) => onColor({ ...color, contrast })} />
        <Scrubber label="Color" min={-100} value={color.color} format={signed} onChange={(strength) => onColor({ ...color, color: strength })} />
        <Scrubber label="Warmth" min={-100} value={color.warmth} format={signed} onChange={(warmth) => onColor({ ...color, warmth })} />
      </div>
      <Done onDone={onDone} onCancel={onCancel} />
    </div>
  );
}
function Small({ painted, look, full }: { painted: Painted; look: Look; full: Size }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const asked = JSON.stringify(look);
  useEffect(() => {
    const is = natural(look, full);
    compose(canvas.current!, painted, look, full, Math.min(1, 120 / Math.min(is.w, is.h)));
  }, [painted, asked, full]);
  return <canvas ref={canvas} aria-hidden />;
}
