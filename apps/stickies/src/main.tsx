// Stickies' page: a board of sticky notes, each typed into where it is and put where the person wants it. With a host
// (signed in) the board is the person's home file, live for everyone on it: its state and commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport, and an agent's sticky shows the moment it is put up.
// Signed out it is a board in this browser, which is only a cache (Safari wipes it at every quit): its stickies move
// into the file the first time the person's own opens here. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md): the stickies on the ground, the controls floating over them.
import "./styles.css";
import { Add01Icon, ColorsIcon, Delete02Icon, DragDropHorizontalIcon, StickyNote02Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AppName } from "alto-ui/app-name";
import { Confirm, Icon, IconButton, Item, Menu, Toasts, Waiting, useDraft, useNarrow, type Toast } from "alto-ui/kit";
import { sameItems, useKept } from "alto-ui/shared-kept";
import { useCanWrite } from "alto-ui/live";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import { COLORS, MAX_CHARS, MAX_NOTES, SIZE, freeSpot, place, type Color, type Note, type State } from "../backend/src/board";
import type { Commands } from "../backend/src/host";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

const NAMES: Record<Color, string> = { yellow: "Yellow", pink: "Pink", blue: "Blue", green: "Green", purple: "Purple", gray: "Gray" };

/** The board's commands, as the page sends them: the file's, or this browser's own. */
type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };
type Connection = Parameters<typeof Toasts>[0]["connection"];
/** A board in this browser has no connection to lose. */
const HERE: Connection = { reconnect: () => {}, degraded: false };

/** This page's changes the file hasn't answered yet, made in the board as the file has it: a sticky shows as it is put up, and stays where it is let go. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const [id] = command.params;
  if (command.method === "add") {
    const [, color, x, y, text = ""] = command.params;
    if (!draft.notes.some((n) => n.id === id)) draft.notes.push({ id, color, text, ...place(x, y), at: Date.now() });
    return;
  }
  if (command.method === "remove") return void (draft.notes = draft.notes.filter((n) => n.id !== id));
  const note = draft.notes.find((n) => n.id === id);
  if (!note) return;
  if (command.method === "write") note.text = command.params[1];
  if (command.method === "paint") note.color = command.params[1];
  if (command.method === "move") Object.assign(note, place(command.params[1], command.params[2]));
}

/** The person's own board, live for everyone on it. `moveIn`: where this browser kept stickies (kept), to move into it. */
function LiveBoard({ worker, moveIn }: { worker: LiveWorker; moveIn: string[] }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const moving = useRef(false);
  useEffect(() => {
    if (!state || moving.current || !moveIn.length) return;
    moving.current = true;
    void moveKept(moveIn, commands).catch((e: unknown) => console.error("[stickies] this browser's stickies didn't all move into the board; they stay here, and move on the next open:", e));
  }, [state, commands, moveIn]);
  if (!state)
    return (
      <>
        <Waiting connection={connection} worker={worker} what="stickies" />
        <Bar />
      </>
    );
  return <Board state={state} send={commands} canEdit={canEdit} connection={connection} />;
}

/** Where this browser keeps a board: the one made signed out, or a file's while it is on this device. */
const LOCAL_KEY = "stickies";
const localKey = (file?: string) => (file ? `${LOCAL_KEY}:${file}` : LOCAL_KEY);

/** The stickies in a kept text, with those that are as they were in `was` the same ones; undefined when it holds none. */
function boardIn(text: string, was?: State): State | undefined {
  try {
    const state = JSON.parse(text) as State;
    if (Array.isArray(state.notes)) return { notes: sameItems(state.notes, was?.notes) };
  } catch {
    // Nothing kept there.
  }
  return undefined;
}
const kept = (key: string) => boardIn(localStorage.getItem(key) ?? "");

/**
 * Moves the stickies this browser kept into the file, oldest first, each under its own id and where it was: one the
 * file has already (a move cut short, run again) adds nothing. A board leaves this browser once all of it is in the file.
 */
async function moveKept(keys: string[], send: Send) {
  for (const key of keys) {
    for (const note of kept(key)?.notes ?? []) await send.add(note.id, note.color, note.x, note.y, note.text);
    localStorage.removeItem(key);
  }
}

/** A board kept in this browser only, under `storage`: nobody else is on it and agents can't reach it. Every window that has it open shares it (alto-ui/shared-kept). */
function LocalBoard({ storage }: { storage: string }) {
  const [state, put] = useKept<State>(storage, boardIn, () => ({ notes: [] }));
  const [send] = useState<Send>(() => {
    const change = (next: (notes: Note[]) => Note[]) => {
      if (!put((s) => ({ notes: next(s.notes) }))) throw new Error("This browser has no room left for it: it stays only while this page is open. Sign in to keep it.");
    };
    const edit = (id: string, to: Partial<Note>) => change((notes) => notes.map((n) => (n.id === id ? { ...n, ...to } : n)));
    return {
      add: async (id, color, x, y, text = "") => change((notes) => (notes.some((n) => n.id === id) ? notes : [...notes, { id, color, text, ...place(x, y), at: Date.now() }])),
      write: async (id, text) => edit(id, { text }),
      paint: async (id, color) => edit(id, { color }),
      move: async (id, x, y) => edit(id, place(x, y)),
      remove: async (id) => change((notes) => notes.filter((n) => n.id !== id)),
    };
  });
  return <Board state={state} send={send} canEdit />;
}

