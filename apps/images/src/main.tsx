// Images' page: the file's one picture on its ground, everything done to it over the original, and the tools for that at
// its foot. What was done comes from the file's Statewire host (backend/src/host.ts), so it shows for everyone at once,
// an agent's too; each page paints the picture from it (render.ts). Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md), with Ask Alto (assistant.ts) in the corner.
import "./styles.css";
import { ArrowReloadHorizontalIcon, Copy01Icon, Image01Icon, Upload04Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AskAlto } from "alto-ui/ask-alto";
import { errorText } from "alto-ui/error-text";
import { FileBar } from "alto-ui/file-bar";
import { formatSize } from "alto-ui/files";
import { shownInside, useHere, useProfiles } from "alto-ui/here";
import { keep, kept } from "alto-ui/kept";
import { composing, escapes } from "alto-ui/keys";
import { Confirm, Icon, IconButton, Item, Line, Menu, MODAL, ShimmerText, Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { MAX_BYTES, PART } from "alto-ui/original";
import { send } from "alto-ui/original-parts";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { drawnAs, REACH } from "../shared/agent";
import { at, measure, PLAIN, scaleOf, type Look, type Mark, type Note, type Stroke, type Thread } from "../shared/picture";
import { PictureAssistant } from "./assistant";
import { NewComment, Part, Pins, type Place } from "./comments";
import { Crop } from "./crop";
import { useHistory } from "./history";
import { pictureIn, takeIn } from "./intake";
import { draws, Marks, PEN, thinned, unitOf, Writing, type Pen } from "./marks";
import { Picture, usePainted } from "./picture";
import { fileOf, glance } from "./render";
import { Save, type Wish } from "./save";
import { Stage, useStage, type Hand, type Press } from "./stage";
import { AdjustOptions, BRUSH, BRUSHES, CommentOptions, CutOptions, Dock, EraseOptions, MarkupOptions, ResizeOptions, type Brush, type Tool } from "./tools";

// Inside another page (a widget on Home, a card in Library) it is the picture alone (styles.css :root[data-shown]).
alto.onSelection(() => document.documentElement.setAttribute("data-shown", ""));

const NOTHING = { strokes: [] as Stroke[], marks: [] as Mark[], threads: [] as Thread[] };
const WRITES = { about: "Ask about the picture, or say what to change.", placeholder: "Ask, or say what to change", starts: ["Remove the background", "Make it warmer and brighter", "What could be better about it?"] };
const READS = { about: "Ask about this picture.", placeholder: "Ask about this picture", starts: ["What is in this picture?", "Which colors does it have?"] };
const EDGE = 12;

const put = <T extends { id: string }>(list: T[], things: T[]) => things.reduce((all, one) => (all.some(({ id }) => id === one.id) ? all.map((was) => (was.id === one.id ? one : was)) : [...all, one]), list);
/** What somebody does shows at once, before the file answers. */
const optimistic = (me: () => string) => (draft: State, command: Statewire.Command<Commands>) => {
  const inThread = (id: string, change: (thread: Thread) => Thread) => void (draft.threads = draft.threads.map((one) => (one.id === id ? change(one) : one)));
  const note = (id: string, text: string): Note => ({ id, by: { user: me(), agent: false }, at: Date.now(), text, reactions: [] });
  switch (command.method) {
    case "look":
      return void (draft.look = { ...draft.look, ...command.params[0] });
    case "paint":
      return void (draft.strokes = put(draft.strokes, command.params[0]));
    case "unpaint":
      return void (draft.strokes = draft.strokes.filter(({ id }) => !command.params[0].includes(id)));
    case "mark":
      return void (draft.marks = put(draft.marks, command.params[0]));
    case "unmark":
      return void (draft.marks = draft.marks.filter(({ id }) => !command.params[0].includes(id)));
    case "comment": {
      const [place, id, text, agent] = command.params;
      return void (!agent && !draft.threads.some((one) => one.id === id) && (draft.threads = [...draft.threads, { id, ...place, resolved: false, notes: [note(id, text)] }]));
    }
    case "reply": {
      const [thread, id, text] = command.params;
      return inThread(thread, (one) => (one.notes.some((was) => was.id === id) ? one : { ...one, notes: [...one.notes, note(id, text)] }));
    }
    case "edit": {
      const [thread, id, text] = command.params;
      return inThread(thread, (one) => ({ ...one, notes: one.notes.map((was) => (was.id === id ? { ...was, text, edited: true as const } : was)) }));
    }
    case "drop": {
      const [thread, id] = command.params;
      if (draft.threads.find((one) => one.id === thread)?.notes[0]?.id === id) return void (draft.threads = draft.threads.filter((one) => one.id !== thread));
      return inThread(thread, (one) => ({ ...one, notes: one.notes.filter((was) => was.id !== id) }));
    }
    case "resolve":
      return inThread(command.params[0], (one) => ({ ...one, resolved: command.params[1] }));
  }
};

const typing = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest("input, textarea, [contenteditable]");
/** A menu or a popover is open, and has the keys. */
const popped = () => !!document.querySelector(`.menu:popover-open, .pop:popover-open, ${MODAL}`);
const saved = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  [link.href, link.download] = [url, name];
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
const bare = (name: string) => name.replace(/\.[^.]+$/, "");

function Images({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const self = useRef("");
  const [shows] = useState(() => optimistic(() => self.current));
  const { state, getState, commands, connection, outbox, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic: shows });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const me = people.find((person) => person.me)?.id;
  self.current = me ?? "";
  const picture = state?.picture;
  const { strokes, marks, threads } = state ?? NOTHING;
  const names = useProfiles(worker, [...threads.flatMap((thread) => thread.notes.map((note) => note.by.user)), me ?? ""]);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = (toast: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    const close = () => setToasts((all) => all.filter((one) => one.id !== id));
    setToasts((all) => [...all.filter((one) => one.text !== toast.text), { id, ...toast }]);
    setTimeout(close, toast.problem ? 8000 : 5000);
    return close;
  };
  // Their no to a question of Alto's is no problem.
  const problem = (e: unknown) => void (e instanceof CloudError && e.code === "cancelled" ? 0 : say({ text: errorText(e), problem: true }));
  /** Whether it worked. If not, the page says why. */
  const run = (work: () => Promise<unknown>): Promise<boolean> =>
    work().then(
      () => true,
      (e) => (problem(e), false),
    );
  const history = useHistory(run, () => say({ text: "Someone has changed that since", detail: "It stays as they left it." }));

  // The tool in hand, and what it has not kept yet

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
    if (to === "cut") setDraft({ cut: state!.look.cut ?? { reach: REACH, inside: true } });
  };
  useEffect(() => (leave(), history.clear()), [picture?.id]);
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

  // The picture

  const mine = useRef<{ id: string; file: File }>(undefined);
  const look = useMemo((): Look => ({ ...(state?.look ?? PLAIN), ...draft }), [state?.look, draft]);
  const { shown, working, slow, why, share } = usePainted(worker, picture, mine, strokes, look.cut, problem);
  const { size, matrix } = useMemo(() => measure(look, picture ? { w: picture.w, h: picture.h } : { w: 4, h: 3 }), [look, picture?.w, picture?.h]);
  const stage = useStage(picture ? size : undefined);
  const { frame, zoom, room } = stage;
  const unit = unitOf(size, matrix);

  // What is kept, each a step to go back

  const changeLook = async (change: Partial<Look>) => {
    const parts = Object.keys(change) as (keyof Look)[];
    const now = () => Object.fromEntries(parts.map((part) => [part, getState()!.look[part]])) as Partial<Look>;
    const before = now();
    if (JSON.stringify(before) === JSON.stringify(change)) return;
    await commands.look(change);
    const after = now();
    const still = (is: Partial<Look>) => JSON.stringify(now()) === JSON.stringify(is);
    history.did({ back: () => still(after) && commands.look(before), again: () => still(before) && commands.look(after) });
  };
  const paint = async (one: Stroke) => {
    await commands.paint([one]);
    history.did({ back: () => commands.unpaint([one.id]), again: () => commands.paint([one]) });
  };
  const unpaint = async (ids: string[]) => {
    const gone = getState()!.strokes.filter(({ id }) => ids.includes(id));
    await commands.unpaint(ids);
    history.did({ back: () => commands.paint(gone), again: () => commands.unpaint(ids) });
  };
  const mark = async (sent: Mark[]) => {
    const ids = sent.map(({ id }) => id);
    const now = () => getState()!.marks.filter(({ id }) => ids.includes(id));
    const before = now();
    await commands.mark(sent);
    const after = now();
    history.did({
      back: () => (!before.length ? commands.unmark(ids) : JSON.stringify(now()) === JSON.stringify(after) && commands.mark(before)),
      again: () => commands.mark(after),
    });
  };
  const unmark = async (ids: string[]) => {
    const gone = getState()!.marks.filter(({ id }) => ids.includes(id));
    await commands.unmark(ids);
    history.did({ back: () => commands.mark(gone), again: () => commands.unmark(ids) });
  };
  const toOriginal = async () => {
    const { look, strokes, marks } = getState()!;
    const [painted, drawn] = [strokes.map(({ id }) => id), marks.map(({ id }) => id)];
    const off = () => Promise.all([commands.look(PLAIN), painted.length && commands.unpaint(painted), drawn.length && commands.unmark(drawn)]);
    await off();
    history.did({ back: () => Promise.all([commands.look(look), painted.length && commands.paint(strokes), drawn.length && commands.mark(marks)]), again: off });
  };
  const done = () => {
    if (draft) void run(() => changeLook(draft));
    leave();
  };
  const removePicked = () => {
    if (!picked) return;
    void run(() => unmark([picked]));
    setPicked(undefined);
  };

  // A picture put here

  const [sending, setSending] = useState<{ url: string; name: string; share: number; stop: () => void }>();
  const [replacement, setReplacement] = useState<File>();
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  async function bring(given: File) {
    if (sending) return;
    const id = crypto.randomUUID();
    // What it takes the place of, as this was asked.
    const saw = getState()?.picture?.id ?? "";
    const stopping = new AbortController();
    let url: string | undefined;
    let begun = false;
    try {
      const { file, size, resized } = await takeIn(given);
      if (file.size > MAX_BYTES) throw new Error(`${given.name} is ${formatSize(file.size)}. A picture is at most ${MAX_BYTES / PART} MB.`);
      url = URL.createObjectURL(file);
      setSending({ url, name: given.name, share: 0, stop: () => stopping.abort() });
      begun = true;
      await commands.begin(id, file.name, file.type, file.size);
      await send(worker, id, file, (share) => setSending((was) => was && { ...was, share }), stopping.signal);
      mine.current = { id, file };
      await commands.finish(id, size, saw);
      if (resized) say({ text: `Made smaller, to ${size.w} × ${size.h}`, detail: "It was larger than Images works with." });
      void alto.setTitle(bare(given.name)).catch(() => {});
    } catch (e) {
      stopping.abort();
      if (begun) void commands.cancel(id).catch(() => {});
      if (!(e instanceof DOMException && e.name === "AbortError")) problem(e);
    } finally {
      setSending(undefined);
      if (url) setTimeout(URL.revokeObjectURL, 1000, url);
    }
  }
  const take = (files: Iterable<File>) => {
    if (!canEdit || sending) return;
    const { file, more, other } = pictureIn(files);
    if (!file) return void (other && problem(new Error(`${other.name} isn't a picture.`)));
    if (more > 0) say({ text: "One file is one picture, so the first was taken" });
    if (picture) setReplacement(file);
    else void bring(file);
  };
  const taking = useRef(take);
  taking.current = take;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target) || !e.clipboardData?.files.length) return;
      e.preventDefault();
      taking.current(e.clipboardData.files);
    };
    addEventListener("paste", onPaste);
    return () => removeEventListener("paste", onPaste);
  }, []);

  // The picture as a file

  const out = (wish: Wish) => fileOf(shown!.painted, look, shown!.full, wish.marks ? marks : [], wish);
  const download = async (wish: Wish) => {
    const files = await alto.files.list().catch(() => []);
    const name = files.find((one) => one.actor === worker.id)?.name ?? bare(picture!.name);
    saved(await out(wish), `${name || "Picture"}.${wish.kind === "jpeg" ? "jpg" : wish.kind}`);
  };
  const copy = async (wish: Pick<Wish, "by" | "marks">) => {
    try {
      // Handed over while it is made: Safari takes nothing that comes after a wait.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": out({ ...wish, kind: "png" }) })]);
      say({ text: "Copied", good: true });
    } catch {
      throw new Error("The browser blocked copying the picture. Download it instead.");
    }
  };

  // What a press on the picture does

  const inside = ({ x, y }: Press) => {
    const [left, top] = at(matrix, x, y);
    return left >= 0 && top >= 0 && left <= size.w && top <= size.h;
  };
  const erases = (from: Press): Hand => {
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
        void run(() => paint({ ...one, points: thinned(one.points, dot * 0.5) }));
      },
      stop: () => setStroke(undefined),
    };
  };
  const points = (from: Press): Hand | undefined => {
    if (!inside(from)) return undefined;
    const part = (to: Press): Place => ({ x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) });
    return {
      move: (to) => setPart(part(to)),
      done: (to) => {
        setPart(undefined);
        const near = Math.abs(to.client.x - from.client.x) < EDGE || Math.abs(to.client.y - from.client.y) < EDGE;
        setPlace(near ? { x: from.x, y: from.y } : part(to));
      },
      stop: () => setPart(undefined),
    };
  };
  const press = (from: Press): Hand | undefined => {
    if (tool === "erase") return erases(from);
    if (tool === "comment") return points(from);
    // That press ended the words.
    if (writing) return {};
    if (pen.hand === "text" && !inside(from)) return undefined;
    return draws({ pen, marks, picked, matrix, size, scale: frame!.scale, pick: setPicked, show: setLive, keep: (one) => void run(() => mark([one])), write: (one) => (setPicked(undefined), setWriting(one)) }, from);
  };
  const handy = canEdit && !!shown && (tool === "markup" || tool === "erase" || tool === "comment");
  const wrote = (one: Mark, text: string | undefined) => {
    setWriting(undefined);
    const was = marks.some(({ id }) => id === one.id);
    if (text === undefined || text === one.text) return;
    if (!text) return void (was && run(() => unmark([one.id])));
    void run(() => mark([{ ...one, text }]));
    setHand({ hand: "select" });
    setPicked(one.id);
  };

  // The mark that is picked, as its color and size are changed

  const chosen = marks.find(({ id }) => id === picked);
  const recolor = (color: string) => {
    setHand({ color });
    if (chosen && chosen.color !== color) void run(() => mark([{ ...chosen, color }]));
  };
  const resize = (to: number, done: boolean) => {
    const words = (chosen?.kind ?? pen.hand) === "text";
    if (!done || !chosen) setHand(words ? { letters: to } : { size: to });
    if (!chosen) return;
    const next = { ...chosen, size: to * unit };
    setLive(done ? undefined : next);
    if (done) void run(() => mark([next]));
  };
  const sizeNow = live && live.id === picked ? live.size / unit : chosen ? chosen.size / unit : pen.hand === "text" ? pen.letters : pen.size;

  // Keys

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing(e) || typing(e.target) || popped()) return;
    const command = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const does = () => {
      if (command) {
        if (!canEdit || e.altKey) return false;
        if (key === "z") return (e.shiftKey ? history.redo : history.undo)?.(), true;
        if (key === "y") return history.redo?.(), true;
        return false;
      }
      if (escapes(e)) {
        if (place) return setPlace(undefined), true;
        if (picked) return setPicked(undefined), true;
        return tool ? (leave(), true) : false;
      }
      if (key === "enter" && tool && tool !== "crop" && !(e.target as Element).closest?.("button")) return done(), true;
      if ((key === "backspace" || key === "delete") && picked) return removePicked(), true;
      if (key === "+" || key === "=") return zoom.step(1), true;
      if (key === "-") return zoom.step(-1), true;
      if (key === "0") return zoom.whole(), true;
      if (key === "1") return zoom.to(1), true;
      if (tool === "erase" && (key === "[" || key === "]")) return changeBrush({ size: Math.min(BRUSHES.most, Math.max(BRUSHES.least, Math.round(brush.size * (key === "]" ? 1.25 : 0.8)))) }), true;
      return false;
    };
    if (picture && does()) e.preventDefault();
  };
  const keyed = useRef(onKey);
  keyed.current = onKey;
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyed.current(e);
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  // For who can't open the page: agents see what it draws

  const now = useMemo(() => (state?.picture ? drawnAs(state.picture.id, state.look, state.strokes, state.marks) : ""), [state?.picture?.id, state?.look, state?.strokes, state?.marks]);
  const waits = strokes.filter(({ id }) => shown && !shown.strokes.some((one) => one.id === id));
  const still = !!shown && shown.painted.key !== "original" && !working && !draft && !waits.length && !outbox.entries.length;
  useEffect(() => {
    if (!still || !canEdit || !now || state?.drawn === now || shownInside()) return;
    // A moment later, and not all pages at once: one is enough.
    const timer = setTimeout(async () => {
      const data = await glance(shown!.painted, look, shown!.full, marks);
      await commands.drawn(now, data.slice(data.indexOf(",") + 1));
    }, 1200 + Math.random() * 1500);
    return () => clearTimeout(timer);
  }, [still, canEdit, now, state?.drawn]);

  const [assistant] = useState(() => new PictureAssistant(worker.id));
  assistant.desk = {
    picture: picture && state ? { name: picture.name, look: state.look, full: { w: picture.w, h: picture.h }, strokes, marks, threads } : undefined,
    look: shown && (() => glance(shown.painted, look, shown.full, marks)),
    does: canEdit ? { edit: changeLook, paint, unpaint, mark, unmark, comment: (where, text) => commands.comment(where, crypto.randomUUID(), text, true) } : undefined,
  };

  const touched = !!state && (JSON.stringify(state.look) !== JSON.stringify(PLAIN) || strokes.length > 0 || marks.length > 0);
  const open = threads.filter((one) => !one.resolved);
  const pinned = tool === "comment" ? (showing === "open" ? open : threads.filter((one) => one.resolved)) : !tool && pins ? open : [];
  const drawn = live && marks.some(({ id }) => id === live.id) ? marks.map((one) => (one.id === live.id ? live : one)) : marks;
  const cropping = tool === "crop" && !!shown;
  const beside = place && frame && at(matrix, place.x + (place.w ?? 0), place.y);
  const gone = shown?.painted.gone ?? 0;
  const says = () => {
    // How the two that start on the picture work, until they were used.
    if (tool === "comment") return threads.length || place ? undefined : "Press the picture to comment, or drag over a part.";
    if (tool === "erase") return strokes.length || look.cut ? undefined : "Brush over what should go. The picture closes over it.";
    if (tool !== "cut" || !look.cut) return undefined;
    if (slow) return <ShimmerText>Taking the background away</ShimmerText>;
    if (working) return undefined;
    if (gone < 0.004) return "There is no plain background to take out here. More reach may find one.";
    if (gone > 0.92) return "Nearly all of it went. Try less reach, or bring parts back with Erase.";
    return shown?.painted.plain === false ? "This background isn't plain. Erase can bring parts back." : undefined;
  };

  return (
    <div
      className="page"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = canEdit && !sending ? "copy" : "none";
        setOver(canEdit && !sending);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setOver(false);
        take(e.dataTransfer.files);
      }}
    >
      {!state && connection.degraded ? (
        <Waiting connection={connection} worker={worker} what="picture" />
      ) : !state ? (
        <div className="opening">
          <Skeleton width="min(560px, 100%)" height="min(420px, 100%)" radius={16} />
        </div>
      ) : sending && !picture ? null : !picture ? (
        <Empty canEdit={canEdit} onPick={() => picker.current?.click()} />
      ) : why ? (
        <div className="alone" role="alert">
          <p>{why}</p>
        </div>
      ) : (
        <main className="desk" hidden={cropping}>
          <Stage
            stage={stage}
            matrix={matrix}
            press={handy ? press : undefined}
            cursor={tool === "erase" ? brush.size * unit * scaleOf(matrix) * (frame?.scale ?? 1) : pen.hand === "text" && tool === "markup" ? "text" : pen.hand === "select" && tool === "markup" ? "default" : "crosshair"}
            over={place && beside && room && frame && <NewComment x={frame.left + beside[0] * frame.scale} y={frame.top + beside[1] * frame.scale} room={room} me={(me && names[me]) || {}} onSend={(text) => (setPlace(undefined), void run(() => commands.comment(place, crypto.randomUUID(), text)))} onCancel={() => setPlace(undefined)} />}
          >
            <SkeletonReveal loading={!shown} skeleton={<Skeleton width="100%" height="100%" radius={16} />}>
              {shown && frame && <Picture shown={shown} look={look} size={size} scale={frame.scale} label={picture.name} />}
            </SkeletonReveal>
            {!shown && share > 0 && picture.size > PART * 4 && <progress className="sr-only" value={share} aria-label={`Opening ${picture.name}`} />}
            {shown && frame && (
              <>
                <Marks marks={drawn} live={live && drawn === marks ? live : undefined} brush={[...waits.map((one) => ({ ...one, waits: true })), ...(stroke ? [stroke] : [])]} matrix={matrix} size={size} scale={frame.scale} picks={tool === "markup" && (pen.hand === "select" || pen.hand === "text")} picked={picked} hidden={writing?.id} />
                {writing && <Writing key={writing.id} mark={writing} matrix={matrix} scale={frame.scale} onDone={(text) => wrote(writing, text)} />}
                {part && <Part place={part} matrix={matrix} size={size} drawn />}
                {place && <Part place={place} matrix={matrix} size={size} drawn />}
                <Pins
                  threads={pinned}
                  matrix={matrix}
                  size={size}
                  names={names}
                  me={me}
                  talk={
                    canEdit
                      ? {
                          reply: (thread, text) => void run(() => commands.reply(thread, crypto.randomUUID(), text)),
                          resolve: (thread, resolved) => void run(() => commands.resolve(thread, resolved)),
                          react: (thread, note, emoji, on) => void run(() => commands.react(thread, note, emoji, on)),
                          edit: (thread, note, text) => void run(() => commands.edit(thread, note, text)),
                          drop: (thread, note) => void run(() => commands.drop(thread, note)),
                        }
                      : undefined
                  }
                />
              </>
            )}
          </Stage>
          {canEdit && shown && (
            <Dock tool={tool} note={says()} open={open.length} onPick={pick}>
              {tool === "markup" ? (
                <MarkupOptions pen={pen} mark={chosen} size={sizeNow} onPen={setHand} onColor={recolor} onSize={resize} onRemove={removePicked} onDone={leave} />
              ) : tool === "comment" ? (
                <CommentOptions showing={showing} open={open.length} resolved={threads.length - open.length} onShow={(to) => (setShowing(to), setPlace(undefined))} onDone={leave} />
              ) : tool === "cut" && look.cut ? (
                <CutOptions
                  cut={look.cut}
                  behind={look.behind}
                  was={!!state.look.cut}
                  onCut={(cut) => setDraft((was) => ({ ...was, cut }))}
                  onBehind={(behind) => setDraft((was) => ({ ...was, behind }))}
                  onKeep={() => (leave(), void run(() => changeLook({ cut: null, behind: null })))}
                  onDone={done}
                  onCancel={leave}
                />
              ) : tool === "erase" ? (
                <EraseOptions brush={brush} onBrush={changeBrush} onDone={leave} />
              ) : tool === "resize" ? (
                <ResizeOptions look={look} full={shown.full} size={size} onSize={(size) => setDraft({ size })} onDone={done} onCancel={leave} />
              ) : tool === "adjust" ? (
                <AdjustOptions shown={shown} look={look} onColor={(color) => setDraft({ color })} onDone={done} onCancel={leave} />
              ) : undefined}
            </Dock>
          )}
        </main>
      )}
      {cropping && <Crop shown={shown} look={state!.look} onProblem={problem} onCancel={leave} onDone={(change) => (leave(), void run(() => changeLook(change)))} />}
      {sending && (
        <div className="arriving" role="status">
          <figure>
            <img src={sending.url} alt="" />
          </figure>
          <div className="pill is-words">
            <span>Uploading {Math.round(sending.share * 100)}%</span>
            <IconButton icon="close" label="Cancel" onClick={sending.stop} />
          </div>
        </div>
      )}
      {over && <div className="drop" aria-hidden />}
      <FileBar
        open={
          state && {
            file: worker.id,
            canEdit,
            people,
            run,
            items: () =>
              picture ? (
                <>
                  {canEdit && (
                    <Item icon={Upload04Icon} disabled={!!sending} onSelect={() => picker.current?.click()}>
                      Replace the picture
                    </Item>
                  )}
                  <Item icon={Copy01Icon} disabled={!shown} onSelect={() => void run(() => copy({ by: 1, marks: true }))}>
                    Copy the picture
                  </Item>
                  {canEdit && (
                    <Item icon={ArrowReloadHorizontalIcon} disabled={!touched} onSelect={() => (leave(), void run(toOriginal))}>
                      Back to the original
                    </Item>
                  )}
                </>
              ) : null,
          }
        }
        left={
          picture &&
          canEdit && (
            <div className="pill">
              <IconButton icon="undo" label="Undo" shortcut="mod+z" disabled={!history.undo} onClick={history.undo} />
              <IconButton icon="redo" label="Redo" shortcut="mod+shift+z" disabled={!history.redo} onClick={history.redo} />
            </div>
          )
        }
        right={
          picture &&
          !cropping && (
            <>
              <Menu
                label="Zoom"
                width={190}
                align="end"
                trigger={
                  <button type="button" className="pill is-words zoom" aria-label={`Zoom: ${zoom.fit ? "Fit" : `${Math.round(zoom.scale * 100)}%`}`}>
                    <span>{zoom.fit ? "Fit" : `${Math.round(zoom.scale * 100)}%`}</span>
                    <Icon name="chevron-down" size={14} />
                  </button>
                }
              >
                <Item keepOpen shortcut="+" onSelect={() => zoom.step(1)}>
                  Zoom in
                </Item>
                <Item keepOpen shortcut="−" onSelect={() => zoom.step(-1)}>
                  Zoom out
                </Item>
                <Line />
                <Item checked={zoom.fit} shortcut="0" onSelect={zoom.whole}>
                  Fit
                </Item>
                <Item checked={!zoom.fit && zoom.scale === 1} shortcut="1" onSelect={() => zoom.to(1)}>
                  100%
                </Item>
                <Line />
                <Item checked={pins} onSelect={() => setPins(!pins)}>
                  Show comments
                </Item>
              </Menu>
              {shown && <Save size={size} marks={marks.length > 0} clear={(!!look.cut || strokes.some(({ kind }) => kind === "erase")) && !look.behind} onSave={(wish) => void run(() => download(wish))} onCopy={(wish) => void run(() => copy(wish))} />}
            </>
          )
        }
      />
      {state && picture && !cropping && <AskAlto assistant={assistant} {...(canEdit ? WRITES : READS)} />}
      <input
        ref={picker}
        type="file"
        accept="image/*,.heic,.heif,.avif,.svg"
        hidden
        onChange={(e) => {
          take([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
      <Confirm open={!!replacement} onOpenChange={(open) => !open && setReplacement(undefined)} title="Replace this picture?" action="Replace" onAction={() => void bring(replacement!)}>
        {replacement?.name} takes its place for everyone. What is here now is gone, with its edits, markup and comments.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((one) => one.id !== id))} />
    </div>
  );
}

const Empty = ({ canEdit, onPick }: { canEdit: boolean; onPick: () => void }) => (
  <div className="alone">
    <span className="blank" aria-hidden>
      <Icon name={Image01Icon} size={24} />
    </span>
    {canEdit ? (
      <>
        <p>Drop or paste a picture, or choose one.</p>
        <button type="button" className="solid-btn" onClick={onPick}>
          Choose a picture
        </button>
      </>
    ) : (
      <p>There is no picture here yet.</p>
    )}
  </div>
);

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Images worker={worker} />;
  return (
    <>
      <FileBar />
      <div className="alone" role="alert">
        <p>{problem}</p>
      </div>
    </>
  );
}

/** The file Alto opened the app on, or one the person picks. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Images" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Images from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open an Images file from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
