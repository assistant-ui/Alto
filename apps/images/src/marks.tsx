// What is drawn on the picture, over it as an SVG in the shown picture's pixels, and the hand that draws it: a pen, a
// marker, an arrow, a line, a box, an ellipse, words. With the pointer in hand one is picked, moved, changed and removed.
import { onRestart } from "alto-ui/restart";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { TooLong } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { at, LINE, MARKER, markPath, MAX_POINTS, MAX_WORDS, scaleOf, strokePath, type Mark, type MarkEdit, type Matrix, type Points, type Size, type Stroke } from "../shared/picture";
import { linesOf } from "./render";
import type { Hand, Press } from "./stage";

export type Pen = { hand: "select" | Mark["kind"]; color: string; size: number; letters: number };
export const PEN: Pen = { hand: "pen", color: "#e5322d", size: 5, letters: 48 };

/** Sizes are chosen in thousandths of the picture's longer side as it shows, and kept in the original's pixels. */
export const unitOf = (size: Size, matrix: Matrix) => Math.max(size.w, size.h) / 1000 / scaleOf(matrix);

/** The points without those that change nothing by more than `off`. */
export function thinned(points: Points, off: number): Points {
  const n = points.length / 2;
  if (n < 3) return points;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const spans: [number, number][] = [[0, n - 1]];
  while (spans.length) {
    const [from, to] = spans.pop()!;
    const [x1, y1, x2, y2] = [points[from * 2]!, points[from * 2 + 1]!, points[to * 2]!, points[to * 2 + 1]!];
    const long = Math.hypot(x2 - x1, y2 - y1);
    let [most, there] = [off, 0];
    for (let i = from + 1; i < to; i++) {
      const [x, y] = [points[i * 2]!, points[i * 2 + 1]!];
      const far = long ? Math.abs((x2 - x1) * (y1 - y) - (x1 - x) * (y2 - y1)) / long : Math.hypot(x - x1, y - y1);
      if (far > most) [most, there] = [far, i];
    }
    if (there) (keep[there] = 1), spans.push([from, there], [there, to]);
  }
  const out = points.filter((_, i) => keep[i >> 1]);
  return out.length > MAX_POINTS * 2 ? thinned(points, off * 2) : out;
}

/** Where a mark is in the shown picture's pixels: its line, or about what its words take. */
function boxOf(mark: Mark, m: Matrix): { x: number; y: number; w: number; h: number } {
  if (mark.kind === "text") {
    const [x, y] = at(m, mark.points[0]!, mark.points[1]!);
    const lines = (mark.text ?? "").split("\n");
    const size = mark.size * scaleOf(m);
    const [w, h] = [Math.max(size * 0.6, ...lines.map((line) => wide(line) * size)), lines.length * size * LINE];
    return { x: x - w / 2, y: y - h / 2, w, h };
  }
  const all = Array.from({ length: mark.points.length / 2 }, (_, i) => at(m, mark.points[i * 2]!, mark.points[i * 2 + 1]!));
  const half = (mark.size * scaleOf(m) * (mark.kind === "marker" ? MARKER.wider : 1)) / 2;
  const [l, t] = [Math.min(...all.map(([x]) => x)) - half, Math.min(...all.map(([, y]) => y)) - half];
  return { x: l, y: t, w: Math.max(...all.map(([x]) => x)) + half - l, h: Math.max(...all.map(([, y]) => y)) + half - t };
}
let measuring: CanvasRenderingContext2D | null | undefined;
/** How wide a line of words is, in heights of its letters. */
function wide(line: string): number {
  measuring ??= document.createElement("canvas").getContext("2d");
  if (!measuring) return line.length * 0.55;
  measuring.font = '500 100px "Geist", sans-serif';
  return measuring.measureText(line).width / 100;
}

