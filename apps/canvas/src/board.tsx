// The board: a ground without edges that pans and zooms, the items on it, and everything a person does to them. What
// is drawn is the board's state with this person's gesture in hand laid over it (a drag, a stroke half drawn); a
// gesture becomes commands only when it is let go, as one step of undo. The bar, the tools, what is over the
// selection and the settings are their own files, and get what they need from here.
import { errorText } from "alto-ui/error-text";
import { composing, shortcutKey } from "alto-ui/keys";
import { Confirm, pastedFiles, Toasts, useNarrow, type Connection, type Toast } from "alto-ui/kit";
import { onRestart } from "alto-ui/restart";
import { useTemplateAsked } from "alto-ui/templates";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { MAX_CHARS, MAX_IMAGES, MAX_ITEMS, seenFields, settle, shownIn, type Item, type Kind, type LiveBox, type Presence, type Settings, type Shape, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { R, align, boundsOf, distribute, moveBox, touches, union, type ById, type Edge, type Pt } from "../shared/geometry";
import { GenerateDialog, useAiBoard } from "./ai-board";
import { useBoardGestures } from "./gestures";
import { useBoardHistory } from "./history";
import type { OnLong, Pictures } from "./items";
import { count, pieces, tooLong } from "./long-text";
import { copied, copies, COPIED, type Copied, newId, restack, observed } from "./ops";
import type { Other } from "./overlay";
import { brought, leftOut, NO_PICTURE, pictureOf, type Left } from "./pictures";
import { useBoardPresence } from "./presence";
import { STILLED } from "./pictures";
import { SettingsPanel } from "./settings";
import { held, Stage } from "./stage";
import { StyleBar } from "./style-bar";
import { templateItems } from "./templates";
import { KEY_TO_SHAPE, KEY_TO_TOOL, Toolbar } from "./tools";
import { TopBar } from "./top-bar";
import { useEvent } from "./use-event";
import { K_MAX, K_MIN, useBoardViewport, useCaretInSight } from "./viewport";
import { hasWords, useBoardWords } from "./words";

/** The board's commands, as the page sends them: the file's, or this browser's own. */
export type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };
export type Tool = "select" | "hand" | "pen" | "marker" | "eraser" | "shape" | "line" | "arrow" | "text" | "note";

/** A board in this browser has no connection to lose. */
export const HERE: Connection = { reconnect: () => {}, degraded: false };

/** What the selection's controls do, each one step of undo. */
export type Actions = {
  /** Sets fields on the picked items of `kinds` (all of them with none): the same on each, or what `fields` gives for it. */
  set(fields: Record<string, unknown> | ((item: Item) => Record<string, unknown>), kinds?: Kind[]): void;
  order(to: "front" | "forward" | "backward" | "back"): void;
  align(edge: Edge): void;
  distribute(way: "across" | "down"): void;
  group(on: boolean): void;
  lock(on: boolean): void;
  duplicate(): void;
  remove(): void;
};

/** Whether the keyboard is somewhere of its own: a field, words being written, a menu, a panel. */
const elsewhere = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, [contenteditable], [role='menu'], [role='dialog'], [popover], .panel");

const NOBODY: readonly Other[] = [];
const NONE: Toast[] = [];