/**
 * The board: its stickies, each where it was put, and the ways to put one up: New, or a double click on the ground,
 * which puts it there. On a phone they are a list, newest first: there is no room to place them. `connection`: the
 * file's, for one that is live.
 */
function Board({ state, send, canEdit, connection = HERE }: { state: State; send: Send; canEdit: boolean; connection?: Connection }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [removing, setRemoving] = useState<Note>();
  /** The sticky just put up here, which takes the caret; and the color the next one has, the last one picked. */
  const [fresh, setFresh] = useState<string>();
  const [color, setColor] = useState<Color>(() => state.notes.at(-1)?.color ?? "yellow");
  const listed = useNarrow();
  const ground = useRef<HTMLUListElement>(null);

  /** Whether it worked; what went wrong is said. */
  const run = (work: Promise<unknown>) =>
    work.then(
      () => true,
      (e: unknown) => {
        setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
        return false;
      },
    );

  /** Puts one up at `at`, or with none at the first free place. */
  function add(at = freeSpot(state.notes)) {
    if (state.notes.length >= MAX_NOTES) return setToasts([{ id: Date.now(), text: `A board keeps at most ${MAX_NOTES} stickies. Remove some first.`, problem: true }]);
    const id = crypto.randomUUID();
    setFresh(id);
    void run(send.add(id, color, at.x, at.y));
  }
  /** A double click on the ground puts one up there, its top under the pointer. */
  function addAt(e: MouseEvent) {
    if (!canEdit || (e.target as Element).closest(".sticky, button")) return;
    const box = ground.current?.getBoundingClientRect();
    add(listed || !box ? undefined : place(e.clientX - box.left - SIZE / 2, e.clientY - box.top - 20));
  }
  const remove = (note: Note) => void run(send.remove(note.id));

  // Room past the last sticky each way, so one can be put beyond it.
  const far = state.notes.reduce((to, n) => ({ x: Math.max(to.x, n.x), y: Math.max(to.y, n.y) }), { x: 0, y: 0 });
  return (
    <>
      <main className="page" onDoubleClick={addAt}>
        <ul ref={ground} className={listed ? "board is-list" : "board"} aria-label="Stickies" style={listed ? undefined : { minWidth: far.x + SIZE + 16, minHeight: far.y + SIZE + 96 }}>
          {(listed ? [...state.notes].reverse() : state.notes).map((note) => (
            <Sticky
              key={note.id}
              note={note}
              canEdit={canEdit}
              placed={!listed}
              focus={note.id === fresh}
              onWrite={(text) => run(send.write(note.id, text))}
              onPaint={(next) => {
                setColor(next);
                void run(send.paint(note.id, next));
              }}
              onMove={(x, y) => run(send.move(note.id, x, y))}
              // A blank one has nothing to lose.
              onRemove={() => (note.text.trim() ? setRemoving(note) : remove(note))}
            />
          ))}
        </ul>
        {!state.notes.length && (
          <div className="alone board-empty">
            <p>{canEdit ? "No stickies yet. Double-click anywhere to put one up." : "No stickies yet."}</p>
            {canEdit && (
              <button type="button" className="outline-btn" onClick={() => add()}>
                New sticky
              </button>
            )}
          </div>
        )}
      </main>
      {/* After the board, which scrolls under it: the bar is over what comes before it. */}
      <Bar viewOnly={!canEdit} onAdd={canEdit ? () => add() : undefined} />
      <Confirm open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)} title="Remove this sticky?" action="Remove" onAction={() => remove(removing!)}>
        It's gone for everyone on the board.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/**
 * One sticky: its words, typed into where it is; at its head a handle that moves it, by a drag or the arrow keys; and
 * at its foot its color and Remove. The handle and the foot show under the pointer or the caret. `placed`: it stands
 * where it was put, and can be moved; in a list it does neither.
 */
