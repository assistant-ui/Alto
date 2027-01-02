// Draw's page: a whiteboard that fills the window, live for everyone on the board. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md): the board is the ground, and the pen, Undo, Clear and Share float over it.
import { Delete02Icon, PencilEdit02Icon, Share08Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStatewire, type Statewire } from "statewire";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useAppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { Bar, Confirm, Icon, IconButton, MODAL, Pop, Tip, Toasts, Waiting, useNarrow, type Toast } from "alto-ui/kit";
import { radioKeys, shortcutKey } from "alto-ui/keys";
import { useCanWrite } from "alto-ui/live";
import { forgetMove, useMoveIn, useMoveSend } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { clear, commit, undo, COLORS, EDGE, MAX_POINTS, PEN_COLORS, PEN_SIZES, SIZES, type BoardCommands, type BoardState, type Stroke } from "../shared/board";
import { notKept, useKeepUnsent } from "../../shared/use-keep-unsent";
import { MOVE_WORDS, moveOf, type OldBoard } from "./move";

const BOARD_KEY = "draw:board";

// The files on this device that the person deleted in Alto: which board each showed. The boards stay in their account.
alto.onLiveFileRemoved((ids) => {
  for (const id of ids) {
    localStorage.removeItem(`${BOARD_KEY}:${id}`);
    forgetMove(`${BOARD_KEY}:${id}`);
  }
});

type Phase =
  | { kind: "connecting" }
  | { kind: "signed-out" }
  | { kind: "error"; message: string }
  | ({ kind: "ready" } & Picked);

/** The board to show, and `kept`: the board Draw made for this file while it was on this device, by its localStorage key. */
type Picked = { board: LiveWorker; kept?: OldBoard };

/** The board to show: a share link's, this file's, the last one, or a new one. */
async function pickBoard(): Promise<Picked> {
  const linked = await alto.liveWorkers.launched();
  if (linked) return { board: linked };
  // A shared file is one board. A local file remembers the board it last
  // showed, under its own id.
  // Outside Alto there is no file; a lookup that failed inside it is asked again, and a second failure shows, rather
  // than opening the primary file's board in its place.
  const liveFile = await alto.liveFile().catch((e: unknown) => (e instanceof CloudError && e.code === "no-shell" ? undefined : alto.liveFile()));
  const key = liveFile && !liveFile.primary ? `${BOARD_KEY}:${liveFile.id}` : BOARD_KEY;
  if (liveFile?.actor) {
    // Alto moved a file made on this device to a host: the board Draw made for it before moves into it.
    const id = localStorage.getItem(key);
    return { board: await alto.liveWorkers.open(liveFile.actor), ...(id && id !== liveFile.actor ? { kept: { key, id } } : {}) };
  }
  // Two tabs opening the same file for the first time make one board between them: the second waits, then finds it.
  const once = <T,>(fn: () => Promise<T>): Promise<T> => (navigator.locks ? navigator.locks.request(key, fn) : fn());
  return once(async () => {
    const last = localStorage.getItem(key);
    if (last) {
      try {
        return { board: await alto.liveWorkers.open(last) };
      } catch (e) {
        // Gone, or no longer ours: start a new one.
        if (!(e instanceof CloudError) || !["no-actor", "not-member"].includes(e.code)) throw e;
      }
    }
    const { id } = await alto.liveWorkers.create("Board");
    localStorage.setItem(key, id);
    return { board: await alto.liveWorkers.open(id) };
  });
}

/** A stroke at MAX_POINTS loses every other point, so a long stroke keeps its whole path, to where the pen is. */
function thin(points: number[]): number[] {
  const kept: number[] = [];
  for (let i = 0; i < points.length; i += 4) kept.push(points[i]!, points[i + 1]!);
  // The last point stays where the pen is.
  if ((points.length / 2) % 2 === 0) kept.push(points[points.length - 2]!, points[points.length - 1]!);
  return kept;
}

