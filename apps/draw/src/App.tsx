// Draw's page: a whiteboard that fills the window, live for everyone on the board. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md): the board is the ground, and the pen, Undo, Clear and Share float over it.
import { Delete02Icon, PencilEdit02Icon, Share08Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStatewire } from "statewire";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useAppName } from "alto-ui/app-name";
import { Confirm, Icon, IconButton, Pop, Tip, Toasts, Waiting, useNarrow, type Toast } from "alto-ui/kit";
import { radioKeys } from "alto-ui/keys";
import { useCanWrite } from "alto-ui/live";
import { COLOR_NAMES, COLORS, EDGE, MAX_POINTS, SIZE_NAMES, SIZES, type BoardCommands, type BoardState, type Stroke } from "./board";
import { moveBoard } from "./move";

const BOARD_KEY = "draw:board";

type Phase =
  | { kind: "connecting" }
  | { kind: "signed-out" }
  | { kind: "error"; message: string }
  | ({ kind: "ready" } & Picked);

/** The board to show, and `kept`: the board Draw made for this file while it was on this device, by its localStorage key. */
type Picked = { board: LiveWorker; kept?: { key: string; id: string } };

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
    // Alto moved a file made on this device to a host: the board Draw made for it before moves into it (move.ts).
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
      } else setPhase({ kind: "error", message: e instanceof Error ? e.message : String(e) });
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
      <header className="bar">
        <div className="bar-side">
          <Name />
        </div>
      </header>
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
      <div className="pill" role="radiogroup" aria-label="Color" onKeyDown={(e) => radioKeys(e, (i) => onColor(COLORS[i]!))}>
        {COLORS.map((c, i) => (
          <Tip key={c} label={COLOR_NAMES[i]!}>
            <button type="button" role="radio" tabIndex={c === color ? 0 : -1} aria-checked={c === color} aria-label={COLOR_NAMES[i]} className="ib pen-color" onClick={() => onColor(c)}>
              <span style={{ background: shown(c) }} />
            </button>
          </Tip>
        ))}
      </div>
      <div className="pill" role="radiogroup" aria-label="Size" onKeyDown={(e) => radioKeys(e, (i) => onSize(SIZES[i]!))}>
        {SIZES.map((s, i) => (
          <Tip key={s} label={SIZE_NAMES[i]!}>
            <button type="button" role="radio" tabIndex={s === size ? 0 : -1} aria-checked={s === size} aria-label={SIZE_NAMES[i]} className={s === size ? "ib pen-size is-on" : "ib pen-size"} onClick={() => onSize(s)}>
              <span style={{ width: 4 + s * 400, height: 4 + s * 400 }} />
            </button>
          </Tip>
        ))}
      </div>
    </>
  );
}

