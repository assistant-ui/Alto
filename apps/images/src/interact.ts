// Tool state, pointer actions on the stage, selected mark editing, and global keyboard shortcuts for Images.
import { keep, kept } from "alto-ui/kept";
import { composing, escapes, shortcutKey } from "alto-ui/keys";
import { MODAL } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";
import { REACH } from "../shared/agent";
import { at, scaleOf, type Cut, type Look, type Mark, type MarkEdit, type Matrix, type Size, type Stroke } from "../shared/picture";
import type { Place } from "./comments";
import type { History } from "./history";
import { draws, PEN, thinned, type Pen } from "./marks";
import type { Frame, Hand, Press, Zoom } from "./stage";
import type { Tool } from "./dock";
import { BRUSH, BRUSHES, type Brush } from "./tools";

const EDGE = 12;

export const typing = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest("input, textarea, [contenteditable]");
/** A menu or a popover is open, and has the keys. */
const popped = () => !!document.querySelector(`.menu:popover-open, .pop:popover-open, ${MODAL}`);

/** The tool in hand, its uncommitted draft, and local pointer state. Cleared when another picture arrives. */
export function useTools(pictureId: string | undefined, cut: Cut | null | undefined, clearHistory: () => void) {
  const [tool, setTool] = useState<Tool>();
  /** What is chosen of the whole picture, until Done. */
  const [draft, setDraft] = useState<Partial<Look>>();
  const [pen, setPen] = useState<Pen>(() => ({ ...PEN, ...kept<Pen>("pen") }));
  const [brush, setBrush] = useState<Brush>(() => ({ ...BRUSH, ...kept<Brush>("brush") }));
  const [picked, setPicked] = useState<string>();
  /** A mark as it is drawn, moved or changed, and a stroke under the finger. */
  const [live, setLive] = useState<Mark>();
  const [stroke, setStroke] = useState<Stroke>();
  const [writing, setWriting] = useState<Mark>();
  /** Where a new comment goes, and the part that is dragged for one. */
  const [place, setPlace] = useState<Place>();
  const [part, setPart] = useState<Place>();
  const [showing, setShowing] = useState<"open" | "resolved">("open");
  const [pins, setPins] = useState(true);
  /** Gives up the press on a mark: let go, it then changes nothing. */
  const held = useRef<() => void>(undefined);
  const leave = () => {
    setTool(undefined);
    setDraft(undefined);
    setPicked(undefined);
    setPlace(undefined);
    setShowing("open");
  };
  const pick = (to: Tool) => {
    leave();
    setTool(to);
    // A cut the file has is shown from there: a copy of it here would go back over another window's change at Done.
    if (to === "cut" && !cut) setDraft({ cut: { reach: REACH, inside: true } });
  };
  /** The picture this page put here, or went back to. Somebody else's in its place ends the steps. */
  const own = useRef<string>(undefined);
  useEffect(() => {
    leave();
    if (own.current !== pictureId) clearHistory();
    own.current = pictureId;
  }, [pictureId]);
  useEffect(() => {
    if (tool === "cut" && !cut && !draft?.cut) leave();
  }, [tool, cut, draft?.cut]);
  // Its field takes what is typed as it goes too, and by then the tool may be left.
  const inHand = useRef(tool);
  inHand.current = tool;
  const setSize = (size: Look["size"]) => {
    if (inHand.current === "resize") setDraft({ size });
  };
  const setHand = (change: Partial<Pen>) => {
    if (change.hand) setPicked(undefined);
    const next = { ...pen, ...change };
    setPen(next);
    // A picker isn't what somebody comes back to draw with.
    keep("pen", { ...next, hand: next.hand === "select" ? "pen" : next.hand });
  };
  const changeBrush = (change: Partial<Brush>) => {
    const next = { ...brush, ...change };
    setBrush(next);
    keep("brush", next);
  };

  return { tool, draft, setDraft, setSize, pen, brush, picked, setPicked, live, setLive, stroke, setStroke, writing, setWriting, place, setPlace, part, setPart, showing, setShowing, pins, setPins, held, own, leave, pick, setHand, changeBrush };
}

export type Tools = ReturnType<typeof useTools>;

type StagePressContext = {
  tools: Tools;
  marks: readonly Mark[];
  matrix: Matrix;
  size: Size;
  frame: Frame | undefined;
  unit: number;
  onPaint: (stroke: Stroke) => void;
  onMark: (mark: Mark) => void;
  onChange: (mark: Mark, to: MarkEdit) => void;
};