/** The default pen draws in the page's own ink: dark on light paper, light on dark. */
const INK = COLORS[0];
/** A second finger this soon after the first makes the two a pinch, not a stroke: until then the stroke isn't sent on. */
const PINCH_MS = 300;

function useBoard(): Phase {
  const [phase, setPhase] = useState<Phase>({ kind: "connecting" });
  useEffect(() => {
    let dead = false;
    (async () => {
      const picked = await pickBoard();
      if (!dead) setPhase({ kind: "ready", ...picked });
    })().catch((e: unknown) => {
      if (dead) return;
      if (e instanceof CloudError && e.code === "signed-out") setPhase({ kind: "signed-out" });
      else if (e instanceof CloudError && e.code === "bad-key") {
        setPhase({ kind: "error", message: "This share link no longer works. Ask for a new one." });
      } else setPhase({ kind: "error", message: errorText(e) });
    });
    return () => {
      dead = true;
    };
  }, []);
  return phase;
}

export function App() {
  const phase = useBoard();
  if (phase.kind === "ready") return <Board key={phase.board.id} board={phase.board} kept={phase.kept} />;
  // Until the board is found there is only the bar: finding it is short, and says nothing.
  return (
    <>
      {phase.kind !== "connecting" && (
        <div className="alone" role={phase.kind === "error" ? "alert" : undefined}>
          <p>{phase.kind === "error" ? phase.message : "Sign in to Alto to draw. A board is shared, so it lives in your account."}</p>
        </div>
      )}
      <Bar left={<Name />} />
    </>
  );
}

/** What this is, first in the bar: its name, or on a phone its picture alone. */
function Name() {
  const narrow = useNarrow();
  const name = useAppName();
  return (
    <h1 className={narrow ? "pill draw-round" : "pill is-words"} aria-label={name}>
      <Icon name={PencilEdit02Icon} />
      {!narrow && <span>{name}</span>}
    </h1>
  );
}

/** A color as it is drawn: the first is the page's ink, dark on a light board and light on a dark one. */
const shown = (color: string) => (color === INK ? "var(--ink)" : color);

/** The pen: its color and its size, each one of a few. */
function Pen({ color, size, onColor, onSize }: { color: string; size: number; onColor: (color: string) => void; onSize: (size: number) => void }) {
  return (
    <>
      <div className="pill" role="radiogroup" aria-label="Color" onKeyDown={(e) => radioKeys(e, (i) => onColor(PEN_COLORS[i]![0]))}>
        {PEN_COLORS.map(([hex, name]) => (
          <Tip key={hex} label={name}>
            <button type="button" role="radio" tabIndex={hex === color ? 0 : -1} aria-checked={hex === color} aria-label={name} className="ib pen-color" onClick={() => onColor(hex)}>
              <span style={{ background: shown(hex) }} />
            </button>
          </Tip>
        ))}
      </div>
      <div className="pill" role="radiogroup" aria-label="Size" onKeyDown={(e) => radioKeys(e, (i) => onSize(PEN_SIZES[i]![0]))}>
        {PEN_SIZES.map(([s, name]) => (
          <Tip key={s} label={name}>
            <button type="button" role="radio" tabIndex={s === size ? 0 : -1} aria-checked={s === size} aria-label={name} className={s === size ? "ib pen-size is-on" : "ib pen-size"} onClick={() => onSize(s)}>
              <span style={{ width: 4 + s * 400, height: 4 + s * 400 }} />
            </button>
          </Tip>
        ))}
      </div>
    </>
  );
}

/** The strokes drawn in this page, by id, and who that is, once the board said so or a stroke of theirs came back from it. */
const drawn = new Set<string>();
let me: string | undefined;

/**
 * What the person does shows, and counts for what they do next, before the board answers: Undo right after a stroke is
 * for that stroke (seen).
 */