/** `scale`: how large the picture is on the page, for what stays the same size there. `picks`: marks can be pressed. */
export function Marks({ marks, live, brush, matrix, size, scale, picks, picked, hidden }: {
  marks: readonly Mark[];
  /** The one being drawn. */
  live?: Mark;
  /** Strokes on their way into the picture, and the one under the finger. */
  brush: readonly (Stroke & { waits?: boolean })[];
  matrix: Matrix;
  size: Size;
  scale: number;
  picks?: boolean;
  picked?: string;
  /** Its words are being written. */
  hidden?: string;
}) {
  const one = (mark: Mark) => {
    if (mark.id === hidden) return null;
    if (mark.kind === "text") {
      const { size: high, lines } = linesOf(mark, matrix);
      const box = boxOf(mark, matrix);
      return (
        <g key={mark.id} data-mark={mark.id}>
          {picks && <rect className="mark-hit" x={box.x} y={box.y} width={box.w} height={box.h} />}
          <text fill={mark.color} fontSize={high} textAnchor="middle">
            {lines.map(({ text, x, y }, i) => (
              <tspan key={i} x={x} y={y}>
                {text}
              </tspan>
            ))}
          </text>
        </g>
      );
    }
    const { d, width } = markPath(mark, matrix);
    return (
      <g key={mark.id} data-mark={mark.id}>
        <path d={d} stroke={mark.color} strokeWidth={width} opacity={mark.kind === "marker" ? MARKER.opacity : undefined} />
        {picks && <path className="mark-hit" d={d} strokeWidth={Math.max(width, 16 / scale)} />}
      </g>
    );
  };
  const it = marks.find((mark) => mark.id === picked && mark.id !== hidden);
  const box = it && boxOf(it, matrix);
  const by = 4 / scale;
  return (
    <svg className="marks" viewBox={`0 0 ${size.w} ${size.h}`} data-picks={picks || undefined} aria-hidden>
      {brush.map((stroke) => (
        <path key={stroke.id} className="brush" data-kind={stroke.kind} data-waits={stroke.waits || undefined} d={strokePath(stroke, matrix)} strokeWidth={stroke.size * scaleOf(matrix)} />
      ))}
      {marks.map(one)}
      {live && one(live)}
      {box && <rect className="mark-box" x={box.x - by} y={box.y - by} width={box.w + by * 2} height={box.h + by * 2} rx={4 / scale} />}
      {it && gripsOf(it, matrix).map(([x, y], i) => <circle key={i} className="mark-grip" data-grip={i} cx={x} cy={y} r={5 / scale} />)}
    </svg>
  );
}
/** The points a mark is changed by: both ends of a line, two corners of a box, and for words the corner that sizes them. */
function gripsOf(mark: Mark, m: Matrix): [number, number][] {
  if (mark.kind === "pen" || mark.kind === "marker") return [];
  if (mark.kind === "text") {
    const { x, y, w, h } = boxOf(mark, m);
    return [[x + w, y + h]];
  }
  return [0, 2].map((i) => at(m, mark.points[i]!, mark.points[i + 1]!));
}

/** Where the second point goes with Shift held: a line by eighths of a turn, a square, a circle. */
function straight(kind: Mark["kind"], [x, y]: [number, number], to: { x: number; y: number }): [number, number] {
  const [w, h] = [to.x - x, to.y - y];
  if (kind === "rect" || kind === "ellipse") {
    const side = Math.max(Math.abs(w), Math.abs(h));
    return [x + side * (w < 0 ? -1 : 1), y + side * (h < 0 ? -1 : 1)];
  }
  const turn = Math.round(Math.atan2(h, w) / (Math.PI / 4)) * (Math.PI / 4);
  const long = Math.hypot(w, h);
  return [x + long * Math.cos(turn), y + long * Math.sin(turn)];
}

type Drawing = {
  pen: Pen;
  marks: readonly Mark[];
  picked?: string;
  matrix: Matrix;
  size: Size;
  scale: number;
  pick: (id: string | undefined) => void;
  /** Shows a mark as it is drawn or moved; undefined once it is let go. */
  show: (mark: Mark | undefined) => void;
  /** Keeps a new one. */
  keep: (mark: Mark) => void;
  /** Changes one that is there. */
  change: (mark: Mark, to: MarkEdit) => void;
  /** Opens a mark's words to write: a new mark, or one that is there. */
  write: (mark: Mark) => void;
  /** Says how to give up the press on a mark that is there, while it is under way. */
  holds: (drop: (() => void) | undefined) => void;
};

