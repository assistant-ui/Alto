import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStatewire, type StatewireClient } from "statewire";
import { appos, CloudError, type AppFile, type LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "@assistant-ui/appos/statewire";
import { ago } from "appos-ui/ago";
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
  const linked = await appos.liveWorkers.launched();
  if (linked) return { board: linked };
  // A shared file is one board. A local file remembers the board it last
  // showed, under its own id.
  // Outside appOS there is no file; a lookup that failed inside it is asked again, and a second failure shows, rather
  // than opening the primary file's board in its place.
  const liveFile = await appos.liveFile().catch((e: unknown) => (e instanceof CloudError && e.code === "no-shell" ? undefined : appos.liveFile()));
  const key = liveFile && !liveFile.primary ? `${BOARD_KEY}:${liveFile.id}` : BOARD_KEY;
  if (liveFile?.actor) {
    // appOS moved a file made on this device to a host: the board Draw made for it before moves into it (move.ts).
    const id = localStorage.getItem(key);
    return { board: await appos.liveWorkers.open(liveFile.actor), ...(id && id !== liveFile.actor ? { kept: { key, id } } : {}) };
  }
  // Two tabs opening the same file for the first time make one board between them: the second waits, then finds it.
  const once = <T,>(fn: () => Promise<T>): Promise<T> => (navigator.locks ? navigator.locks.request(key, fn) : fn());
  return once(async () => {
    const last = localStorage.getItem(key);
    if (last) {
      try {
        return { board: await appos.liveWorkers.open(last) };
      } catch (e) {
        // Gone, or no longer ours: start a new one.
        if (!(e instanceof CloudError) || !["no-actor", "not-member"].includes(e.code)) throw e;
      }
    }
    const { id } = await appos.liveWorkers.create("Board");
    localStorage.setItem(key, id);
    return { board: await appos.liveWorkers.open(id) };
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

/** What the bar says about the board's connection: nothing while it waits to start. */
const connectionText = (c: StatewireClient.ConnectionState) =>
  c.status === "connecting"
    ? "Connecting…"
    : c.status === "connected"
      ? "Live"
      : c.status === "retrying"
        ? "Reconnecting…"
        : c.status === "stopped"
          ? `Disconnected${c.message ? `: ${c.message}` : ""}`
          : "";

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
  return (
    <main className="center">
      {phase.kind === "connecting" && <p className="muted">Connecting…</p>}
      {phase.kind === "signed-out" && (
        <>
          <h1>Draw together</h1>
          <p className="muted">Sign in to appOS Cloud to draw on shared boards.</p>
        </>
      )}
      {phase.kind === "error" && (
        <p role="alert" className="error">
          {phase.message}
        </p>
      )}
    </main>
  );
}

const canDraw = (roles: readonly string[]) => roles.includes("owner") || roles.includes("editor");

function Board({ board, kept }: { board: LiveWorker; kept?: Picked["kept"] }) {
  const { state, commands, connection } = useStatewire<BoardState | undefined, BoardCommands>({
    transport: cloudTransport<BoardState, BoardCommands>(board),
  });
  // The board kept for this file moves into it once, into the person's own file only; its id leaves this device when
  // the file has every stroke, or when the kept board is gone. Anything else leaves both as they are, for the next open.
  const loaded = !!state;
  const moving = useRef(false);
  useEffect(() => {
    if (!kept || !loaded || moving.current || !board.roles.includes("owner")) return;
    moving.current = true;
    void (async () => {
      const old = await appos.liveWorkers.open(kept.id);
      if (await moveBoard((from) => old.call("strokes", from), state!.strokes, (strokes) => commands.takeIn(strokes))) localStorage.removeItem(kept.key);
    })().catch((e: unknown) => {
      if (e instanceof CloudError && ["no-actor", "not-member"].includes(e.code)) localStorage.removeItem(kept.key);
      else console.error("[draw] couldn't move the board kept on this device into the file; it stays:", e);
    });
  }, [kept, loaded]);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [toast, setToast] = useState<string | null>(null);
  // A viewer watches: only the owner and editors draw (the backend refuses the rest).
  const [writer, setWriter] = useState(() => canDraw(board.roles));
  useEffect(() => appos.onAccess(({ actor, role }) => actor === board.id && setWriter(role === "owner" || role === "editor")), [board.id]);
  const [boards, setBoards] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Clear empties the board for everyone, so it asks first (an app's frame has no confirm()).
  const confirmClear = useRef<HTMLDialogElement>(null);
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
    const ink = getComputedStyle(c).getPropertyValue("--fg").trim() || INK;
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

  const flash = (text: string) => {
    setToast(text);
    setTimeout(() => setToast(null), 2500);
  };
  const share = async () => {
    try {
      await appos.share(board.id);
    } catch (e) {
      flash(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <main className="board">
      <header className="bar">
        <button aria-pressed={boards} onClick={() => setBoards((b) => !b)}>
          Boards
        </button>
        <div className="swatches" role="radiogroup" aria-label="Colour">
          {COLORS.map((c, i) => (
            <button
              key={c}
              role="radio"
              aria-checked={c === color}
              aria-label={COLOR_NAMES[i]}
              className="swatch"
              style={{ background: c }}
              onClick={() => setColor(c)}
            />
          ))}
        </div>
        <div className="sizes" role="radiogroup" aria-label="Size">
          {SIZES.map((s, i) => (
            <button key={s} role="radio" aria-checked={s === size} aria-label={SIZE_NAMES[i]} className="size" onClick={() => setSize(s)}>
              <span style={{ width: 4 + s * 400, height: 4 + s * 400 }} />
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className={`status ${connection.status}`}>{state ? connectionText(connection) : "Connecting…"}</span>
        {writer ? (
          <>
            {/* Only over a board that shows: one still connecting, or hidden behind Boards, isn't what they'd undo or clear. */}
            <button disabled={!state || boards} onClick={() => void commands.undo().catch((e: Error) => flash(e.message))}>
              Undo
            </button>
            <button disabled={!state || boards} onClick={() => confirmClear.current?.showModal()}>
              Clear board
            </button>
          </>
        ) : (
          <span className="muted">View only</span>
        )}
        <button className="primary" onClick={() => void share()}>
          Share
        </button>
      </header>
      {boards && <Boards onOpened={() => setBoards(false)} />}
      <canvas
        ref={canvas}
        className="canvas"
        hidden={boards}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      />
      <dialog ref={confirmClear} className="confirm">
        <p>Clear the board for everyone? This can't be undone.</p>
        <div>
          <button onClick={() => confirmClear.current?.close()}>Cancel</button>
          <button
            className="primary"
            onClick={() => {
              confirmClear.current?.close();
              void commands.clear().catch((e: Error) => flash(e.message));
            }}
          >
            Clear board
          </button>
        </div>
      </dialog>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </main>
  );
}

/** Your boards (each one you own or someone shared with you) and the ones opened here lately. One opens in its own tab. */
function Boards({ onOpened }: { onOpened: () => void }) {
  const [lists, setLists] = useState<{ yours: AppFile[]; recent: AppFile[] } | { error: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    Promise.all([appos.files.list(), appos.files.recent({ limit: 5 })]).then(
      ([all, recent]) => !dead && setLists({ yours: [...all].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name)), recent }),
      () => !dead && setLists({ error: "Open Draw from appOS to see your boards." }),
    );
    return () => {
      dead = true;
    };
  }, []);
  const open = (f: AppFile) =>
    appos.files.open(f.address).then(onOpened, () => setNote(`${f.name} isn't there any more, or isn't shared with you now.`));
  const row = (f: AppFile, kind: "changed" | "opened") => {
    const at = kind === "changed" ? f.updatedAt : f.openedAt;
    return (
      <li key={f.address}>
        <button className="board-row" onClick={() => void open(f)}>
          <span className="board-name">{f.name}</span>
          {f.shared && <span className="chip">Shared</span>}
          <span className="board-meta">
            {[f.host, f.folder, at !== undefined && `${kind === "changed" ? "Changed" : "Opened"} ${ago(at)}`].filter(Boolean).join(" · ")}
          </span>
        </button>
      </li>
    );
  };
  return (
    <section className="boards" aria-label="Boards">
      <div className="boards-head">
        <h2>Boards</h2>
        <span className="spacer" />
        <button className="primary" onClick={() => void appos.newLiveFile().catch((e: Error) => setNote(e.message))}>
          New board
        </button>
      </div>
      {note && (
        <p className="muted small" role="status">
          {note}
        </p>
      )}
      {lists && "error" in lists && <p className="muted">{lists.error}</p>}
      {lists && "yours" in lists && (
        <>
          {lists.recent.length > 0 && (
            <>
              <h3>Recent</h3>
              <ul className="board-list" aria-label="Recent">
                {lists.recent.map((f) => row(f, "opened"))}
              </ul>
            </>
          )}
          <h3>Your boards</h3>
          {lists.yours.length ? (
            <ul className="board-list" aria-label="Your boards">
              {lists.yours.map((f) => row(f, "changed"))}
            </ul>
          ) : (
            <p className="muted">No boards yet.</p>
          )}
        </>
      )}
    </section>
  );
}