function optimistic(draft: BoardState, command: Statewire.Command<BoardCommands>) {
  if (!me && drawn.size) {
    const mine = (s: Stroke) => s.by && drawn.has(s.id);
    me = draft.strokes.find(mine)?.by ?? Object.values(draft.live).find(mine)?.by;
  }
  switch (command.method) {
    case "commit":
      commit(draft, { ...command.params[0], ...(me && { by: me }) });
      return;
    case "undo":
      undo(draft, command.params[0], (s) => drawn.has(s.id) || (!!me && s.by === me));
      return;
    case "clear":
      clear(draft, command.params[0]);
      return;
    // Live strokes are painted locally while drawing, and moved-in boards apply once the host answers.
    case "draw":
    case "takeIn":
    case "me":
      return;
    default: {
      const _: never = command;
      return void _;
    }
  }
}

function trace(g: CanvasRenderingContext2D, s: Stroke, k: number, ink: string, from = 0) {
  g.strokeStyle = s.color === INK ? ink : s.color;
  g.lineWidth = s.size * k;
  g.beginPath();
  g.moveTo(s.points[from] * k, s.points[from + 1] * k);
  if (s.points.length === 2) g.lineTo(s.points[0] * k + 0.01, s.points[1] * k);
  for (let i = from + 2; i < s.points.length; i += 2) g.lineTo(s.points[i] * k, s.points[i + 1] * k);
  g.stroke();
}