function Sticky({ note, canEdit, placed, focus, onWrite, onPaint, onMove, onRemove }: {
  note: Note;
  canEdit: boolean;
  placed: boolean;
  focus: boolean;
  onWrite: (text: string) => Promise<boolean>;
  onPaint: (color: Color) => void;
  onMove: (x: number, y: number) => Promise<boolean>;
  onRemove: () => void;
}) {
  const draft = useDraft(note.text, onWrite);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);
  /** Where it is while it is in hand, and after until the board has it there. */
  const [held, setHeld] = useState<{ x: number; y: number; dragging: boolean }>();
  useEffect(() => {
    if (held && !held.dragging && held.x === note.x && held.y === note.y) setHeld(undefined);
  }, [held, note.x, note.y]);
  const at = held ?? note;

  /** Lets it go at `to`: it stays there, unless the board refuses. */
  const drop = (to: { x: number; y: number }) => {
    if (to.x === note.x && to.y === note.y) return setHeld(undefined);
    setHeld({ ...to, dragging: false });
    void onMove(to.x, to.y).then((moved) => !moved && setHeld(undefined));
  };
  function grab(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const from = { px: e.clientX, py: e.clientY, x: at.x, y: at.y };
    let to = { x: from.x, y: from.y };
    const move = (ev: globalThis.PointerEvent) => {
      to = place(from.x + ev.clientX - from.px, from.y + ev.clientY - from.py);
      setHeld({ ...to, dragging: true });
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      drop(to);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
  /** The arrow keys move it a step, a long one with Shift. */
  function nudge(e: KeyboardEvent) {
    const step = e.shiftKey ? 64 : 16;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!by) return;
    e.preventDefault();
    drop(place(at.x + by[0]!, at.y + by[1]!));
  }

  return (
    <li className={held?.dragging ? "sticky is-held" : "sticky"} data-color={note.color} style={placed ? { left: at.x, top: at.y } : undefined}>
      {canEdit && placed && (
        <button type="button" className="sticky-handle" aria-label="Move" onPointerDown={grab} onKeyDown={nudge}>
          <Icon name={DragDropHorizontalIcon} />
        </button>
      )}
      <textarea ref={box} aria-label="Sticky" placeholder={canEdit ? "Write something" : ""} maxLength={MAX_CHARS} readOnly={!canEdit} {...draft} />
      {canEdit && (
        <div className="pill sticky-tools">
          <Menu label="Color" align="end" side="top" width={160} trigger={<IconButton icon={ColorsIcon} label="Color" />}>
            {COLORS.map((c) => (
              <Item key={c} media={<span className="sticky-dot" data-color={c} />} checked={c === note.color} onSelect={() => onPaint(c)}>
                {NAMES[c]}
              </Item>
            ))}
          </Menu>
          <IconButton icon={Delete02Icon} label="Remove" onClick={onRemove} />
        </div>
      )}
    </li>
  );
}

function Bar({ viewOnly, onAdd }: { viewOnly?: boolean; onAdd?: () => void }) {
  return (
    <header className="bar">
      <div className="bar-side">
        <h1 className="pill is-words">
          <Icon name={StickyNote02Icon} />
          <span><AppName /></span>
        </h1>
        {onAdd && (
          <div className="pill">
            <IconButton icon={Add01Icon} label="New sticky" onClick={onAdd} />
          </div>
        )}
      </div>
      <div className="bar-side">
        {viewOnly && (
          <p className="pill is-words">
            <span>View only</span>
          </p>
        )}
      </div>
    </header>
  );
}

type Shown = { worker?: LiveWorker; local?: string; problem?: string; moveIn?: string[] };

function Page({ worker, local, problem, moveIn = [] }: Shown) {
  if (worker) return <LiveBoard worker={worker} moveIn={moveIn} />;
  if (local) return <LocalBoard key={local} storage={local} />;
  return (
    <>
      <div className="alone" role="alert">
        <p>{problem}</p>
      </div>
      <Bar />
    </>
  );
}

/**
 * The file Alto opened the app on, or the person's home file; signed out with no file, a board kept in this browser. Alto moves a
 * file on this device to the person's host as soon as one takes it (the manifest's alto.movesIn), and what this
 * browser kept for it moves into the file then.
 */
async function start(): Promise<Shown> {
  const signedOut = (e: unknown) => e instanceof CloudError && e.code === "signed-out";
  let id: string | undefined;
  const moveIn: string[] = [];
  try {
    const file = await alto.liveFile();
    // A file on this device has no LiveWorker behind it yet: its board stays in this browser until it does.
    if (file && !file.actor) return { local: localKey(file.id) };
    id = file?.actor ?? (await alto.files.open({ kind: "Stickies" }))?.ids[0];
    if (file) moveIn.push(localKey(file.id));
  } catch (e) {
    if (signedOut(e)) return { local: localKey() };
    return { problem: `Open Stickies from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open Stickies from Alto's Home." };
  try {
    const worker = await alto.liveWorkers.open(id);
    // Every board this browser kept (made signed out, with no file or on a file on this device) goes into the
    // person's own board, never one shared with them: a person has one board.
    if (worker.roles.includes("owner")) moveIn.push(...Object.keys(localStorage).filter((key) => key === LOCAL_KEY || key.startsWith(`${LOCAL_KEY}:`)));
    return { worker, moveIn: [...new Set(moveIn)] };
  } catch (e) {
    // Signed out too: a board kept here in its place would pass for the file. In a tab Alto says so over the page, with
    // Sign in.
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