export function Board({ state, getState, send, canEdit, connection, pictures, keepPicture, pictureMax, begun, guest, movingOut, here, peers = NOBODY, onPresence, onShare, note, kept = NONE, onCloseNote }: {
  state: State;
  getState?: () => State | undefined;
  send: Send;
  canEdit: boolean;
  connection: Connection;
  pictures: Pictures;
  /** Keeps a picture's data on the board, under a new name; `pictures` answers it from then on. */
  keepPicture: (id: string, data: string) => Promise<unknown>;
  /** The most characters a picture's data may be, where the board takes less than a file's does. */
  pictureMax?: number;
  /** Whether anybody changed the board yet, for one that isn't made before that (alto-ui/begun): drawing it is no change. */
  begun?: () => boolean;
  /** Whether what is made here is a draft for somebody without an account: said on the empty board. */
  guest?: boolean;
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
  /** What came of changes a page before this one made (useKeepUnsent). */
  kept?: Toast[];
  onCloseNote?: (id: number) => void;
}) {
  const { items, settings } = state;
  const narrow = useNarrow();
  const people = peers.filter((p) => !p.agent);
  const root = useRef<HTMLDivElement>(null);
  const [tool, takeTool] = useState<Tool>("select");
  const [shape, setShape] = useState<Shape>("round");
  /** What this person's tools draw with, where it isn't the board's own (its settings). */
  const [own, setOwn] = useState<Partial<Settings>>({});
  const look = useMemo(() => ({ ...settings, ...own }), [settings, own]);
  const [sel, takeSel] = useState<string[]>([]);
  /** Goes up each time the person picks something or nothing, changes what is on the board, takes a tool, or starts or ends writing: what comes later than it was asked for leaves the selection and the tool as they are then (pickLate). */
  const acts = useRef(0);
  /** All of that goes through here. What comes late, and what somebody else does, doesn't. */
  const act = <A extends unknown[], R>(does: (...args: A) => R) => (...args: A) => (acts.current++, does(...args));
  const setTool = act(takeTool);
  const setSel = act(takeSel);
  const [space, setSpace] = useState(false);
  const [panel, setPanel] = useState(false);
  const [clearing, setClearing] = useState(false);
  /** A clear closes into the board: left on the panel's button, the keyboard's ⌘Z isn't the board's. */
  const cleared = useRef(false);
  /** Whether the page's fonts are here: words are measured only then (onFit). */
  const [fonts, setFonts] = useState(document.fonts.status === "loaded");
  useEffect(() => void document.fonts.ready.then(() => setFonts(true)), []);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const flash = (text: string) => setToasts([{ id: Date.now(), text, problem: true }]);
  const real = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);

  // Two commands can go before the next render. Include everything the first already drew optimistically.
  const current = () => {
    const latest = getState?.()?.items;
    return latest && latest !== items ? new Map(latest.map((item) => [item.id, item])) : real;
  };
  const history = useBoardHistory({ real, current, send, flash, clearGesture: () => gestures.clear() });
  const { run } = history;
  const change = act(run);
  const top = () => items.at(-1)?.z ?? 0;
  const full = (adding = 1) => {
    if (items.length + adding <= MAX_ITEMS) return false;
    flash(`A board keeps at most ${MAX_ITEMS} items. Remove some first.`);
    return true;
  };

  // The view

  const { view, setView, moves, wheelZooms, setWheelZooms, rect, toBoard, zoomAt, viewOf, fit, glide } = useBoardViewport(root);
  // A template goes on a board with nothing on it, as one step of undo.
  useTemplateAsked(canEdit, (name) => {
    const made = items.length ? undefined : templateItems(name);
    if (!made) return;
    void run({ add: made });
    const all: ById = new Map(made.map((item) => [item.id, item]));
    fit(made.map((item) => boundsOf(item, all)), 1);
  });

  // AI, words, gestures, and presence

  const ai = useAiBoard({ items, real, canEdit, history, moves, setSel, setToasts, flash, top, full, rect, toBoard, viewOf, glide });
  const { editing, setEditing, onText, onFit, removed, lost } = useBoardWords({ real, canEdit, send, history, holding: () => gestures.holding(), drawingParts: ai.drawing.parts, top, setSel: takeSel, setToasts, movingOut, begun });
  useLayoutEffect(() => void acts.current++, [editing]);
  useCaretInSight(root, !!editing, view, setView);
  const gestures = useBoardGestures({ items, real, byId: () => byId, sel, setSel, look, tool, setTool, shape, canEdit, space, view, setView, editing, setEditing, run: change, full });
  const { preview, draft, faint, band, guides, joining, busy, panning, cancel, onPointerDown, onPointerMove, onPointerUp } = gestures;
  const { onCursorMove, onCursorLeave } = useBoardPresence({ peersCount: peers.length, onPresence, sel, preview, draft, real, toBoard });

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
    const seen = ai.visible(all);
    // What is being drawn by hand, here and by the others, until the board has it.
    const begun = [draft, ...peers.map((p) => p.drawing)].filter((d) => d !== undefined && !items.some((i) => i.id === d.id)) as Item[];
    return begun.length ? [...seen, ...begun] : seen;
  }, [items, preview, peers, draft, ai.visible]);
  const byId = useMemo(() => new Map(shown.map((item) => [item.id, item])), [shown]);
  const picked = useMemo(() => sel.flatMap((id) => byId.get(id) ?? []), [sel, byId]);
  const boxes = (of: readonly Item[]) => of.map((item) => boundsOf(item, byId));
  // A board opens on what is on it.
  useLayoutEffect(() => fit(boxes(items), 1), []);
  const mine = useEvent((id: string) => {
    // An item the agent draws has its size from the drawing in every frame.
    if (ai.drawing.parts.has(id)) history.markMoved(id);
    return !!preview?.has(id) || draft?.id === id || history.isRecent(id);
  });

  // What is done to the selection

  const loose = picked.filter((i) => !i.lock);
  const actions: Actions = {
    set(fields, kinds) {
      change(settle({ change: loose.filter((i) => !kinds || kinds.includes(i.kind)).map((i) => ({ id: i.id, ...(typeof fields === "function" ? fields(i) : fields) })) }, items, real));
    },
    order: (to) => change({ change: restack(picked, items, to) }),
    align: (edge) => change(settle({ change: align(loose, byId, edge) }, items, real)),
    distribute: (way) => change(settle({ change: distribute(loose, byId, way) }, items, real)),
    group(on) {
      const group = on ? newId() : null;
      change({ change: picked.map((i) => ({ id: i.id, group })) });
    },
    lock: (on) => change({ change: picked.map((i) => ({ id: i.id, lock: on ? true : null })) }),
    duplicate: () => paste(picked, 24),
    remove() {
      change({ remove: loose.map((i) => i.id) });
      setSel(picked.filter((i) => i.lock).map((i) => i.id));
    },
  };

  /** Picks what comes later than it was asked for, unless something was picked, taken or written since (`was`: acts then). The next key is meant for that. */
  const pickLate = (was: number, ids: string[]) => void (acts.current === was && takeSel(ids));

  /** Puts copies of `of` on the board, `by` down and right of where they were, and picks them. */
  function paste(of: readonly Item[], by: number) {
    if (!of.length || full(of.length)) return;
    const made = copies(of, byId, by, by, top());
    run({ add: made });
    setSel(made.map((i) => i.id));
  }
  /** What was copied, and how many times it was pasted since: each lands a step further. */
  const clip = useRef<{ id: string; items: Item[]; times: number }>(undefined);
  const onCopy = useEvent((e: ClipboardEvent) => {
    if (elsewhere(e.target) || !picked.length) return;
    e.preventDefault();
    // Lines joined to what isn't copied let go; the copy's ids are its own, so pasting twice makes two sets.
    const id = newId();
    const items = copies(picked, byId, 0, 0, 0);
    clip.current = { id, items, times: 0 };
    e.clipboardData?.setData("text/plain", picked.flatMap((i) => (hasWords(i) ? [(i as { text: string }).text] : [])).join("\n"));
    // For another board, which has none of its pictures.
    const images = picked.flatMap((i) => (i.kind === "image" ? [[i.image, root.current!.querySelector<HTMLImageElement>(`[data-id="${i.id}"] img`)?.src]] : []));
    e.clipboardData?.setData(COPIED, JSON.stringify({ id, items, images: Object.fromEntries(images) }));
    if (e.type === "cut" && canEdit) actions.remove();
  });
  const onPaste = useEvent((e: ClipboardEvent) => {
    // Prevented: an item's words took it (onLong), and are left by now.
    if (e.defaultPrevented || elsewhere(e.target) || !canEdit) return;
    e.preventDefault();
    const files = pastedFiles(e);
    const images = files.filter((f) => f.type.startsWith("image/"));
    const r = rect();
    const at = toBoard(r.left + r.width / 2, r.top + r.height / 2);
    const words = (e.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
    // Files copied on a computer can come with their names as the text.
    const text = files.length && words.normalize() === files.map((f) => f.name).join("\n").normalize() ? "" : words;
    const others = files.filter((f) => !images.includes(f)).map((file): Left => ({ file, why: NO_PICTURE }));
    if (others.length && (images.length || !text)) flash(leftOut(others));
    if (images.length) return bring(addPictures(images, at, others));
    if (files.length && !text) return;
    const mine = clip.current;
    const those = copied(e.clipboardData);
    if (those && those.id !== mine?.id) return bring(pasteFrom(those, text, at));
    if (mine && (those || !text || text === mine.items.flatMap((i) => (hasWords(i) ? [(i as { text: string }).text] : [])).join("\n"))) {
      // Where none of it would be in view (moved or zoomed since), it comes to the middle, as another board's paste does.
      const from: ById = new Map(mine.items.map((i) => [i.id, i]));
      const a = toBoard(r.left, r.top), z = toBoard(r.right, r.bottom);
      const box = union(mine.items.map((i) => boundsOf(i, from)));
      const step = 24 * (mine.times + 1);
      if (!touches({ ...box, x: box.x + step, y: box.y + step }, { ...a, w: z.x - a.x, h: z.y - a.y })) {
        const dx = at.x - box.x - box.w / 2, dy = at.y - box.y - box.h / 2;
        mine.items = mine.items.map((i) => ({ ...i, ...moveBox(i, { dx, dy }) }));
        mine.times = -1;
      }
      return paste(mine.items, 24 * ++mine.times);
    }
    addWords(text, { x: at.x - 120, y: at.y });
  });
  /** Puts what was copied on another board, or before this page was opened again, on this one around `at`, with its pictures. `text`: its words, for when the items don't fit or a picture is refused. */
  async function pasteFrom({ id, items: all, images }: Copied, text: string, at: Pt) {
    const of = all.filter((i) => i.kind !== "image" || images[i.image]);
    if (of.length < all.length) flash("A picture hadn't loaded when it was copied, so it was left out.");
    if (!of.length) return;
    if (full(of.length)) return addWords(text, { x: at.x - 120, y: at.y });
    /** Its pictures by their names here: a new one each, or the same where the board shows that picture already. */
    const names = new Map<string, string>();
    const shown = shownIn(items);
    const was = acts.current;
    try {
      for (const image of new Set(of.flatMap((i) => (i.kind === "image" ? [i.image] : [])))) names.set(image, shown.has(image) && (await pictures(image)) === images[image] ? image : newId());
      const fresh = [...names].filter(([image, name]) => image !== name);
      if (fresh.length && shown.size + fresh.length > MAX_IMAGES) throw new Error(`A board keeps at most ${MAX_IMAGES} pictures. Remove some first.`);
      for (const [image, name] of fresh) {
        const data = images[image]!;
        const smaller = pictureMax && data.length > pictureMax ? await pictureOf(await (await fetch(data)).blob(), pictureMax) : undefined;
        if (smaller?.stilled) flash(STILLED);
        await keepPicture(name, smaller?.data ?? data);
      }
    } catch (e) {
      addWords(text, { x: at.x - 120, y: at.y }, undefined, (ids) => pickLate(was, ids));
      return flash(errorText(e));
    }
    const from: ById = new Map(all.map((i) => [i.id, i]));
    const box = union(of.map((i) => boundsOf(i, from)));
    const made = copies(of, from, at.x - box.x - box.w / 2, at.y - box.y - box.h / 2, top()).map((i) => (i.kind === "image" ? { ...i, image: names.get(i.image)! } : i));
    run({ add: made });
    // The next paste of it lands a step further.
    clip.current = { id, items: made, times: 0 };
    pickLate(was, made.map((i) => i.id));
  }
  /** Puts pasted words on the board and picks them: in one text at `at`, or in as many as they need side by side, in the order they are read. `into`: the item they were pasted into and don't fit. `pick`: pickLate, where they come late. */
  function addWords(text: string, at: Pt, into?: { blank: boolean }, pick: (ids: string[]) => void = setSel) {
    if (!text.trim()) return;
    const refusal = tooLong(text);
    if (refusal) return flash(refusal);
    const parts = pieces(text);
    if (full(parts.length)) return;
    // The caret leaves the item, which gives its own words to the board first.
    if (into) root.current?.focus({ preventScroll: true });
    const made = parts.map((part, i): Item => ({ id: newId(), kind: "text", x: R(at.x + i * (240 + 24)), y: R(at.y), w: 240, h: 28, rot: 0, z: top() + 1 + i, text: part, size: look.textSize, font: look.font, bold: false, italic: false, align: "left", color: "auto" }));
    run({ add: made });
    pick(made.map((i) => i.id));
    if (made.length > 1) setToasts([{ id: Date.now(), text: `That's more than one text holds, so it's in ${made.length} side by side.` }]);
    else if (into && !into.blank) setToasts([{ id: Date.now(), text: "There was no room for that in there, so it's beside it." }]);
  }
  const onLong = useEvent<Parameters<OnLong>, void>((id, pasted) => {
    const item = byId.get(id);
    if (!pasted || !item) return setToasts([{ id: 1, text: `This has the ${count(MAX_CHARS)} characters it can hold. Write the rest in a new one.`, problem: true }]);
    addWords(pasted.text, { x: item.x + (pasted.blank && item.kind === "text" ? 0 : item.w + 24), y: item.y }, pasted);
  });

  const bringing = useRef(0);
  // Pictures not on the board yet are lost if the page starts again, and so is what the AI hasn't drawn.
  useEffect(() => onRestart(() => (bringing.current || ai.isMaking ? false : undefined)), [ai.isMaking]);
  const bring = (work: Promise<void>) => (bringing.current++, void work.finally(() => bringing.current--));

  /** Puts pictures on the board around `at`, each shown no wider than 480. `left`: what came with them and stays off, said along with those of them that do. */
  async function addPictures(files: Blob[], at: Pt, left: Left[] = []) {
    if (full(files.length)) return;
    const was = acts.current;
    let n = 0;
    // A notice takes the place of the one before it: each says all of it so far.
    let stilled = false;
    for (const file of files) {
      try {
        const picture = await pictureOf(file, pictureMax);
        if (picture.stilled && !stilled) flash(brought(left, (stilled = true)));
        const id = newId();
        await keepPicture(id, picture.data);
        const k = Math.min(1, 480 / picture.w, 480 / picture.h);
        const w = Math.max(8, R(picture.w * k));
        const h = Math.max(8, R(picture.h * k));
        const item: Item = { id: newId(), kind: "image", image: id, x: R(at.x - w / 2 + n * 24), y: R(at.y - h / 2 + n * 24), w, h, rot: 0, z: top() + 1 + n };
        n++;
        run({ add: [item] });
        pickLate(was, [item.id]);
      } catch (e) {
        left.push({ file, why: errorText(e) });
        flash(brought(left, stilled));
      }
    }
    if (acts.current === was) takeTool("select");
  }
  /** Whether what is dragged is the board's to take. A drop without files on a field is left to the browser, which puts the words in it. */
  const takes = (e: DragEvent) => canEdit && (e.dataTransfer.types.includes("Files") || !elsewhere(e.target));
  const chooser = useRef<HTMLInputElement>(null);

  function undo(back: boolean) {
    const ids = history.undo(back, ai.stopIfMaking);
    if (ids) setSel(ids);
  }

  // While it goes on a toast says so, with Stop, and no other message takes its place. Undoing the board stops it too (undo).
  const shownToasts = useMemo<Toast[]>(
    () => [...(ai.isMaking ? [{ id: 0, text: "Drawing your board…", busy: true, action: { label: "Stop", run: () => ai.stopMaking() } }] : []), ...(note ? [note] : []), ...kept, ...removed.toasts, ...toasts],
    [ai.isMaking, ai.stopMaking, note, kept, removed.toasts, toasts],
  );

  // The keyboard

  /** Tab led to what has the focus, with no press of the pointer or other key of the board since: Enter and Space press it, if it is a button. Then that button, for the next one. */
  const tabbed = useRef<unknown>(false);
  const onKeyDown = useEvent((e: KeyboardEvent) => {
    if (e.key === "Escape" || e.key === "Tab" || e.metaKey || e.ctrlKey || picked.some((i) => i.id !== lost.current)) lost.current = undefined;
    if (lost.current && !elsewhere(e.target)) return;
    const was = tabbed.current;
    const presses = e.key === "Enter" || e.key === " ";
    tabbed.current = e.key === "Tab" || (presses ? (was === true || was === e.target) && e.target : e.key === "Shift" && was);
    const button = presses && tabbed.current && (e.target as Element).matches("button");
    if (e.key === " " && !elsewhere(e.target)) {
      // Let go without a drag, it presses the button.
      if (!button) e.preventDefault();
      return setSpace(true);
    }
    if (button || elsewhere(e.target) || composing(e)) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.length === 1 ? shortcutKey(e) : e.key;
    const done = () => e.preventDefault();
    if (e.shiftKey && !mod && e.code === "Digit1") return done(), fit(boxes(items));
    if (e.shiftKey && !mod && e.code === "Digit2") return done(), picked.length && fit(boxes(picked));
    if (e.shiftKey && !mod && e.code === "Digit0") return done(), zoomAt(1);
    if (!mod && (key === "=" || key === "+")) return done(), zoomAt(view.k * 1.25);
    if (!mod && key === "-") return done(), zoomAt(view.k / 1.25);
    if (mod && key === "a") return done(), setSel(items.filter((i) => !i.lock).map((i) => i.id));
    if (key === "Escape") return void (cancel() || (sel.length ? setSel([]) : setTool("select")));
    if (!canEdit) return;
    if (mod && key === "z") return done(), undo(!e.shiftKey);
    if (mod && key === "y") return done(), undo(false);
    // Once for a key that is held.
    if (mod && key === "d") return done(), e.repeat || actions.duplicate();
    if (mod && key === "g") return done(), !e.repeat && (picked.length > 1 || e.shiftKey) ? actions.group(!e.shiftKey) : undefined;
    if (mod) return;
    const nextTool = KEY_TO_TOOL.get(key);
    if (nextTool) return setTool(nextTool);
    const nextShape = KEY_TO_SHAPE.get(key);
    if (nextShape) return setShape(nextShape), setTool("shape");
    if (!picked.length) return;
    if (key === "Backspace" || key === "Delete") return done(), actions.remove();
    if (key === "Enter" && picked.length === 1 && hasWords(picked[0]!) && !picked[0]!.lock) return done(), setEditing(picked[0]!.id);
    if (key === "]") return actions.order(e.shiftKey ? "front" : "forward");
    if (key === "[") return actions.order(e.shiftKey ? "back" : "backward");
    if (key === "}") return actions.order("front");
    if (key === "{") return actions.order("back");
    const step = e.shiftKey ? (settings.snap ? settings.grid : 10) : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key];
    if (by) return done(), change(settle({ change: loose.map((i) => ({ id: i.id, ...moveBox(i, { dx: by[0]!, dy: by[1]! }) })) }, items, real));
  });
  useEffect(() => {
    const up = (e: KeyboardEvent) => e.key === " " && setSpace(false);
    const press = () => void (tabbed.current = lost.current = undefined);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", up);
    window.addEventListener("pointerdown", press, true);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", up);
      window.removeEventListener("pointerdown", press, true);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("paste", onPaste);
    };
  }, []);

  // The ground's pattern keeps to the board: its step doubles while it would be too fine to see.
  let step = settings.grid * view.k;
  while (step < 14) step *= 2;
  const pointer = space || tool === "hand" || !canEdit ? "hand" : tool === "select" ? "select" : tool === "eraser" ? "eraser" : "cross";

  return (
    <>
      <div
        ref={root}
        className="cv"
        data-refocus
        data-bg={settings.bg}
        data-pointer={pointer}
        data-held={panning || undefined}
        tabIndex={-1}
        style={{ backgroundSize: `${step}px ${step}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => {
          onCursorMove(e);
          onPointerMove(e);
        }}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={onCursorLeave}
        onContextMenu={(e) => e.preventDefault()}
        onDragOver={(e) => takes(e) && e.preventDefault()}
        onDrop={(e) => {
          if (!takes(e)) return;
          e.preventDefault();
          const files = [...e.dataTransfer.files];
          const at = toBoard(e.clientX, e.clientY);
          const images = files.filter((f) => f.type.startsWith("image/"));
          const others = files.filter((f) => !images.includes(f)).map((file): Left => ({ file, why: NO_PICTURE }));
          if (others.length) flash(leftOut(others));
          if (images.length) bring(addPictures(images, at, others));
          else if (!files.length) addWords(e.dataTransfer.getData("text/plain").replace(/\r\n?/g, "\n"), at);
        }}
      >
        <Stage items={shown} parts={ai.drawing.parts} peers={peers} agent={ai.drawing.cursor} mine={mine} view={view} picked={sel} editing={editing} faint={faint} ready={fonts} pictures={pictures} onText={onText} onLong={onLong} onFit={onFit} canEdit={canEdit && tool === "select"} band={band} guides={guides} joining={joining} quiet={busy} />
      </div>
      {!items.length && !draft && !ai.isMaking && <p className="alone cv-blank">{canEdit ? <span>Pick a tool below and draw<span className="by-mouse">, or drop a picture in</span>.</span> : "Nothing on this board yet."}{canEdit && guest && <span>Without an account it’s a draft, deleted 24 hours after it was last open.</span>}</p>}

      <TopBar
        narrow={narrow}
        canEdit={canEdit}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onUndo={() => undo(true)}
        onRedo={() => undo(false)}
        people={people}
        here={here}
        zoom={view.k}
        minZoom={K_MIN}
        maxZoom={K_MAX}
        hasItems={items.length > 0}
        hasPicked={picked.length > 0}
        onSelectAll={() => setSel(items.filter((i) => !i.lock).map((i) => i.id))}
        onFitAll={() => fit(boxes(items))}
        onFitPicked={() => fit(boxes(picked))}
        onZoom={(k) => zoomAt(k)}
        genOpen={ai.genOpen}
        isMaking={ai.isMaking}
        onOpenGenerate={ai.openGenerate}
        panel={panel}
        onTogglePanel={() => setPanel(!panel)}
        onOpenSettings={() => setPanel(true)}
        onShare={() => void onShare().catch((e: unknown) => flash(errorText(e)))}
      />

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
            bring(addPictures([...(e.target.files ?? [])], toBoard(r.left + r.width / 2, r.top + r.height / 2)));
            e.target.value = "";
          }}
        />
      )}
      {panel && (
        <SettingsPanel
          settings={settings}
          canEdit={canEdit}
          wheelZooms={wheelZooms}
          onWheelZooms={setWheelZooms}
          onSet={(fields) => {
            // What this person's tools had of their own gives way to what the board is now told.
            setOwn((o) => Object.fromEntries(Object.entries(o).filter(([key]) => !(key in fields))));
            send.settings(fields, seenFields(getState?.()?.settings ?? settings, fields)).then((answer) => {
              if ((answer as { kept?: string[] } | undefined)?.kept?.length) flash("Someone has changed that setting since, so it stays.");
            }, (e: unknown) => flash(errorText(e)));
          }}
          count={items.length}
          onClear={() => ((cleared.current = false), setClearing(true))}
          onClose={() => setPanel(false)}
        />
      )}
      <GenerateDialog open={ai.genOpen} onOpenChange={ai.setGenOpen} prompt={ai.genPrompt} onPromptChange={ai.setPrompt} error={ai.genError} onGenerate={() => void ai.runGenerate()} />
      <Confirm
        open={clearing}
        onOpenChange={setClearing}
        title="Clear the board?"
        action="Clear"
        about={items}
        refocus={() => (cleared.current ? root.current : null)}
        onAction={(there) => {
          cleared.current = true;
          run(observed({ remove: there.map((i) => i.id) }, new Map(there.map((i) => [i.id, i]))));
          setSel([]);
        }}
      >
        Everything on it goes, for everyone on the board. Undo brings it back while this page stays open.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={shownToasts} onClose={(id) => (onCloseNote?.(id), removed.close(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
    </>
  );
}