function Board({ board, kept }: { board: LiveWorker; kept?: Picked["kept"] }) {
  const unsent = useKeepUnsent<BoardCommands>(board, ({ method }, answer) => (answer || method === "me" ? undefined : {}));
  const [transport] = useState(() => cloudTransport<BoardState, BoardCommands>(board));
  const { state, getState, commands, invoke, outbox, connection } = useStatewire<BoardState | undefined, BoardCommands>({ transport, optimistic, ...unsent.keeps });
  // Not on an empty board: a command marks the file as used, and New hands out a draft only while it is blank.
  const inked = !!state?.strokes.length;
  useEffect(() => {
    if (inked && !me) void commands.me().then((id) => (me = id), () => {});
  }, [inked, commands]);
  const sendMove = useMoveSend({ invoke, outbox, connection });
  // The board kept for this file moves into it, into the person's own file only.
  const moved = useMoveIn(!!state && !!kept && board.roles.includes("owner"), () => [moveOf(kept!, board.id, () => getState()!.strokes, (strokes) => sendMove("takeIn", strokes))], MOVE_WORDS);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const shownToasts = useMemo(() => (moved.toast ? [moved.toast, ...toasts] : toasts), [moved.toast, toasts]);
  const narrow = useNarrow();
  // A viewer watches: only the owner and editors draw (the backend refuses the rest).
  const writer = useCanWrite(board);
  // Clear takes every stroke, everyone's, and Undo can't bring them back: it asks first.
  /** The strokes on the board as Clear asked: only those go, not one drawn while it asks. */
  const [clearing, setClearing] = useState<string[]>();
  /** The strokes on the board as it shows, by id. */
  const seen = () => getState()?.strokes.map((s) => s.id);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ pointer: number; touch: boolean; at: number; stroke: Stroke } | null>(null);
  const pinching = useRef(false);
  const frame = useRef<number>(undefined);
  const painted = useRef<{
    strokes?: Stroke[];
    live: Stroke[];
    points?: number[];
    length: number;
    w: number;
    h: number;
    dpr: number;
    ink: string;
    g: CanvasRenderingContext2D;
  }>(undefined);
  const lastSent = useRef(0);
  /**
   * CSS pixels per board unit. A board is as wide as the canvas, and as tall as its ink: where the ink goes lower than
   * the canvas shows (drawn on a taller screen), or further right (drawn on a wider one), the board shrinks to fit it
   * all in. It holds still while a stroke is drawn, so each point of it is read with the scale it was drawn at.
   */
  const scale = useRef(1);

  const paint = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const { strokes, live } = getState() ?? {};
    const active = drawing.current?.stroke;
    const others = Object.values(live ?? {}).filter((s) => s.id !== active?.id);
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    const ink = getComputedStyle(c).getPropertyValue("--ink").trim() || INK;
    const last = painted.current;
    const sameView = last && last.w === w && last.h === h && last.dpr === dpr && last.ink === ink;
    const sameBoard = last && last.strokes === strokes && last.live.length === others.length && others.every((s, i) => s === last.live[i]);
    if (sameView && sameBoard && last.points === active?.points) return;
    const g = c.getContext("2d")!;
    painted.current = { strokes, live: others, points: active?.points, length: active?.points.length ?? 0, w, h, dpr, ink, g };
    if (sameView && sameBoard && !last.points && active) return trace(g, active, scale.current, ink);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.lineCap = "round";
    g.lineJoin = "round";
    const all = [...(strokes ?? []), ...others];
    if (!active) {
      let low = 0;
      let right = 1;
      for (const s of all)
        for (let i = 0; i < s.points.length; i += 2) {
          right = Math.max(right, s.points[i]! + s.size / 2);
          low = Math.max(low, s.points[i + 1]! + s.size / 2);
        }
      scale.current = w / right;
      if (low * scale.current > h) scale.current = h / low;
    }
    for (const s of all) trace(g, s, scale.current, ink);
    if (active) trace(g, active, scale.current, ink);
  }, [getState]);

  useLayoutEffect(paint, [paint, state]);
  useLayoutEffect(() => {
    const ro = new ResizeObserver(paint);
    if (canvas.current) ro.observe(canvas.current);
    // The ink follows the theme.
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", paint);
    return () => {
      if (frame.current !== undefined) cancelAnimationFrame(frame.current);
      frame.current = undefined;
      ro.disconnect();
      dark.removeEventListener("change", paint);
    };
  }, [paint]);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    // Kept on the board (EDGE): a window zoomed out to fit tall ink in a wide window (or a drag out past the canvas)
    // shows more than the board takes, and a stroke with a point past it isn't saved at all.
    const round = (n: number) => Math.min(EDGE.max, Math.max(EDGE.min, Math.round(n * 10000) / 10000));
    return [round((e.clientX - r.left) / scale.current), round((e.clientY - r.top) / scale.current)];
  };
  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === "touch") {
      // A primary touch starts a fresh gesture even if we missed the last finger lifting.
      if (e.isPrimary) pinching.current = false;
      else if (pinching.current) return;
    }
    const held = drawing.current;
    // A hand is often put down before the pen: the pen takes over, and what the touch drew is let go.
    const takeOver = !!held?.touch && e.pointerType === "pen" && e.button === 0;
    if (held && !takeOver) {
      // Two fingers to zoom, which the board doesn't do: nothing is drawn. A palm beside a pen leaves it drawing.
      if (held.touch && e.pointerType === "touch" && e.timeStamp - held.at < PINCH_MS) {
        pinching.current = true;
        drawing.current = null;
        paint();
      }
      return;
    }
    if (!state || !writer || e.button !== 0) return;
    canvas.current!.setPointerCapture(e.pointerId);
    const stroke = { id: crypto.randomUUID().slice(0, 18), color, size, points: point(e) };
    drawing.current = { pointer: e.pointerId, touch: e.pointerType === "touch", at: e.timeStamp, stroke };
    paint();
    // What the touch drew may show on the board as a stroke in progress: the pen's takes its place.
    if (takeOver) void notKept<typeof commands>(invoke).draw({ ...stroke, points: [...stroke.points] }).catch(() => {});
  };
  const append = (s: Stroke, e: React.PointerEvent) => {
    const [x, y] = point(e);
    if (e.type === "pointerup" && s.points.at(-2) === x && s.points.at(-1) === y) return;
    if (s.points.length + 2 > MAX_POINTS) s.points = thin(s.points);
    s.points.push(x, y);
  };
  const onMove = (e: React.PointerEvent) => {
    if (drawing.current?.pointer !== e.pointerId) return;
    const { stroke: s, touch, at } = drawing.current;
    append(s, e);
    frame.current ??= requestAnimationFrame(() => {
      frame.current = undefined;
      const last = painted.current;
      // Thinning replaces the path. Otherwise continue from the last painted point.
      if (!last || last.points !== s.points || last.dpr !== (window.devicePixelRatio || 1)) return paint();
      if (last.length === s.points.length) return;
      trace(last.g, s, scale.current, last.ink, last.length - 2);
      last.length = s.points.length;
    });
    const now = Date.now();
    if (now - lastSent.current > 60 && !(touch && e.timeStamp - at < PINCH_MS)) {
      lastSent.current = now;
      void notKept<typeof commands>(invoke).draw({ ...s, points: [...s.points] }).catch(() => {});
    }
  };
  const onUp = (e: React.PointerEvent) => {
    if (drawing.current?.pointer !== e.pointerId) return;
    const s = drawing.current.stroke;
    if (e.type === "pointerup") append(s, e);
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    drawing.current = null;
    drawn.add(s.id);
    void commands.commit(s).catch((e: unknown) => flash(errorText(e)));
    paint();
  };

  const flash = (text: string) => setToasts([{ id: Date.now(), text, problem: true }]);
  const share = async () => {
    try {
      await alto.share(board.id);
    } catch (e) {
      flash(errorText(e));
    }
  };

  const undoOwn = () => void commands.undo(seen()).catch((e: unknown) => flash(errorText(e)));
  // ⌘Z is the Undo button's. Not under a question, and not a held key's repeats: there is no Redo.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || shortcutKey(e) !== "z" || document.querySelector(MODAL)) return;
    e.preventDefault();
    if (!e.repeat && writer && state && !drawing.current) undoOwn();
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const pen = <Pen color={color} size={size} onColor={setColor} onSize={setSize} />;
  const blank = !!state && !state.strokes.length && !Object.keys(state.live).length;
  return (
    <>
      <canvas ref={canvas} className="canvas" data-view={writer ? undefined : ""} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
      {!state ? <Waiting connection={connection} worker={board} what="board" /> : blank && <p className="alone draw-blank">{writer ? "Draw anywhere." : "Nothing drawn yet."}</p>}
      <Bar
        left={
          <>
            <Name />
            {/* The pen is in the bar where there is room, and behind its color on a phone. */}
            {writer &&
              (narrow ? (
                <Pop label="Pen" align="start" className="pen-pop" tip="Pen" trigger={<button type="button" className="pill draw-round pen-color" aria-label="Pen"><span style={{ background: shown(color) }} /></button>}>
                  {pen}
                </Pop>
              ) : (
                pen
              ))}
          </>
        }
        right={
          <>
            {writer ? (
              // Only over a board that shows: one still on its way isn't what they'd undo or clear.
              <div className="pill">
                <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!state} onClick={undoOwn} />
                <IconButton icon={Delete02Icon} label="Clear" disabled={!state} onClick={() => setClearing(seen())} />
              </div>
            ) : (
              <p className="pill is-words">
                <span>View only</span>
              </p>
            )}
            <Tip label="Share">
              <button type="button" className={narrow ? "pill draw-round" : "pill is-words"} aria-label="Share" onClick={() => void share()}>
                <Icon name={Share08Icon} />
                {!narrow && <span>Share</span>}
              </button>
            </Tip>
          </>
        }
      />
      <Confirm open={!!clearing} onOpenChange={(open) => !open && setClearing(undefined)} title="Clear the board?" action="Clear" onAction={() => void commands.clear(clearing).catch((e: unknown) => flash(errorText(e)))}>
        Every stroke is gone for everyone on it, and Undo can't bring them back.
      </Confirm>
      <Toasts connection={connection} canEdit={writer} toasts={[...unsent.toasts, ...shownToasts]} onClose={(id) => (unsent.close(id), moved.close(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
      <MoveQuestion question={moved.question} />
    </>
  );
}