/** What a press on the picture does for the active tool (erase, comment, or markup). */
export function stagePress({ tools, marks, matrix, size, frame, unit, onPaint, onMark, onChange }: StagePressContext, from: Press): Hand | undefined {
  const { tool, brush, pen, picked, writing, held, setStroke, setPart, setPlace, setPicked, setLive, setWriting } = tools;
  const inside = ({ x, y }: Press) => {
    const [left, top] = at(matrix, x, y);
    return left >= 0 && top >= 0 && left <= size.w && top <= size.h;
  };
  if (tool === "erase") {
    const one: Stroke = { id: crypto.randomUUID(), kind: brush.kind, size: Math.max(0.5, brush.size * unit), points: [from.x, from.y] };
    const dot = 1 / (frame!.scale * scaleOf(matrix));
    setStroke(one);
    return {
      move: ({ x, y }) => {
        if (Math.hypot(x - one.points.at(-2)!, y - one.points.at(-1)!) < dot) return;
        one.points = [...one.points, x, y];
        setStroke({ ...one });
      },
      done: () => {
        setStroke(undefined);
        onPaint({ ...one, points: thinned(one.points, dot * 0.5) });
      },
      stop: () => setStroke(undefined),
    };
  }
  if (tool === "comment") {
    if (!inside(from)) return undefined;
    const rect = (to: Press): Place => ({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) });
    return {
      move: (to) => setPart(rect(to)),
      done: (to) => {
        setPart(undefined);
        const near = Math.abs(to.client.x - from.client.x) < EDGE || Math.abs(to.client.y - from.client.y) < EDGE;
        setPlace(near ? { x: from.x, y: from.y } : rect(to));
      },
      stop: () => setPart(undefined),
    };
  }
  // That press ended the words.
  if (writing) return {};
  if (pen.hand === "text" && !inside(from)) return undefined;
  return draws({ pen, marks, picked, matrix, size, scale: frame!.scale, pick: setPicked, show: setLive, keep: onMark, change: onChange, write: (one) => (setPicked(undefined), setWriting(one)), holds: (drop) => (held.current = drop) }, from);
}

/** Editing actions for text entry and the currently picked mark's color and size. */
export function markEditing(tools: Tools, marks: readonly Mark[], unit: number, onChange: (mark: Mark, to: MarkEdit) => void, onUnmark: (id: string) => void) {
  const { pen, picked, live, setWriting, setHand, setPicked, setLive } = tools;
  const chosen = marks.find(({ id }) => id === picked);
  const wrote = (one: Mark, text: string | undefined) => {
    setWriting(undefined);
    if (text === undefined || text === one.text) return;
    if (!text) return onUnmark(one.id);
    onChange(one, { text });
    setHand({ hand: "select" });
    setPicked(one.id);
  };
  const recolor = (color: string) => {
    setHand({ color });
    if (chosen && chosen.color !== color) onChange(chosen, { color });
  };
  /** The slider at a size, or its `end` there. With a mark picked the drag shows on a copy of it, which goes at the end; the mark, and the pen with it, take a size that is kept. */
  const resize = (to: number, end?: { done: boolean }) => {
    const hold = () => setHand((chosen?.kind ?? pen.hand) === "text" ? { letters: to } : { size: to });
    if (end) setLive(undefined);
    if (!chosen) return end ? undefined : hold();
    const size = to * unit;
    if (!end) setLive({ ...chosen, size });
    else if (end.done) {
      hold();
      onChange(chosen, { size });
    }
  };
  const sizeNow = live && live.id === picked ? live.size / unit : chosen ? chosen.size / unit : pen.hand === "text" ? pen.letters : pen.size;
  return { chosen, wrote, recolor, resize, sizeNow };
}

type Shortcuts = {
  tools: Tools;
  canEdit: boolean;
  hasPicture: boolean;
  busy: boolean;
  history: History;
  zoom: Zoom;
  done: () => void;
  removePicked: () => void;
};

/** Global keyboard shortcuts for undo/redo, tool commit/escape, zoom, delete, and brush size. */
export function useShortcuts(ctx: Shortcuts) {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing(e) || typing(e.target) || popped()) return;
    const { tools } = ctx;
    const command = e.metaKey || e.ctrlKey;
    const key = shortcutKey(e);
    const does = () => {
      if (command) {
        if (!ctx.canEdit || e.altKey) return false;
        // A mark in the hand is given up first: let go, it would come back over what the step takes away.
        if (key === "z") return tools.held.current?.(), (e.shiftKey ? ctx.history.redo : ctx.history.undo)?.(), true;
        if (key === "y") return tools.held.current?.(), ctx.history.redo?.(), true;
        return false;
      }
      if (escapes(e)) {
        if (tools.held.current) return tools.held.current(), true;
        if (tools.place) return tools.setPlace(undefined), true;
        if (tools.picked) return tools.setPicked(undefined), true;
        return tools.tool ? (tools.leave(), true) : false;
      }
      if (key === "enter" && tools.tool && tools.tool !== "crop" && !(e.target as Element).closest?.("button")) return ctx.done(), true;
      if ((key === "backspace" || key === "delete") && tools.picked) return tools.held.current?.(), ctx.removePicked(), true;
      if (key === "+" || key === "=") return ctx.zoom.step(1), true;
      if (key === "-") return ctx.zoom.step(-1), true;
      if (key === "0") return ctx.zoom.whole(), true;
      if (key === "1") return ctx.zoom.to(1), true;
      if (tools.tool === "erase" && (key === "[" || key === "]")) return tools.changeBrush({ size: Math.min(BRUSHES.most, Math.max(BRUSHES.least, Math.round(tools.brush.size * (key === "]" ? 1.25 : 0.8)))) }), true;
      return false;
    };
    if (ctx.hasPicture && !ctx.busy && does()) e.preventDefault();
  };
  const keyed = useRef(onKey);
  keyed.current = onKey;
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyed.current(e);
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);
}