/** What a press on the picture does with a pen or the pointer in hand. */
export function draws({ pen, marks, picked, matrix, size, scale, pick, show, keep, change, write, holds }: Drawing, from: Press): Hand | undefined {
  /** One of the page's pixels, in the original's. */
  const dot = 1 / (scale * scaleOf(matrix));
  const unit = unitOf(size, matrix);
  const id = crypto.randomUUID();
  if (pen.hand === "select") {
    const grip = from.on.closest<SVGElement>("[data-grip]")?.dataset.grip;
    const there = grip !== undefined ? picked : from.on.closest<SVGElement>("[data-mark]")?.dataset.mark;
    const mark = marks.find((one) => one.id === there);
    pick(mark?.id);
    if (!mark) return undefined;
    let now: MarkEdit = {};
    const hand = (to: Press): MarkEdit => {
      if (grip === undefined) return { points: mark.points.map((n, i) => n + (i % 2 ? to.y - from.y : to.x - from.x)) };
      if (mark.kind === "text") {
        const [x, y] = [mark.points[0]!, mark.points[1]!];
        return { size: Math.max(unit * 6, mark.size * Math.max(0.05, Math.hypot(to.x - x, to.y - y) / Math.max(dot, Math.hypot(from.x - x, from.y - y)))) };
      }
      const other = Number(grip) ? 0 : 2;
      const [x, y] = to.shift ? straight(mark.kind, [mark.points[other]!, mark.points[other + 1]!], to) : [to.x, to.y];
      return { points: Number(grip) ? [mark.points[0]!, mark.points[1]!, x, y] : [x, y, mark.points[2]!, mark.points[3]!] };
    };
    // Words that are picked are written over with another press.
    const again = mark.kind === "text" && mark.id === picked && grip === undefined;
    let dropped = false;
    const drop = () => {
      dropped = true;
      holds(undefined);
      show(undefined);
    };
    holds(drop);
    return {
      move: (to) => dropped || show({ ...mark, ...(now = hand(to)) }),
      done: (_, moved) => {
        if (dropped) return;
        drop();
        if (moved) change(mark, now);
        else if (again) write(mark);
      },
      stop: drop,
    };
  }
  if (pen.hand === "text") {
    // On words that are there: those.
    const on = marks.find((mark) => mark.kind === "text" && mark.id === from.on.closest<SVGElement>("[data-mark]")?.dataset.mark);
    return { done: () => write(on ?? { id, kind: "text", color: pen.color, size: pen.letters * unit, points: [from.x, from.y], text: "" }) };
  }
  const mark: Mark = { id, kind: pen.hand, color: pen.color, size: pen.size * unit, points: [from.x, from.y] };
  const free = pen.hand === "pen" || pen.hand === "marker";
  if (free) show(mark);
  return {
    move: (to) => {
      if (free) {
        const { points } = mark;
        if (Math.hypot(to.x - points.at(-2)!, to.y - points.at(-1)!) < dot) return;
        mark.points = [...points, to.x, to.y];
      } else mark.points = [from.x, from.y, ...(to.shift ? straight(mark.kind, [from.x, from.y], to) : [to.x, to.y])];
      show({ ...mark });
    },
    done: (_, moved) => {
      show(undefined);
      // A shape has two points: a press alone draws none.
      if (free) keep({ ...mark, points: thinned(mark.points, dot * 0.4) });
      else if (moved && mark.points.length === 4) keep(mark);
    },
    stop: () => show(undefined),
  };
}

/** Words written where they will be, in their own size and color. Left empty, they are nothing. */
export function Writing({ mark, matrix, scale, onDone }: { mark: Mark; matrix: Matrix; scale: number; onDone: (text: string | undefined) => void }) {
  const [text, setText] = useState(mark.text ?? "");
  const field = useRef<HTMLTextAreaElement>(null);
  const over = useRef(false);
  const long = text.trim().length > MAX_WORDS;
  useEffect(() => (long ? onRestart(() => false) : undefined), [long]);
  const end = (to: string | undefined) => {
    if (over.current) return;
    over.current = true;
    onDone(to);
  };
  useLayoutEffect(() => {
    field.current!.focus({ preventScroll: true });
    field.current!.setSelectionRange(text.length, text.length);
  }, []);
  const [x, y] = at(matrix, mark.points[0]!, mark.points[1]!);
  return (
    <>
      <div className="writing" data-own style={{ left: x * scale, top: y * scale, fontSize: mark.size * scaleOf(matrix) * scale, lineHeight: LINE, color: mark.color }}>
        {/* As large as what is written, so the field is too. */}
        <span aria-hidden>{`${text || "Text"}\u200b`}</span>
        <textarea
          ref={field}
          aria-label="Text on the picture"
          placeholder="Text"
          aria-invalid={!!long || undefined}
          value={text}
          onChange={(e) => setText(e.target.value)}
          // Too long, the words stay open until they fit, or Escape gives them up.
          onBlur={() => (long ? requestAnimationFrame(() => field.current?.focus({ preventScroll: true })) : end(text.trim()))}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (escapes(e)) (e.stopPropagation(), end(undefined));
            else if (e.key === "Enter" && !e.shiftKey && !commitFirst(e)) (e.preventDefault(), e.stopPropagation(), long || end(text.trim()));
          }}
        />
      </div>
      {/* Long words run far out of sight, and the stage scrolls along with their caret: the line is the page's. */}
      {long && createPortal(<div className="writing-long"><TooLong length={text.trim().length} most={MAX_WORDS} to="keep it" /></div>, document.body)}
    </>
  );
}