function Board({ board, kept }: { board: LiveWorker; kept?: Picked["kept"] }) {
  const [transport] = useState(() => cloudTransport<BoardState, BoardCommands>(board));
  const { state, commands, connection } = useStatewire<BoardState | undefined, BoardCommands>({ transport });
  // The board kept for this file moves into it once, into the person's own file only; its id leaves this device when
  // the file has every stroke, or when the kept board is gone. Anything else leaves both as they are, for the next open.
  const loaded = !!state;
  const moving = useRef(false);
  useEffect(() => {
    if (!kept || !loaded || moving.current || !board.roles.includes("owner")) return;
    moving.current = true;
    void (async () => {
      const old = await alto.liveWorkers.open(kept.id);
      if (await moveBoard((from) => old.call("strokes", from), state!.strokes, (strokes) => commands.takeIn(strokes))) localStorage.removeItem(kept.key);
    })().catch((e: unknown) => {
      if (e instanceof CloudError && ["no-actor", "not-member"].includes(e.code)) localStorage.removeItem(kept.key);
      else console.error("[draw] couldn't move the board kept on this device into the file; it stays:", e);
    });
  }, [kept, loaded]);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const narrow = useNarrow();
  // A viewer watches: only the owner and editors draw (the backend refuses the rest).
  const writer = useCanWrite(board);
  // Clear takes every stroke, everyone's, and Undo can't bring them back: it asks first.
  const [clearing, setClearing] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Stroke | null>(null);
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
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const strokes = [
      ...(state?.strokes ?? []),
      ...Object.values(state?.live ?? {}).filter((s) => s.id !== drawing.current?.id),
      ...(drawing.current ? [drawing.current] : []),
    ];
    let low = 0;
    let right = 1;
    for (const s of strokes)
      for (let i = 0; i < s.points.length; i += 2) {
        right = Math.max(right, s.points[i]! + s.size / 2);
        low = Math.max(low, s.points[i + 1]! + s.size / 2);
      }
    let k = w / right;
    if (low * k > h) k = h / low;
    if (drawing.current) k = scale.current;
    else scale.current = k;
    const ink = getComputedStyle(c).getPropertyValue("--ink").trim() || INK;
    g.lineCap = "round";
    g.lineJoin = "round";
    for (const s of strokes) {
      g.strokeStyle = s.color === INK ? ink : s.color;
      g.lineWidth = s.size * k;
      g.beginPath();
      g.moveTo(s.points[0] * k, s.points[1] * k);
      if (s.points.length === 2) g.lineTo(s.points[0] * k + 0.01, s.points[1] * k);
      for (let i = 2; i < s.points.length; i += 2) g.lineTo(s.points[i] * k, s.points[i + 1] * k);
      g.stroke();
    }
  }, [state]);

  useLayoutEffect(paint, [paint]);
  useEffect(() => {
    const ro = new ResizeObserver(paint);
    if (canvas.current) ro.observe(canvas.current);
    // The ink follows the theme.
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", paint);
    return () => {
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
    // A pen or a finger, or the mouse's main button: a right or middle click draws nothing.
    if (!state || !writer || e.button !== 0) return;
    canvas.current!.setPointerCapture(e.pointerId);
    drawing.current = { id: crypto.randomUUID().slice(0, 18), color, size, points: point(e) };
    paint();
  };
  const onMove = (e: React.PointerEvent) => {
    const s = drawing.current;
    if (!s) return;
    if (s.points.length + 2 > MAX_POINTS) s.points = thin(s.points);
    s.points.push(...point(e));
    paint();
    if (Date.now() - lastSent.current > 60) {
      lastSent.current = Date.now();
      void commands.draw({ ...s, points: [...s.points] }).catch(() => {});
    }
  };
  const onUp = () => {
    const s = drawing.current;
    if (!s) return;
    drawing.current = null;
    void commands.commit(s).catch((e: Error) => flash(e.message));
    paint();
  };

  const flash = (text: string) => setToasts([{ id: Date.now(), text, problem: true }]);
  const share = async () => {
    try {
      await alto.share(board.id);
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    }
  };

  const pen = <Pen color={color} size={size} onColor={setColor} onSize={setSize} />;
  const blank = !!state && !state.strokes.length && !Object.keys(state.live).length;
  return (
    <>
      <canvas ref={canvas} className="canvas" data-view={writer ? undefined : ""} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
      {!state ? <Waiting connection={connection} worker={board} what="board" /> : blank && <p className="alone draw-blank">{writer ? "Draw anywhere." : "Nothing drawn yet."}</p>}
      <header className="bar">
        <div className="bar-side">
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
        </div>
        <div className="bar-side">
          {writer ? (
            // Only over a board that shows: one still on its way isn't what they'd undo or clear.
            <div className="pill">
              <IconButton icon={Undo02Icon} label="Undo" disabled={!state} onClick={() => void commands.undo().catch((e: Error) => flash(e.message))} />
              <IconButton icon={Delete02Icon} label="Clear" disabled={!state} onClick={() => setClearing(true)} />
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
        </div>
      </header>
      <Confirm open={clearing} onOpenChange={setClearing} title="Clear the board?" action="Clear" onAction={() => void commands.clear().catch((e: Error) => flash(e.message))}>
        Every stroke is gone for everyone on it, and Undo can't bring them back.
      </Confirm>
      <Toasts connection={connection} canEdit={writer} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}
