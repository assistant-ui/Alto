// The board: a ground without edges that pans and zooms, the items on it, and everything a person does to them. What
// is drawn is the board's state with this person's gesture in hand laid over it (a drag, a stroke half drawn); a
// gesture becomes commands only when it is let go, as one step of undo (ops.ts). The bar, the tools, what is over the
// selection and the settings are their own files, and get what they need from here.
import { Add01Icon, AiSparklesIcon, CanvasIcon, MinusSignIcon, Redo02Icon, Settings01Icon, Share08Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { useAppName } from "alto-ui/app-name";
import { carriedOut, errorText } from "alto-ui/error-text";
import { commitFirst, composing } from "alto-ui/keys";
import { Confirm, Dialog, Icon, IconButton, Item as Row, Line, Menu, Notice, NumberPop, Tip, Toasts, useNarrow, type Connection, type Toast } from "alto-ui/kit";
import { lay } from "alto-ui/lay";
import { rebase } from "alto-ui/rebase";
import { useTemplateAsked } from "alto-ui/templates";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { MAX_ITEMS, MAX_POINTS, MAX_PRESENT, type Item, type Kind, type LineItem, type LiveBox, type Patch, type PenItem, type Presence, type Settings, type Shape, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { drawn, Drawer, madeIds, NOTHING, still, type Drawing } from "./draw";
import { Broken, generateBoard } from "./generate";
import { align, around, boundsOf, distribute, endsOf, middle, snap, touches, turn, union, type Box, type ById, type Edge, type Guide, type Pt } from "../shared/geometry";
import { sendEvery } from "./glide";
import { resumeAt, type OnText, type Pictures, type Wordy } from "./items";
import { batches, copies, inverse, newId, removals, restack, sawIn, settle, type Op } from "./ops";
import type { Other } from "./overlay";
import { held, Stage } from "./stage";
import { paint } from "./pickers";
import { pictureOf } from "./pictures";
import { SettingsPanel } from "./settings";
import { StyleBar } from "./style-bar";
import { templateItems } from "./templates";
import { Toolbar } from "./tools";

/** The board's commands, as the page sends them: the file's, or this browser's own. */
export type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };
export type Tool = "select" | "hand" | "pen" | "marker" | "eraser" | "shape" | "line" | "arrow" | "text" | "note";
/** Where the board is in the window: a board point p is on screen at p * k + (x, y). */
export type View = { x: number; y: number; k: number };

/** What the selection's controls do, each one step of undo. */
export type Actions = {
  /** Sets fields on the picked items of `kinds` (all of them with none). */
  set(fields: Record<string, unknown>, kinds?: Kind[]): void;
  order(to: "front" | "forward" | "backward" | "back"): void;
  align(edge: Edge): void;
  distribute(way: "across" | "down"): void;
  group(on: boolean): void;
  lock(on: boolean): void;
  duplicate(): void;
  remove(): void;
};

const K_MIN = 0.05;
const K_MAX = 8;
const R = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
/** A turn kept between -180 and 180. */
const upright = (deg: number) => R(((((deg + 180) % 360) + 360) % 360) - 180);
/** Whether the keyboard is somewhere of its own: a field, words being written, a menu, a panel. */
const elsewhere = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, [contenteditable], [role='menu'], [role='dialog'], [popover], .panel");
const hasWords = (item: Item) => item.kind === "shape" || item.kind === "note" || item.kind === "text";
/** Whether a mouse's wheel zooms, on this device: a view setting, so this browser's storage is enough for it. */
const WHEEL = "canvas:wheel-zooms";

/** One step of undo: what was done, and what takes it back. */
type Step = { undo: Op; redo: Op };

type Gesture =
  | { kind: "pan"; from: Pt; view: View }
  | { kind: "pinch"; dist: number; mid: Pt; view: View }
  | { kind: "move"; start: Pt; origin: Item[]; box: Box; others: Box[]; moved: boolean; only?: string[] }
  | { kind: "resize"; handle: string; item: Exclude<Item, LineItem> }
  | { kind: "scale"; handle: string; origin: Item[]; box: Box }
  | { kind: "rotate"; origin: Item[]; center: Pt; angle: number }
  | { kind: "end"; line: LineItem; which: "a" | "b"; fixed: Pt }
  | { kind: "band"; start: Pt; kept: string[]; end?: Pt }
  | { kind: "draw"; id: string; points: Pt[]; z: number }
  | { kind: "make"; id: string; start: Pt; from?: string; z: number }
  | { kind: "erase"; ids: Set<string> };

/** A function that stays the same one, and calls the newest `fn`: for a listener put on once, and for what a memo is given. */
function useEvent<A extends unknown[], T>(fn: (...args: A) => T): (...args: A) => T {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}

const DEMO_PROMPTS = [
  { label: "System architecture", prompt: "A clean system architecture diagram for a collaborative web app with browser clients, edge workers, WebSockets, and SQLite storage" },
  { label: "Sprint retro", prompt: "A sprint retrospective board with sticky notes grouped into What went well, What to improve, and Next actions" },
  { label: "User flow", prompt: "A product onboarding user flow diagram from landing page to first project created, with decision diamonds and arrows" },
  { label: "Launch roadmap", prompt: "A 3-phase product launch roadmap with milestones, owners, and key risks on sticky notes" },
] as const;

const NOBODY: readonly Other[] = [];
/** What the file says of a change: the items it changed, and those where somebody else's words stand above the first ones from here. */
type Changed = (ids: string[] | undefined, below: string[] | undefined) => void;

export function Board({ state, send, canEdit, connection, pictures, keepPicture, pictureMax, begun, movingOut, here, peers = NOBODY, onPresence, onShare, note, onCloseNote }: {
  state: State;
  send: Send;
  canEdit: boolean;
  connection: Connection;
  pictures: Pictures;
  /** Keeps a picture's data on the board, under a new name; `pictures` answers it from then on. */
  keepPicture: (id: string, data: string) => Promise<unknown>;
  /** The most characters a picture's data may be, where the board takes less than a file's does (link.ts). */
  pictureMax?: number;
  /** Whether anybody changed the board yet, for one that isn't made before that (alto-ui/begun): drawing it is no change. */
  begun?: () => boolean;
  /** Whether the board is on its way out of this browser (alto-ui/move-in): words still being typed then wait until they are done. */
  movingOut?: () => boolean;
  /** How many have the board open by its link, this page among them: said in the bar once there are others. */
  here?: number;
  /** The others on the board now, the agents at work on it among them. */
  peers?: readonly Other[];
  /** Tells them where this page's cursor is, what is picked and what is in hand, whole each time. */
  onPresence?: (now: Omit<Presence, "tab">) => void;
  /** Opens Alto's Share sheet for the board. */
  onShare: () => Promise<unknown>;
  /** What the page itself has to say, with the board's own messages, and what closing one does (its id). */
  note?: Toast;
  onCloseNote?: (id: number) => void;
}) {
  const { items, settings } = state;
  const narrow = useNarrow();
  const name = useAppName();
  const people = peers.filter((p) => !p.agent);
  const root = useRef<HTMLDivElement>(null);
  const [view, setViewNow] = useState<View>({ x: 0, y: 0, k: 1 });
  /** How many times the person moved the view: one that moves by itself (glide) stops for them. */
  const moves = useRef(0);
  const setView = useCallback((next: View | ((v: View) => View)) => {
    moves.current++;
    setViewNow(next);
  }, []);
  const [tool, setTool] = useState<Tool>("select");
  const [shape, setShape] = useState<Shape>("round");
  /** What this person's tools draw with, where it isn't the board's own (its settings). */
  const [own, setOwn] = useState<Partial<Settings>>({});
  const look = useMemo(() => ({ ...settings, ...own }), [settings, own]);
  const [sel, setSel] = useState<string[]>([]);
  const [editing, setEditing] = useState<string>();
  /** The gesture in hand, over the board's state: changes to items, an item being drawn, strokes under the eraser. */
  const [preview, setPreview] = useState<ReadonlyMap<string, Patch>>();
  const [draft, setDraft] = useState<Item>();
  const [faint, setFaint] = useState<ReadonlySet<string>>();
  const [band, setBand] = useState<Box>();
  const [guides, setGuides] = useState<Guide[]>([]);
  /** The item a line's end would be joined to, if let go now. */
  const [joining, setJoining] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [space, setSpace] = useState(false);
  const [panel, setPanel] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [wheelZooms, setWheelZooms] = useState(() => localStorage.getItem(WHEEL) === "1");
  /** Whether the page's fonts are here: words are measured only then (onFit). */
  const [fonts, setFonts] = useState(document.fonts.status === "loaded");
  useEffect(() => void document.fonts.ready.then(() => setFonts(true)), []);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const flash = (text: string) => setToasts([{ id: Date.now(), text, problem: true }]);

  /** What the AI's agent is drawing, over the board's state (draw.ts). */
  const [drawer] = useState(() => new Drawer(items));
  const [drawing, setDrawing] = useState<Drawing>(NOTHING);

  // Other connected tabs/people: their live drags merge underneath our own local gesture preview so everything moves
  // smoothly in real time (and connected arrows follow live too).
  const shown = useMemo(() => {
    let remoteLive: Map<string, LiveBox> | undefined;
    for (const p of peers) {
      if (!p.live) continue;
      remoteLive ??= new Map();
      for (const [id, box] of Object.entries(p.live)) remoteLive.set(id, box);
    }
    const all =
      preview || remoteLive
        ? items.map((item) => {
            const mine = preview?.get(item.id);
            if (mine) return { ...item, ...mine } as Item;
            const theirs = remoteLive?.get(item.id);
            if (theirs) return held(item, theirs);
            return item;
          })
        : items;
    const seen = all.some((item) => drawing.parts.has(item.id) || drawer.unseen(item.id))
      ? all.flatMap((item) => {
          const part = drawing.parts.get(item.id);
          return part ? (drawn(item, part) ?? []) : drawer.unseen(item.id) ? [] : [item];
        })
      : all;
    // What is being drawn by hand, here and by the others, until the board has it.
    const begun = [draft, ...peers.map((p) => p.drawing)].filter((d) => d !== undefined && !items.some((i) => i.id === d.id)) as Item[];
    return begun.length ? [...seen, ...begun] : seen;
  }, [items, preview, peers, draft, drawing, drawer]);
  const byId = useMemo(() => new Map(shown.map((item) => [item.id, item])), [shown]);
  const real = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const picked = useMemo(() => sel.flatMap((id) => byId.get(id) ?? []), [sel, byId]);

  // What the others see of this page: a new selection goes at once, the cursor and what is in hand about 30 times a
  // second, and less often the more people hear it or the more items move.
  const presence = useRef<Omit<Presence, "tab">>({ selection: [] });
  type Said = { cursor?: Pt; selection?: string[]; live?: Record<string, LiveBox>; drawing?: Item };
  const presenceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const presenceLast = useRef(0);
  const flushPresence = useEvent(() => {
    clearTimeout(presenceTimer.current);
    presenceTimer.current = undefined;
    presenceLast.current = performance.now();
    onPresence?.(presence.current);
  });
  const pushPresence = useEvent((patch: Said, immediate = false) => {
    if (!onPresence) return;
    const { cursor, selection, live, drawing } = { ...presence.current, ...patch };
    presence.current = { selection: selection!, ...(cursor && { cursor }), ...(live && { live }), ...(drawing && { drawing }) };
    const every = sendEvery(peers.length, Object.keys(live ?? {}).length);
    const wait = presenceLast.current + every - performance.now();
    if (immediate || wait <= 0) flushPresence();
    else presenceTimer.current ??= setTimeout(flushPresence, wait);
  });
  useEffect(() => () => clearTimeout(presenceTimer.current), []);
  useEffect(() => pushPresence({ selection: sel.slice(0, MAX_PRESENT) }, true), [sel, !onPresence, pushPresence]);
  useEffect(() => {
    if (!preview?.size) {
      if (presence.current.live) pushPresence({ live: undefined }, true);
      return;
    }
    const live: Record<string, LiveBox> = {};
    for (const [id, patch] of [...preview].slice(0, MAX_PRESENT)) {
      const { x, y, w, h, rot, size, from, to } = { ...real.get(id), ...patch } as Partial<LiveBox>;
      if (x === undefined || y === undefined) continue;
      live[id] = { x, y, ...(patch.w !== undefined && { w }), ...(patch.h !== undefined && { h }), ...(patch.rot !== undefined && { rot }), ...(patch.size !== undefined && { size }), ...(patch.from !== undefined && { from }), ...(patch.to !== undefined && { to }) };
    }
    pushPresence({ live });
  }, [preview, real, pushPresence]);
  // What is being drawn, the pen's strokes aside: those come once they are done.
  useEffect(() => {
    if (draft ? draft.kind !== "pen" : presence.current.drawing) pushPresence({ drawing: draft }, !draft);
  }, [draft, pushPresence]);
  // Once the board has what a gesture made, the gesture's own copy goes: until then it stays, so nothing jumps back.
  const gesture = useRef<Gesture>(undefined);
  useEffect(() => {
    if (gesture.current) return;
    setPreview(undefined);
    setDraft(undefined);
    setFaint(undefined);
  }, [items]);

  // Undo and redo: each step is what was done and what takes it back, as commands.
  const steps = useRef<Step[]>([]);
  const undone = useRef<Step[]>([]);
  const [, setTick] = useState(0);
  /** The items this page changed last: their words are fitted here (fit). */
  const touched = useRef(new Set<string>());
  /** When this page last changed each item itself: what it changed is there at once, where another's change glides (stage.tsx). */
  const moved = useRef(new Map<string, number>());
  const mine = useEvent((id: string) => {
    // An item the agent draws has its size from the drawing in every frame (draw.ts).
    if (drawing.parts.has(id)) moved.current.set(id, performance.now());
    return !!preview?.has(id) || draft?.id === id || performance.now() - (moved.current.get(id) ?? -Infinity) < 1000;
  });
  const sendOp = async (op: Op, onChanged?: Changed) => {
    for (const batch of batches(op.add ?? [])) await send.add(batch);
    if (op.change?.length) {
      const made = (await send.change(op.change, op.was)) as { ids?: string[]; below?: string[] } | undefined;
      onChanged?.(made?.ids, made?.below);
    }
    if (op.remove?.length) {
      const kept: string[] = [];
      for (const ids of removals(op.remove, op.saw)) {
        const saw = op.saw && Object.fromEntries(ids.flatMap((id) => (op.saw![id] === undefined ? [] : [[id, op.saw![id]!]])));
        kept.push(...((((await send.remove(ids, saw)) ?? {}) as { kept?: string[] }).kept ?? []));
      }
      if (kept.length) flash(kept.length > 1 ? "Someone has written in some of those since, so they stay." : "Someone has written in that since, so it stays.");
    }
  };
  /** Does `op`, as one step of undo unless `record` is off, back to the items as they are in `before`. `onChanged`: the items the file says it changed. Answers whether the board took it. */
  async function run(op: Op, record = true, before: ById = real, onChanged?: Changed): Promise<boolean> {
    if (!op.add?.length && !op.change?.length && !op.remove?.length) return true;
    // What a remove takes away is what its person sees now.
    if (op.remove?.length && !op.saw) op = { ...op, saw: sawIn(op.remove.flatMap((id) => real.get(id) ?? [])) };
    if (record) {
      // Done again it takes away what its undo brought back: the items as they were in `before`.
      const again = op.remove?.length ? { ...op, saw: sawIn(op.remove.flatMap((id) => before.get(id) ?? [])) } : op;
      steps.current.push({ undo: inverse(op, before), redo: again });
      if (steps.current.length > 200) steps.current.shift();
      undone.current = [];
      setTick((n) => n + 1);
    }
    for (const { id } of [...(op.add ?? []), ...(op.change ?? [])]) {
      touched.current.add(id);
      moved.current.set(id, performance.now());
    }
    try {
      await sendOp(op, onChanged);
      return true;
    } catch (e) {
      // Refused: what the gesture left over the board goes, so nothing that isn't on it stays drawn.
      setDraft(undefined);
      setPreview(undefined);
      flash(errorText(e));
      // One still on its way as the connection ended is sent once it is back: it isn't given again.
      return carriedOut(e) === "no";
    }
  }
  function undo(back: boolean) {
    const step = (back ? steps : undone).current.pop();
    if (!step) return;
    if (step === making.current?.step) stopMaking();
    (back ? undone : steps).current.push(step);
    setTick((n) => n + 1);
    const op = back ? step.undo : step.redo;
    run(op, false);
    // What it brought back or changed is picked, each once: a line that moved with what it is joined to is in the step twice.
    setSel([...new Set([...(op.add ?? []), ...(op.change ?? [])].map((i) => i.id))]);
  }
  const top = () => items.at(-1)?.z ?? 0;
  const full = (adding = 1) => {
    if (items.length + adding <= MAX_ITEMS) return false;
    flash(`A board keeps at most ${MAX_ITEMS} items. Remove some first.`);
    return true;
  };

  // The view

  const rect = () => root.current!.getBoundingClientRect();
  const toBoard = (clientX: number, clientY: number, v = view): Pt => {
    const r = rect();
    return { x: (clientX - r.left - v.x) / v.k, y: (clientY - r.top - v.y) / v.k };
  };
  /** Zooms to `k`, the board point under `at` (in the window, from the board's corner) staying under it. */
  const zoomAt = (k: number, at?: Pt) =>
    setView((v) => {
      const r = rect();
      const p = at ?? { x: r.width / 2, y: r.height / 2 };
      const next = clamp(k, K_MIN, K_MAX);
      return { k: next, x: p.x - ((p.x - v.x) / v.k) * next, y: p.y - ((p.y - v.y) / v.k) * next };
    });
  /** The view that shows all of `boxes`, clear of the bars (`room`: the pixels left free across, over and under them), no closer than `closest`; with none, the board's middle. */
  function viewOf(boxes: Box[], closest: number, room = { x: 64, top: 76, bottom: 76 }): View {
    const r = rect();
    if (!boxes.length) return { x: r.width / 2, y: r.height / 2, k: 1 };
    const box = union(boxes);
    const k = clamp(Math.min((r.width - room.x) / Math.max(box.w, 1), (r.height - room.top - room.bottom) / Math.max(box.h, 1)), K_MIN, closest);
    return { k, x: r.width / 2 - (box.x + box.w / 2) * k, y: (r.height + room.top - room.bottom) / 2 - (box.y + box.h / 2) * k };
  }
  const fit = (boxes: Box[], closest = 2) => setView(viewOf(boxes, closest));
  /** Goes to `to` in one move, unless the person moves the view meanwhile. */
  function glide(to: View) {
    if (still()) return setViewNow(to);
    const from = view;
    const mine = moves.current;
    const start = performance.now();
    const r = rect();
    const mid = (v: View) => ({ x: (r.width / 2 - v.x) / v.k, y: (r.height / 2 - v.y) / v.k });
    const a = mid(from);
    const b = mid(to);
    const step = (now: number) => {
      if (moves.current !== mine) return;
      const t = clamp((now - start) / 500, 0, 1);
      const e = 1 - (1 - t) ** 3;
      const k = from.k * (to.k / from.k) ** e;
      setViewNow({ k, x: r.width / 2 - (a.x + (b.x - a.x) * e) * k, y: r.height / 2 - (a.y + (b.y - a.y) * e) * k });
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const boxes = (of: readonly Item[]) => of.map((item) => boundsOf(item, byId));
  // A board opens on what is on it.
  useLayoutEffect(() => fit(boxes(items), 1), []);
  // A template goes on a board with nothing on it, as one step of undo.
  useTemplateAsked(canEdit, (name) => {
    const made = items.length ? undefined : templateItems(name);
    if (!made) return;
    void run({ add: made });
    const all: ById = new Map(made.map((item) => [item.id, item]));
    fit(made.map((item) => boundsOf(item, all)), 1);
  });

  const onWheel = useEvent((e: WheelEvent) => {
    e.preventDefault();
    const r = rect();
    // A pinch on a trackpad comes as a wheel with Ctrl held.
    if (e.ctrlKey || e.metaKey || (wheelZooms && !e.shiftKey && Math.abs(e.deltaY) >= 4 && !e.deltaX)) zoomAt(view.k * Math.exp(-clamp(e.deltaY, -30, 30) * (e.ctrlKey ? 0.012 : 0.006)), { x: e.clientX - r.left, y: e.clientY - r.top });
    else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
  });
  // Safari's pinch on a trackpad is a gesture of its own.
  const pinchFrom = useRef(1);
  const onGesture = useEvent((e: Event) => {
    e.preventDefault();
    const g = e as Event & { scale: number; clientX: number; clientY: number };
    if (e.type === "gesturestart") return void (pinchFrom.current = view.k);
    const r = rect();
    zoomAt(pinchFrom.current * g.scale, { x: g.clientX - r.left, y: g.clientY - r.top });
  });
  useEffect(() => {
    const el = root.current!;
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGesture);
    el.addEventListener("gesturechange", onGesture);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGesture);
      el.removeEventListener("gesturechange", onGesture);
    };
  }, []);

  // Picking

  /** An item and those grouped with it. */
  const groups = useMemo(() => {
    const all = new Map<string, string[]>();
    for (const { group, id } of items) {
      if (!group) continue;
      const ids = all.get(group) ?? [];
      ids.push(id);
      all.set(group, ids);
    }
    return all;
  }, [items]);
  const unit = (item: Item) => (item.group ? groups.get(item.group)! : [item.id]);
  /** The item under a point of the window that a line can be joined to. */
  const joinable = (clientX: number, clientY: number, but?: string) => {
    for (const el of document.elementsFromPoint(clientX, clientY)) {
      const id = el.closest<HTMLElement>("[data-id]")?.dataset.id;
      const item = id && id !== but ? real.get(id) : undefined;
      if (item && item.kind !== "line" && item.kind !== "pen") return item.id;
    }
    return undefined;
  };
  const snapped = (p: Pt, free: boolean): Pt => (settings.snap && !free ? { x: Math.round(p.x / settings.grid) * settings.grid, y: Math.round(p.y / settings.grid) * settings.grid } : p);

  // Gestures

  const pointers = useRef(new Map<number, Pt>());
  const lastDown = useRef({ at: 0, x: 0, y: 0 });
  const pending = useRef<number>(undefined);
  const stopPreview = () => {
    if (pending.current !== undefined) cancelAnimationFrame(pending.current);
    pending.current = undefined;
  };
  useLayoutEffect(() => stopPreview, []);
  /** Lets go of the gesture in hand without keeping what it did. */
  function drop() {
    stopPreview();
    gesture.current = undefined;
    setPreview(undefined);
    setDraft(undefined);
    setFaint(undefined);
    setBand(undefined);
    setGuides([]);
    setJoining(undefined);
    setBusy(false);
  }
  const begin = (g: Gesture) => {
    gesture.current = g;
    // A press on an item is a move only once it moves: until then what is over the selection stays.
    setBusy(g.kind !== "pan" && g.kind !== "band" && g.kind !== "move");
  };

  function onPointerDown(e: ReactPointerEvent) {
    if (e.button > 1) return;
    const target = e.target as Element;
    if (editing) {
      // A press in the words being written is the caret's; one anywhere else leaves them.
      if (target.closest("[data-editing]")) return;
      (document.activeElement as HTMLElement | null)?.blur();
    }
    e.preventDefault();
    root.current!.focus({ preventScroll: true });
    root.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // A second finger: whatever the first was doing, the two now pan and zoom.
      drop();
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      const r = rect();
      return begin({ kind: "pinch", dist: Math.hypot(b.x - a.x, b.y - a.y) || 1, mid: { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top }, view });
    }
    if (pointers.current.size > 2) return;
    const double = e.timeStamp - lastDown.current.at < 350 && Math.hypot(e.clientX - lastDown.current.x, e.clientY - lastDown.current.y) < 6;
    lastDown.current = { at: double ? 0 : e.timeStamp, x: e.clientX, y: e.clientY };
    const p = toBoard(e.clientX, e.clientY);
    const pan = () => begin({ kind: "pan", from: { x: e.clientX, y: e.clientY }, view });
    if (e.button === 1 || tool === "hand" || space || !canEdit) return pan();
    const free = e.metaKey || e.ctrlKey;

    if (tool === "select") {
      const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
      const [one] = picked;
      if (handle && one) {
        if (handle === "rotate") {
          const center = middle(union(boxes(picked)));
          return begin({ kind: "rotate", origin: picked, center, angle: (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI });
        }
        if (one.kind === "line" && picked.length === 1) {
          const { a, b } = endsOf(one, byId);
          return begin({ kind: "end", line: one, which: handle as "a" | "b", fixed: handle === "a" ? b : a });
        }
        if (picked.length === 1 && one.kind !== "line") return begin({ kind: "resize", handle, item: one });
        return begin({ kind: "scale", handle, origin: picked, box: union(boxes(picked)) });
      }
      const id = target.closest<HTMLElement>("[data-id]")?.dataset.id;
      const item = id ? real.get(id) : undefined;
      if (!item) {
        if (double) return addWords(p);
        // A finger on the ground moves the board; a mouse draws a band around what to pick.
        if (e.pointerType === "touch") return pan();
        if (!e.shiftKey) setSel([]);
        return begin({ kind: "band", start: p, kept: e.shiftKey ? sel : [] });
      }
      const ids = unit(item);
      if (double && hasWords(item) && !item.lock) {
        setSel([item.id]);
        return setEditing(item.id);
      }
      if (e.shiftKey) {
        const next = new Set(sel);
        const remove = next.has(item.id);
        for (const id of ids) remove ? next.delete(id) : next.add(id);
        return setSel([...next]);
      }
      const already = sel.includes(item.id);
      const moving = (already ? sel : ids).flatMap((s) => real.get(s) ?? []).filter((i) => !i.lock);
      if (!already) setSel(ids);
      if (!moving.length) return;
      const still = new Set(moving.map((i) => i.id));
      const r = rect();
      const seen = { x: -view.x / view.k, y: -view.y / view.k, w: r.width / view.k, h: r.height / view.k };
      return begin({
        kind: "move",
        start: p,
        origin: moving,
        box: union(boxes(moving)),
        others: items.filter((i) => !still.has(i.id) && i.kind !== "line" && i.kind !== "pen").map((i) => boundsOf(i, byId)).filter((b) => touches(b, seen)),
        moved: false,
        only: already && sel.length > ids.length ? ids : undefined,
      });
    }
    setSel([]);
    if (tool === "eraser") return begin({ kind: "erase", ids: new Set() });
    if (full()) return;
    if (tool === "pen" || tool === "marker") {
      const g: Gesture = { kind: "draw", id: newId(), points: [p], z: top() + 1 };
      setDraft(strokeOf(g));
      return begin(g);
    }
    begin({ kind: "make", id: newId(), start: snapped(p, free), from: tool === "line" || tool === "arrow" ? joinable(e.clientX, e.clientY) : undefined, z: top() + 1 });
  }

  /** The stroke a draw gesture has made so far: its points as parts of the box around them. */
  function strokeOf(g: Extract<Gesture, { kind: "draw" }>): PenItem {
    const box = around(g.points);
    const w = Math.max(box.w, 1);
    const h = Math.max(box.h, 1);
    const marker = tool === "marker";
    return {
      id: g.id,
      kind: "pen",
      x: R(box.x),
      y: R(box.y),
      w: R(w),
      h: R(h),
      rot: 0,
      z: g.z,
      points: g.points.flatMap((p) => [Math.round(((p.x - box.x) / w) * 1e4) / 1e4, Math.round(((p.y - box.y) / h) * 1e4) / 1e4]),
      color: marker ? look.markerColor : look.penColor,
      sw: marker ? look.markerSize : look.penSize,
      hl: marker,
    };
  }

  /** What the tool in hand makes from `start` to `p`: with `tap`, its usual size where it was pressed. */
  function made(g: Extract<Gesture, { kind: "make" }>, p: Pt, e: { shiftKey: boolean; clientX: number; clientY: number }, tap: boolean): Item | undefined {
    const base = { id: g.id, rot: 0, z: g.z };
    const words = { text: "", font: look.font, bold: false, italic: false, color: "auto" as const };
    if (tool === "line" || tool === "arrow") {
      if (tap) return undefined;
      let { x, y } = p;
      if (e.shiftKey) {
        // Shift keeps it to eighths of a turn.
        const a = Math.round(Math.atan2(y - g.start.y, x - g.start.x) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(x - g.start.x, y - g.start.y);
        x = g.start.x + Math.cos(a) * len;
        y = g.start.y + Math.sin(a) * len;
      }
      const to = joinable(e.clientX, e.clientY, g.from);
      return { ...base, kind: "line", x: R(g.start.x), y: R(g.start.y), w: R(x - g.start.x), h: R(y - g.start.y), ...(g.from ? { from: g.from } : {}), ...(to ? { to } : {}), route: look.lineRoute, start: "none", end: tool === "arrow" ? (look.lineEnd === "none" ? "arrow" : look.lineEnd) : "none", color: look.lineColor, sw: look.strokeSize, dash: "solid" };
    }
    const usual = tool === "note" ? { w: 200, h: 200 } : tool === "text" ? { w: 240, h: Math.round(look.textSize * 1.4) + 8 } : { w: 160, h: 120 };
    let box: Box;
    if (tap) box = tool === "text" ? { x: g.start.x, y: g.start.y - usual.h / 2, ...usual } : { x: g.start.x - usual.w / 2, y: g.start.y - usual.h / 2, ...usual };
    else {
      let w = p.x - g.start.x;
      let h = p.y - g.start.y;
      // Shift keeps it as wide as it is tall.
      if (e.shiftKey) {
        const side = Math.max(Math.abs(w), Math.abs(h));
        w = side * (Math.sign(w) || 1);
        h = side * (Math.sign(h) || 1);
      }
      box = { x: Math.min(g.start.x, g.start.x + w), y: Math.min(g.start.y, g.start.y + h), w: Math.max(Math.abs(w), 8), h: tool === "text" ? usual.h : Math.max(Math.abs(h), 8) };
    }
    const at = { x: R(box.x), y: R(box.y), w: R(box.w), h: R(box.h) };
    if (tool === "note") return { ...base, ...at, ...words, kind: "note", size: 16, align: "left", fill: look.noteFill };
    if (tool === "text") return { ...base, ...at, ...words, kind: "text", size: look.textSize, align: "left" };
    return { ...base, ...at, ...words, kind: "shape", size: 16, align: "center", shape, fill: look.fill, stroke: look.stroke, sw: look.strokeSize, dash: "solid" };
  }

  function pickBand(g: Extract<Gesture, { kind: "band" }>, box: Box) {
    const found = new Set(g.kept);
    const taken = new Set<string>();
    for (const item of items) {
      if (item.lock || (item.group && taken.has(item.group)) || !touches(boundsOf(item, byId), box)) continue;
      if (item.group) taken.add(item.group);
      for (const id of unit(item)) found.add(id);
    }
    const ids = [...found];
    if (ids.length !== sel.length || ids.some((id, i) => id !== sel[i])) setSel(ids);
  }

  const drawPreview = useEvent(() => {
    pending.current = undefined;
    const g = gesture.current;
    if (g?.kind === "draw") setDraft(strokeOf(g));
    if (g?.kind === "band" && g.end) {
      const box = around([g.start, g.end]);
      setBand(box);
      pickBand(g, box);
    }
  });

  function onPointerMove(e: ReactPointerEvent) {
    const p = toBoard(e.clientX, e.clientY);
    if (e.pointerType !== "touch") pushPresence({ cursor: { x: R(p.x), y: R(p.y) } });
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const free = e.metaKey || e.ctrlKey;
    if (g.kind === "pan") return setView({ ...g.view, x: g.view.x + e.clientX - g.from.x, y: g.view.y + e.clientY - g.from.y });
    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()] as [Pt, Pt];
      if (!b) return;
      const r = rect();
      const k = clamp((g.view.k * Math.hypot(b.x - a.x, b.y - a.y)) / g.dist, K_MIN, K_MAX);
      const mid = { x: (a.x + b.x) / 2 - r.left, y: (a.y + b.y) / 2 - r.top };
      return setView({ k, x: mid.x - ((g.mid.x - g.view.x) / g.view.k) * k, y: mid.y - ((g.mid.y - g.view.y) / g.view.k) * k });
    }
    if (g.kind === "band") {
      g.end = p;
      pending.current ??= requestAnimationFrame(() => flushSync(drawPreview));
      return;
    }
    if (g.kind === "draw") {
      const last = g.points.at(-1)!;
      if (Math.hypot(p.x - last.x, p.y - last.y) * view.k < 1.5) return;
      g.points.push(p);
      // A stroke at its most points loses every other one, so a long stroke keeps its whole path.
      if (g.points.length * 2 > MAX_POINTS) g.points = g.points.filter((_, i) => i % 2 === 0 || i === g.points.length - 1);
      pending.current ??= requestAnimationFrame(() => flushSync(drawPreview));
      return;
    }
    if (g.kind === "erase") {
      for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
        const id = el.closest<HTMLElement>("[data-kind='pen']")?.dataset.id;
        if (id && !real.get(id)?.lock) g.ids.add(id);
      }
      return setFaint(new Set(g.ids));
    }
    if (g.kind === "make") {
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) * view.k < 4) return setDraft(undefined);
      const item = made(g, tool === "line" || tool === "arrow" ? p : snapped(p, free), e, false);
      setJoining(item?.kind === "line" ? item.to : undefined);
      return setDraft(item);
    }
    if (g.kind === "move") {
      let dx = p.x - g.start.x;
      let dy = p.y - g.start.y;
      if (!g.moved && Math.hypot(dx, dy) * view.k < 3) return;
      g.moved = true;
      setBusy(true);
      // Shift keeps it level or upright.
      const level = e.shiftKey && Math.abs(dx) >= Math.abs(dy);
      const plumb = e.shiftKey && !level;
      if (level) dy = 0;
      if (plumb) dx = 0;
      let lines: Guide[] = [];
      if (!free) {
        const near = snap({ ...g.box, x: g.box.x + dx, y: g.box.y + dy }, g.others, { near: 6 / view.k, grid: settings.snap ? settings.grid : undefined, guides: settings.guides });
        if (!plumb) dx += near.dx;
        if (!level) dy += near.dy;
        lines = near.lines.filter((l) => (l.x !== undefined ? !plumb : !level));
      }
      setGuides(lines);
      return setPreview(new Map(g.origin.map((o) => [o.id, { id: o.id, x: R(o.x + dx), y: R(o.y + dy) }])));
    }
    if (g.kind === "resize") {
      const it = g.item;
      const c = middle(it);
      // In the item's own frame, where it is upright.
      const q = it.rot ? turn(p, c, -it.rot) : snapped(p, free);
      const least = it.kind === "text" ? 24 : 8;
      let { x, y } = it;
      let x2 = it.x + it.w;
      let y2 = it.y + it.h;
      if (g.handle.includes("w")) x = Math.min(q.x, x2 - least);
      if (g.handle.includes("e")) x2 = Math.max(q.x, x + least);
      if (g.handle.includes("n")) y = Math.min(q.y, y2 - least);
      if (g.handle.includes("s")) y2 = Math.max(q.y, y + least);
      let w = x2 - x;
      let h = y2 - y;
      // A picture keeps its proportions unless Shift is held; anything else takes them on with it.
      if (g.handle.length === 2 && (it.kind === "image") !== e.shiftKey) {
        const ratio = it.w / it.h;
        if (w / h > ratio) h = w / ratio;
        else w = h * ratio;
        if (g.handle.includes("w")) x = x2 - w;
        if (g.handle.includes("n")) y = y2 - h;
      }
      const at = turn({ x: x + w / 2, y: y + h / 2 }, c, it.rot);
      return setPreview(new Map([[it.id, { id: it.id, x: R(at.x - w / 2), y: R(at.y - h / 2), w: R(w), h: R(h) }]]));
    }
    if (g.kind === "scale") {
      // From the corner across from the one in hand, all by the same measure.
      const ax = g.handle.includes("w") ? g.box.x + g.box.w : g.box.x;
      const ay = g.handle.includes("n") ? g.box.y + g.box.h : g.box.y;
      const s = Math.max(0.05, Math.abs(p.x - ax) / Math.max(g.box.w, 1), Math.abs(p.y - ay) / Math.max(g.box.h, 1));
      return setPreview(
        new Map(
          g.origin.map((o): [string, Patch] => {
            if (o.kind === "line") return [o.id, { id: o.id, x: R(ax + (o.x - ax) * s), y: R(ay + (o.y - ay) * s), w: R(o.w * s), h: R(o.h * s) }];
            const c = middle(o);
            const w = Math.max(o.w * s, 1);
            const h = Math.max(o.h * s, 1);
            return [o.id, { id: o.id, x: R(ax + (c.x - ax) * s - w / 2), y: R(ay + (c.y - ay) * s - h / 2), w: R(w), h: R(h), ...(hasWords(o) ? { size: clamp(Math.round((o as { size: number }).size * s), 6, 400) } : {}) }];
          }),
        ),
      );
    }
    if (g.kind === "rotate") {
      let by = (Math.atan2(p.y - g.center.y, p.x - g.center.x) * 180) / Math.PI - g.angle;
      const [one] = g.origin;
      // Shift turns by steps of 15 degrees: one item to them, several by them.
      if (e.shiftKey) by = g.origin.length === 1 && one!.kind !== "line" ? Math.round((one!.rot + by) / 15) * 15 - one!.rot : Math.round(by / 15) * 15;
      return setPreview(
        new Map(
          g.origin.map((o): [string, Patch] => {
            if (o.kind === "line") {
              const a = turn({ x: o.x, y: o.y }, g.center, by);
              const b = turn({ x: o.x + o.w, y: o.y + o.h }, g.center, by);
              return [o.id, { id: o.id, x: R(a.x), y: R(a.y), w: R(b.x - a.x), h: R(b.y - a.y) }];
            }
            const c = turn(middle(o), g.center, by);
            return [o.id, { id: o.id, x: R(c.x - o.w / 2), y: R(c.y - o.h / 2), rot: upright(o.rot + by) }];
          }),
        ),
      );
    }
    // A line's end: free where it is put, or joined to the item under it.
    const to = joinable(e.clientX, e.clientY, g.line.id);
    setJoining(to);
    let q = to ? p : snapped(p, free);
    if (e.shiftKey && !to) {
      const a = Math.round(Math.atan2(q.y - g.fixed.y, q.x - g.fixed.x) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(q.x - g.fixed.x, q.y - g.fixed.y);
      q = { x: g.fixed.x + Math.cos(a) * len, y: g.fixed.y + Math.sin(a) * len };
    }
    const patch = g.which === "a" ? { x: R(q.x), y: R(q.y), w: R(g.fixed.x - q.x), h: R(g.fixed.y - q.y), from: to ?? null } : { x: R(g.fixed.x), y: R(g.fixed.y), w: R(q.x - g.fixed.x), h: R(q.y - g.fixed.y), to: to ?? null };
    setPreview(new Map([[g.line.id, { id: g.line.id, ...patch }]]));
  }

  function onPointerUp(e: ReactPointerEvent) {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (!g) return;
    stopPreview();
    gesture.current = undefined;
    setBand(undefined);
    setGuides([]);
    setJoining(undefined);
    setBusy(false);
    if (g.kind === "pinch") {
      // The finger that stays goes on panning.
      const [left] = [...pointers.current.values()];
      if (left) begin({ kind: "pan", from: left, view });
      return;
    }
    if (e.type === "pointercancel") return drop();
    if (g.kind === "band" && g.end) return pickBand(g, around([g.start, toBoard(e.clientX, e.clientY)]));
    if (g.kind === "move") {
      if (g.moved && preview) run(settle({ change: [...preview.values()] }, items, real));
      else if (g.only) setSel(g.only);
      return;
    }
    if (g.kind === "resize" || g.kind === "scale" || g.kind === "rotate" || g.kind === "end") {
      if (preview) run(settle({ change: [...preview.values()] }, items, real));
      return;
    }
    if (g.kind === "draw") {
      const stroke = strokeOf(g);
      setDraft(stroke);
      return run({ add: [stroke] });
    }
    if (g.kind === "erase") return run(settle({ remove: [...g.ids] }, items, real));
    if (g.kind === "make") {
      const item = draft ?? made(g, g.start, e, true);
      if (!item) return setDraft(undefined);
      setDraft(item);
      run({ add: [item] });
      setSel([item.id]);
      setTool("select");
      if (item.kind === "text" || item.kind === "note") setEditing(item.id);
    }
  }

  // Words

  /** Puts words on the board at `p`, ready to be written. */
  function addWords(p: Pt) {
    if (full()) return;
    const item: Item = { id: newId(), kind: "text", x: R(p.x), y: R(p.y - look.textSize * 0.7 - 4), w: 240, h: Math.round(look.textSize * 1.4) + 8, rot: 0, z: top() + 1, text: "", size: look.textSize, font: look.font, bold: false, italic: false, align: "left", color: "auto" };
    setDraft(item);
    run({ add: [item] });
    setSel([item.id]);
    setEditing(item.id);
  }
  /**
   * The words being written, from when they were first given to the board until the caret leaves them. `text`, `h`: what the
   * item had before them, or what someone else gave it since; `set`: what this page gave it last; `step`: the one step of
   * undo for all of it.
   */
  const typing = useRef<{ id: string; text: string; h: number; set?: { text: string; h: number }; step?: Step }>(undefined);
  /** The items words were written in here, as they last were, and the new one of each that somebody removed meanwhile. */
  const wrote = useRef(new Map<string, { item: Wordy; instead?: string }>());
  useLayoutEffect(() => {
    const item = editing && real.get(editing);
    if (item && hasWords(item)) wrote.current.set(item.id, { item });
  }, [editing, real]);
  /** The words written in an item that somebody removed meanwhile, or that has no room for what each of two wrote, go in a new one. `resume`: where the caret was in them, to go on there. */
  const keepWords = useEvent((id: string, text: string, from: string, resume?: number) => {
    const was = wrote.current.get(id);
    if (!was || !text.trim()) return Promise.resolve(true);
    if (was.instead) return run({ change: [{ id: was.instead, text }], was: { [was.instead]: from } }, false);
    const gone = !real.has(id);
    const by = gone ? 0 : 24;
    const { group: _, lock: __, ...item } = was.item;
    const next = { ...item, id: newId(), text, x: was.item.x + by, y: was.item.y + by, z: top() + 1 } as Wordy;
    if (gone) was.instead = next.id;
    if (resume !== undefined) {
      resumeAt.set(next.id, resume);
      setSel([next.id]);
      setEditing(next.id);
    }
    setToasts([{ id: Date.now(), text: gone ? "Someone removed that while you wrote in it. Your words are in a new one." : "There is no room there for what each of you wrote. Yours is in a new one." }]);
    return run({ add: [next] });
  });
  /** What was written in an item (items.tsx Given): text the caret left with no words goes. */
  const onText = useEvent<Parameters<OnText>, ReturnType<OnText>>(async (id, typed, need, how, from, caret) => {
    if (how === "left") {
      setEditing(undefined);
      root.current?.focus({ preventScroll: true });
    }
    if (how === "pause" && movingOut?.()) return false;
    const item = real.get(id) as Wordy | undefined;
    const now = typing.current?.id === id ? typing.current : { id, text: "", h: 0 };
    typing.current = how === "left" ? undefined : now;
    if (!item) return typed === undefined ? true : keepWords(id, typed, from, how === "left" ? undefined : caret);
    if (!hasWords(item)) return true;
    // What someone else wrote in it since is in what it had before, too, or undo would take their words as well.
    if (item.text !== now.set?.text) {
      const before = now.set && rebase(now.set.text, item.text, now.text);
      now.text = !before || before.lost ? item.text : before.text;
    }
    if (item.h !== now.set?.h) now.h = item.h;
    const laid = typed === undefined ? { text: item.text, below: undefined } : lay(from, typed, item.text);
    const { text } = laid;
    if (item.kind === "text" && !text.trim()) {
      if (now.step) steps.current = steps.current.filter((step) => step !== now.step);
      return run({ remove: [id] }, !!now.text, new Map(real).set(id, { ...item, text: now.text, h: now.h }));
    }
    const h = item.kind === "shape" ? item.h : Math.max(now.h, need);
    const recorded = !!now.step && steps.current.includes(now.step);
    if (recorded) {
      // Only what the typing changed: a size or words someone else gave it since stay, undone or done again.
      const put = (to: { text: string; h: number }, from: string) => ({ change: [{ id, ...(text !== now.text ? { text: to.text } : {}), ...(h !== now.h ? { h: to.h } : {}) }], was: { [id]: from } });
      now.step!.undo = put(now, text);
      now.step!.redo = put({ text, h }, now.text);
      // All of it is someone else's by now: nothing to undo.
      if (text === now.text && h === now.h) steps.current = steps.current.filter((step) => step !== now.step);
    }
    if (text === item.text && h === item.h) return true;
    const op = { change: [{ id, ...(text !== item.text ? { text } : {}), ...(h !== item.h ? { h } : {}) }], was: { [id]: item.text } };
    now.set = { text, h };
    // The first words here, and somebody else's stand above them already: on this page, or as the file says.
    let below = !!laid.below;
    const changed: Changed = (ids, under) => {
      if (under?.includes(id)) below = true;
      if (typed !== undefined && text !== item.text && ids && !ids.includes(id)) void keepWords(id, typed, from);
    };
    const took = run(op, !recorded, real, changed);
    if (!recorded) now.step = steps.current.at(-1);
    return (await took) && (below ? "below" : true);
  });
  /**
   * An item's words came to another height than it has: a text is as tall as its words, a note at least. It grows on
   * any page that can write, and comes down only on the one that changed it, so two pages that measure a pixel apart
   * never take turns.
   */
  const onFit = useEvent((item: Item, need: number) => {
    // Not one that is being drawn, that anyone has in hand, or that is on its way (stage.tsx): only as the board has it.
    if (!canEdit || gesture.current || preview || drawing.parts.has(item.id) || real.get(item.id) !== item) return;
    if (Math.abs(need - item.h) < 1 || begun?.() === false) return;
    if (need > item.h || (item.kind === "text" && touched.current.has(item.id))) send.change([{ id: item.id, h: need }]).catch(() => {});
  });

  // What is done to the selection

  const loose = picked.filter((i) => !i.lock);
  const actions: Actions = {
    set(fields, kinds) {
      run(settle({ change: loose.filter((i) => !kinds || kinds.includes(i.kind)).map((i) => ({ id: i.id, ...fields })) }, items, real));
    },
    order: (to) => run({ change: restack(picked, items, to) }),
    align: (edge) => run(settle({ change: align(loose, byId, edge) }, items, real)),
    distribute: (way) => run(settle({ change: distribute(loose, byId, way) }, items, real)),
    group(on) {
      const group = on ? newId() : null;
      run({ change: picked.map((i) => ({ id: i.id, group })) });
    },
    lock: (on) => run({ change: picked.map((i) => ({ id: i.id, lock: on ? true : null })) }),
    duplicate: () => paste(picked, 24),
    remove() {
      run(settle({ remove: loose.map((i) => i.id) }, items, real));
      setSel(picked.filter((i) => i.lock).map((i) => i.id));
    },
  };

  /** Puts copies of `of` on the board, `by` down and right of where they were, and picks them. */
  function paste(of: readonly Item[], by: number) {
    if (!of.length || full(of.length)) return;
    const made = copies(of, byId, by, by, top());
    run({ add: made });
    setSel(made.map((i) => i.id));
  }
  /** What was copied, and how many times it was pasted since: each lands a step further. */
  const clip = useRef<{ items: Item[]; times: number }>(undefined);
  const onCopy = useEvent((e: ClipboardEvent) => {
    if (elsewhere(e.target) || !picked.length) return;
    e.preventDefault();
    // Lines joined to what isn't copied let go; the copy's ids are its own, so pasting twice makes two sets.
    clip.current = { items: copies(picked, byId, 0, 0, 0), times: 0 };
    e.clipboardData?.setData("text/plain", picked.flatMap((i) => (hasWords(i) ? [(i as { text: string }).text] : [])).join("\n"));
    if (e.type === "cut" && canEdit) actions.remove();
  });
  const onPaste = useEvent((e: ClipboardEvent) => {
    if (elsewhere(e.target) || !canEdit) return;
    e.preventDefault();
    const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
    const r = rect();
    const at = toBoard(r.left + r.width / 2, r.top + r.height / 2);
    if (files.length) return void addPictures(files, at);
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const mine = clip.current;
    if (mine && (!text || text === mine.items.flatMap((i) => (hasWords(i) ? [(i as { text: string }).text] : [])).join("\n"))) return paste(mine.items, 24 * ++mine.times);
    if (!text.trim() || full()) return;
    const item: Item = { id: newId(), kind: "text", x: R(at.x - 120), y: R(at.y), w: 240, h: 28, rot: 0, z: top() + 1, text: text.slice(0, 4000), size: look.textSize, font: look.font, bold: false, italic: false, align: "left", color: "auto" };
    run({ add: [item] });
    setSel([item.id]);
  });

  /** Puts pictures on the board around `at`, each shown no wider than 480. */
  async function addPictures(files: Blob[], at: Pt) {
    if (full(files.length)) return;
    let n = 0;
    for (const file of files) {
      try {
        const picture = await pictureOf(file, pictureMax);
        const id = newId();
        await keepPicture(id, picture.data);
        const k = Math.min(1, 480 / picture.w, 480 / picture.h);
        const w = Math.max(8, R(picture.w * k));
        const h = Math.max(8, R(picture.h * k));
        const item: Item = { id: newId(), kind: "image", image: id, x: R(at.x - w / 2 + n * 24), y: R(at.y - h / 2 + n * 24), w, h, rot: 0, z: top() + 1 + n };
        n++;
        run({ add: [item] });
        setSel([item.id]);
      } catch (e) {
        flash(errorText(e));
      }
    }
    setTool("select");
  }
  const chooser = useRef<HTMLInputElement>(null);
  const [genOpen, setGenOpen] = useState(false);
  const [genPrompt, setGenPrompt] = useState("");
  const [genError, setGenError] = useState<string>();

  // The AI's board: written by the model (generate.ts), put on the board an item at a time as the agent's cursor gets
  // to it (draw.ts), all one step of undo.

  type Making = { abort: AbortController; written: Item[]; step?: Step; drained?: () => void };
  const making = useRef<Making>(undefined);
  const [isMaking, setIsMaking] = useState(false);
  const frame = useRef(0);
  /** Draws the next frame, and goes on for as long as there is something to draw. */
  const tick = useEvent(() => {
    cancelAnimationFrame(frame.current);
    setDrawing(drawer.frame(performance.now(), real));
    if (making.current && !drawer.making) making.current.drained?.();
    if (drawer.busy) frame.current = requestAnimationFrame(tick);
  });
  useLayoutEffect(() => {
    drawer.see(items);
    if (drawer.busy) tick();
  }, [items]);
  useEffect(() => {
    // A page nobody sees draws no frames: what waits goes on the board as it is.
    const hidden = () => drawer.busy && tick();
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      cancelAnimationFrame(frame.current);
      making.current?.abort.abort();
    };
  }, []);
  /** Puts the next item the model wrote on the board. */
  const putNext = useEvent((): Item | undefined => {
    const now = making.current;
    const item = now?.written.shift();
    if (!now || !item) return undefined;
    if (!now.step) {
      now.step = { undo: { remove: [] }, redo: { add: [] } };
      steps.current.push(now.step);
      undone.current = [];
      setTick((n) => n + 1);
    }
    now.step.undo.remove!.push(item.id);
    Object.assign((now.step.undo.saw ??= {}), sawIn([item]));
    now.step.redo.add!.push(item);
    touched.current.add(item.id);
    send.add([item]).catch((e: unknown) => {
      if (making.current === now) stopMaking();
      flash(errorText(e));
    });
    return item;
  });
  /** Stops the model and its cursor. What is drawn stays, whole, and one undo takes it back. */
  function stopMaking() {
    making.current?.abort.abort();
    drawer.stop();
    setDrawing(NOTHING);
    madeOrNot();
  }
  /** The board is drawn, or never will be. */
  function madeOrNot() {
    making.current = undefined;
    setIsMaking(false);
  }
  // While it goes on a toast says so, with Stop, and no other message takes its place. Undoing the board stops it too (undo).
  const shownToasts = useMemo<Toast[]>(
    () => [...(isMaking ? [{ id: 0, text: "Drawing your board…", busy: true, action: { label: "Stop", run: () => stopMaking() } }] : []), ...(note ? [note] : []), ...toasts],
    [isMaking, note, toasts],
  );
  /** Where a new board of a size goes: the middle of what the person sees, or beside everything when something is there. */
  const roomFor = useEvent((size: { w: number; h: number }): Pt => {
    const r = rect();
    const c = toBoard(r.left + r.width / 2, r.top + r.height / 2);
    const box = { x: Math.round(c.x - size.w / 2), y: Math.round(c.y - size.h / 2), ...size };
    const there = items.map((item) => boundsOf(item, real));
    if (!there.some((b) => touches(b, { x: box.x - 40, y: box.y - 40, w: box.w + 80, h: box.h + 80 }))) return box;
    const all = union(there);
    return { x: Math.round(all.x + all.w + 120), y: Math.round(all.y) };
  });
  // Clear of the toast over it, which ends 97px down, and, but on a phone, of the agent's name beside its cursor.
  const showArea = useEvent((area: Box) => glide(viewOf([area], 1.25, { x: Math.min(200, rect().width * 0.16), top: 124, bottom: 76 })));

  const runGenerate = useEvent(async () => {
    const asked = genPrompt.trim();
    if (!canEdit || making.current || !asked || full()) return;
    const now: Making = { abort: new AbortController(), written: [] };
    making.current = now;
    setIsMaking(true);
    setGenOpen(false);
    setSel([]);
    setToasts([]);
    const { signal } = now.abort;
    const seen = moves.current;
    const r = rect();
    drawer.start(toBoard(r.left + r.width / 2, r.top + r.height / 2), () => now.written, putNext);
    tick();
    let problem: unknown;
    try {
      await generateBoard(asked, {
        at: roomFor,
        idOf: madeIds(),
        z: top(),
        signal,
        onArea: (area) => moves.current === seen && showArea(area),
        onItem: (item) => {
          now.written.push(item);
          if (still()) tick();
        },
      });
    } catch (e) {
      problem = e;
    }
    if (making.current !== now) return;
    // What the model wrote is drawn to its end, also when it broke off.
    const drained = new Promise<void>((done) => (now.drained = done));
    drawer.finish();
    tick();
    await drained;
    if (making.current !== now) return;
    madeOrNot();
    if (!problem) return setGenPrompt("");
    if (now.step) return flash(`${problem instanceof Broken ? problem.message : `The assistant stopped: ${errorText(problem)}`} What it drew is on the board; Undo takes it off.`);
    setGenError(errorText(problem));
    setGenOpen(true);
  });
  // The keyboard

  const onKeyDown = useEvent((e: KeyboardEvent) => {
    if (e.key === " " && !elsewhere(e.target)) {
      e.preventDefault();
      return setSpace(true);
    }
    if (elsewhere(e.target) || composing(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const done = () => e.preventDefault();
    if (e.shiftKey && !mod && e.code === "Digit1") return done(), fit(boxes(items));
    if (e.shiftKey && !mod && e.code === "Digit2") return done(), picked.length && fit(boxes(picked));
    if (e.shiftKey && !mod && e.code === "Digit0") return done(), zoomAt(1);
    if (!mod && (key === "=" || key === "+")) return done(), zoomAt(view.k * 1.25);
    if (!mod && key === "-") return done(), zoomAt(view.k / 1.25);
    if (mod && key === "a") return done(), setSel(items.filter((i) => !i.lock).map((i) => i.id));
    if (key === "Escape") return gesture.current ? drop() : sel.length ? setSel([]) : setTool("select");
    if (!canEdit) return;
    if (mod && key === "z") return done(), undo(!e.shiftKey);
    if (mod && key === "y") return done(), undo(false);
    if (mod && key === "d") return done(), actions.duplicate();
    if (mod && key === "g") return done(), picked.length > 1 || e.shiftKey ? actions.group(!e.shiftKey) : undefined;
    if (mod) return;
    const tools: Record<string, Tool> = { v: "select", h: "hand", p: "pen", m: "marker", e: "eraser", l: "line", a: "arrow", t: "text", n: "note" };
    if (tools[key]) return setTool(tools[key]);
    if (key === "r" || key === "o") return setShape(key === "r" ? "rect" : "ellipse"), setTool("shape");
    if (!picked.length) return;
    if (key === "Backspace" || key === "Delete") return done(), actions.remove();
    if (key === "Enter" && picked.length === 1 && hasWords(picked[0]!) && !picked[0]!.lock) return done(), setEditing(picked[0]!.id);
    if (key === "]") return actions.order(e.shiftKey ? "front" : "forward");
    if (key === "[") return actions.order(e.shiftKey ? "back" : "backward");
    if (key === "}") return actions.order("front");
    if (key === "{") return actions.order("back");
    const step = e.shiftKey ? (settings.snap ? settings.grid : 10) : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key];
    if (by) return done(), run(settle({ change: loose.map((i) => ({ id: i.id, x: R(i.x + by[0]!), y: R(i.y + by[1]!) })) }, items, real));
  });
  useEffect(() => {
    const up = (e: KeyboardEvent) => e.key === " " && setSpace(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", up);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", up);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, []);

  // The ground's pattern keeps to the board: its step doubles while it would be too fine to see.
  let step = settings.grid * view.k;
  while (step < 14) step *= 2;
  const menu = (
    <>
      {canEdit && (
        <>
          <Row icon={AiSparklesIcon} disabled={isMaking} onSelect={() => (setGenError(undefined), setGenOpen(true))}>
            Generate board…
          </Row>
          <Line />
        </>
      )}
      <Row shortcut="mod+a" onSelect={() => setSel(items.filter((i) => !i.lock).map((i) => i.id))} disabled={!items.length}>
        Select all
      </Row>
      <Row shortcut="shift+1" onSelect={() => fit(boxes(items))}>
        Zoom to fit
      </Row>
      <Row shortcut="shift+0" onSelect={() => zoomAt(1)}>
        Zoom to 100%
      </Row>
      <Line />
      <Row icon={Settings01Icon} onSelect={() => setPanel(true)}>
        Settings
      </Row>
    </>
  );
  const pointer = space || tool === "hand" || !canEdit ? "hand" : tool === "select" ? "select" : tool === "eraser" ? "eraser" : "cross";

  return (
    <>
      <div
        ref={root}
        className="cv"
        data-refocus
        data-bg={settings.bg}
        data-pointer={pointer}
        data-held={gesture.current?.kind === "pan" || undefined}
        tabIndex={-1}
        style={{ backgroundSize: `${step}px ${step}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={onPointerDown}
        // What is in hand is drawn in the frame its pointer moved in, not in a task React finds time for after it.
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.kind === "band" || g.kind === "draw") onPointerMove(e);
          else flushSync(() => onPointerMove(e));
        }}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => pushPresence({ cursor: undefined }, true)}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => canEdit && e.preventDefault()}
        onDrop={(e) => {
          if (!canEdit) return;
          e.preventDefault();
          void addPictures([...e.dataTransfer.files].filter((f) => f.type.startsWith("image/")), toBoard(e.clientX, e.clientY));
        }}
      >
        <Stage items={shown} parts={drawing.parts} peers={peers} agent={drawing.cursor} mine={mine} view={view} picked={sel} editing={editing} faint={faint} ready={fonts} pictures={pictures} onText={onText} onFit={onFit} canEdit={canEdit && tool === "select"} band={band} guides={guides} joining={joining} quiet={busy} />
      </div>
      {!items.length && !draft && !isMaking && <p className="alone cv-blank">{canEdit ? "Pick a tool below and draw, or drop a picture in." : "Nothing on this board yet."}</p>}

      <header className="bar">
        <div className="bar-side">
          {narrow ? (
            <div className="pill">
              <Menu label={name} width={220} trigger={<IconButton icon={CanvasIcon} label={name} />}>
                {menu}
              </Menu>
            </div>
          ) : (
            <Menu label={name} width={220} trigger={<button type="button" className="pill is-words"><Icon name={CanvasIcon} /><span>{name}</span></button>}>
              {menu}
            </Menu>
          )}
          {canEdit && (
            <div className="pill">
              <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!steps.current.length} onClick={() => undo(true)} />
              <IconButton icon={Redo02Icon} label="Redo" shortcut="mod+shift+z" disabled={!undone.current.length} onClick={() => undo(false)} />
            </div>
          )}
        </div>
        <div className="bar-side">
          {!canEdit && (
            <p className="pill is-words">
              <span>View only</span>
            </p>
          )}
          {/* The other people on the board right now: a dot each, or a count on an anonymous link board. */}
          {people.length > 0 ? (
            <p className="pill is-words" role="status" aria-label={`${people.length + 1} here`}>
              <span className="cv-peers-dots" aria-hidden>
                {people.slice(0, 4).map((p) => (
                  <span key={p.id} className="cv-peer-dot" style={{ background: paint(p.color) }} />
                ))}
              </span>
              <span>
                <NumberPop value={people.length + 1} /> here
              </span>
            </p>
          ) : (
            !!here &&
            here > 1 && (
              <p className="pill is-words" role="status">
                <span>
                  <NumberPop value={here} /> here
                </span>
              </p>
            )
          )}
          {!narrow && (
            <div className="pill">
              <IconButton icon={MinusSignIcon} label="Zoom out" shortcut="-" disabled={view.k <= K_MIN} onClick={() => zoomAt(view.k / 1.25)} />
              <Menu label="Zoom" align="center" width={200} tip="Zoom" trigger={<button type="button" className="tb cv-zoom">{Math.round(view.k * 100)}%</button>}>
                <Row shortcut="shift+1" onSelect={() => fit(boxes(items))}>
                  Zoom to fit
                </Row>
                <Row shortcut="shift+2" disabled={!picked.length} onSelect={() => fit(boxes(picked))}>
                  Zoom to selection
                </Row>
                <Line />
                {[0.5, 1, 2, 4].map((k) => (
                  <Row key={k} checked={Math.abs(view.k - k) < 0.005} shortcut={k === 1 ? "shift+0" : undefined} onSelect={() => zoomAt(k)}>
                    {k * 100}%
                  </Row>
                ))}
              </Menu>
              <IconButton icon={Add01Icon} label="Zoom in" shortcut="=" disabled={view.k >= K_MAX} onClick={() => zoomAt(view.k * 1.25)} />
            </div>
          )}
          <div className="pill">
            {canEdit && <IconButton icon={AiSparklesIcon} label="Generate board" on={genOpen} disabled={isMaking} onClick={() => (setGenError(undefined), setGenOpen(true))} />}
            <IconButton icon={Settings01Icon} label="Settings" on={panel} onClick={() => setPanel(!panel)} />
          </div>
          {narrow ? (
              <div className="pill">
                <IconButton icon={Share08Icon} label="Share" onClick={() => void onShare().catch((e: unknown) => flash(errorText(e)))} />
              </div>
            ) : (
              <Tip label="Share">
                <button type="button" className="pill is-words" onClick={() => void onShare().catch((e: unknown) => flash(errorText(e)))}>
                  <Icon name={Share08Icon} />
                  <span>Share</span>
                </button>
              </Tip>
            )}
        </div>
      </header>

      {canEdit && !busy && !!picked.length && tool === "select" && <StyleBar picked={picked} box={union(boxes(picked))} view={view} narrow={narrow} actions={actions} onEdit={picked.length === 1 && hasWords(picked[0]!) && !picked[0]!.lock && !editing ? () => setEditing(picked[0]!.id) : undefined} />}
      {canEdit && <Toolbar tool={tool} shape={shape} look={look} narrow={narrow} onTool={setTool} onShape={(s) => (setShape(s), setTool("shape"))} onLook={(fields) => setOwn((o) => ({ ...o, ...fields }))} onPicture={() => chooser.current?.click()} />}
      {canEdit && (
        <input
          ref={chooser}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const r = rect();
            void addPictures([...(e.target.files ?? [])], toBoard(r.left + r.width / 2, r.top + r.height / 2));
            e.target.value = "";
          }}
        />
      )}
      {panel && (
        <SettingsPanel
          settings={settings}
          canEdit={canEdit}
          wheelZooms={wheelZooms}
          onWheelZooms={(on) => {
            setWheelZooms(on);
            localStorage.setItem(WHEEL, on ? "1" : "0");
          }}
          onSet={(fields) => {
            // What this person's tools had of their own gives way to what the board is now told.
            setOwn((o) => Object.fromEntries(Object.entries(o).filter(([key]) => !(key in fields))));
            send.settings(fields).catch((e: unknown) => flash(errorText(e)));
          }}
          count={items.length}
          onClear={() => setClearing(true)}
          onClose={() => setPanel(false)}
        />
      )}
      <Dialog
        open={genOpen}
        onOpenChange={setGenOpen}
        title="Generate a board"
        about="Describe what you want on the board. Shapes, notes, and arrows will be added using your AI budget."
        width={440}
        foot={
          <>
            <button type="button" className="muted-btn" onClick={() => setGenOpen(false)}>
              Cancel
            </button>
            <button type="button" className="solid-btn" disabled={!genPrompt.trim()} onClick={() => void runGenerate()}>
              Generate
            </button>
          </>
        }
      >
        <div className="cv-gen">
          <div className="field">
            <textarea
              rows={3}
              placeholder="Architecture diagram for a web app, or a sprint retro board"
              value={genPrompt}
              autoFocus
              onChange={(e) => (setGenPrompt(e.target.value), genError && setGenError(undefined))}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !commitFirst(e)) {
                  e.preventDefault();
                  void runGenerate();
                }
              }}
            />
          </div>
          <div className="cv-gen-chips" role="group" aria-label="Example prompts">
            {DEMO_PROMPTS.map((ex) => (
              <button key={ex.label} type="button" className="cv-gen-chip" onClick={() => (setGenPrompt(ex.prompt), setGenError(undefined))}>
                {ex.label}
              </button>
            ))}
          </div>
          {genError && <Notice tone="problem" title={genError} />}
        </div>
      </Dialog>
      <Confirm
        open={clearing}
        onOpenChange={setClearing}
        title="Clear the board?"
        action="Clear"
        onAction={() => {
          run({ remove: items.map((i) => i.id) });
          setSel([]);
        }}
      >
        Everything on it goes, for everyone on the board. Undo brings it back while this page stays open.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={shownToasts} onClose={(id) => (onCloseNote?.(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
    </>
  );
}
