// Stickies' page: a board of sticky notes, each typed into where it is and put where the person wants it. With a host
// (signed in) the board is the person's home file, live for everyone on it: its state and commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport, and an agent's sticky shows the moment it is put up.
// Signed out it is a board in this browser, which is only a cache (Safari wipes it at every quit). Signed in, its
// stickies move into the person's own file: by themselves while that is empty and nobody else is seen to have it, else
// once they say yes (alto-ui/move-in). Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the stickies
// on the ground, the controls floating over them.
import "./styles.css";
import { Add01Icon, ColorsIcon, Delete02Icon, DragDropHorizontalIcon, StickyNote02Icon } from "@hugeicons/core-free-icons";
import { openBoard, type BoardFile, type LiveBoardFile } from "../../shared/board-file";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useLiveBoard } from "../../shared/use-live-board";
import { asSeen } from "alto-ui/as-seen";
import { AppName } from "alto-ui/app-name";
import { type Sent } from "alto-ui/begun";
import type { Thing } from "alto-ui/since";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { Confirm, Icon, IconButton, Item, Menu, Toasts, Waiting, useNarrow, type Toast } from "alto-ui/kit";
import { useSharedDraft, type Kept } from "alto-ui/shared-draft";
import { sameItems, useKept, useUnkeptNote } from "alto-ui/shared-kept";
import { MOVING, useMoveIn, type MoveIn, type MoveWords } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Statewire } from "statewire";
import { COLORS, MAX_CHARS, MAX_NOTES, SIZE, freeSpot, place, written, type Color, type Note, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";


const NAMES: Record<Color, string> = { yellow: "Yellow", pink: "Pink", blue: "Blue", green: "Green", purple: "Purple", gray: "Gray" };

/** The board's commands, as the page sends them: the file's, or this browser's own. */
type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<unknown> };
type Connection = Parameters<typeof Toasts>[0]["connection"];
/** A board in this browser has no connection to lose. */
const HERE: Connection = { reconnect: () => {}, degraded: false };

/** This page's changes the file hasn't answered yet, made in the board as the file has it: a sticky shows as it is put up, and stays where it is let go. `again`: the board may have the change already, as with a draft's queue. */
function optimistic(draft: State, command: Statewire.Command<Commands>, sent: { localMeta: unknown }, again = false) {
  if (sent.localMeta === MOVING) return;
  const [id] = command.params;
  if (command.method === "add") {
    const [, color, x, y, text = ""] = command.params;
    if (!draft.notes.some((n) => n.id === id)) draft.notes.push({ id, color, text, ...place(x, y), at: Date.now() });
    return;
  }
  if (command.method === "remove") return void (draft.notes = draft.notes.filter((n) => n.id !== id || !asSeen(n.text, command.params[1])));
  const note = draft.notes.find((n) => n.id === id);
  if (!note) return;
  if (command.method === "write") note.text = written(note, command.params[1], command.params[2], again)?.text ?? note.text;
  if (command.method === "paint") note.color = command.params[1];
  if (command.method === "move") Object.assign(note, place(command.params[1], command.params[2]));
}

/** How a draft's page sends (alto-ui/begun useQueue): each command is of one sticky, and one moved on needn't have been where it was before. */
const QUEUE = {
  apply: (draft: State, sent: Sent) => optimistic(draft, sent as unknown as Statewire.Command<Commands>, { localMeta: undefined }, true),
  parts: (sent: Sent): Sent[] => [sent],
  fewer: (sent: Sent[]): Sent[] => sent.filter(({ method, params: [id] }, i) => !(method === "move" && sent[i + 1]?.method === "move" && sent[i + 1]!.params[0] === id)),
  things: ({ notes }: State): Thing[] => notes.map(({ id, color, text, x, y }) => ({ id, color, text, x, y })),
  state: (things: Thing[]): State => ({ notes: things.map((thing) => ({ at: 0, ...thing }) as unknown as Note) }),
  touches: ({ params: [id] }: Sent): string[] => [id as string],
  words: "text",
  beside: (thing: Thing): Thing => ({ ...thing, id: crypto.randomUUID(), ...place((thing.x as number) + 24, (thing.y as number) + 24) }),
  make: (add: Thing[], change: Thing[], remove: string[], now: ReadonlyMap<string, Thing>): Sent[] => [
    ...add.map(({ id, color, x, y, text }) => ({ method: "add", params: [id, color, x, y, text] })),
    ...change.flatMap(({ id, text, color, x, y }) => [
      ...(text === undefined ? [] : [{ method: "write", params: [id, text, now.get(id)?.text] }]),
      ...(color === undefined ? [] : [{ method: "paint", params: [id, color] }]),
      ...(x === undefined && y === undefined ? [] : [{ method: "move", params: [id, x ?? now.get(id)?.x, y ?? now.get(id)?.y] }]),
    ]),
    ...remove.map((id) => ({ method: "remove", params: [id, now.get(id)?.text] })),
  ],
  past: ({ method, params: [id] }: Sent, before: Sent[]) => (method === "remove" ? before.filter((sent) => sent.params[0] !== id) : undefined),
};
/** The commands that make a board. */
const wholeOf = ({ notes }: State): Sent[] => notes.map(({ id, color, x, y, text }) => ({ method: "add", params: [id, color, x, y, text] }));

/**
 * The person's own board, live for everyone on it. `moveIn`: where this browser kept stickies (kept), to move into it
 * (movesOf). `file`: its id here, for a draft made without an account. `begun`: the file isn't made before the first change
 * to it (alto-ui/begun). `left`: what a page before this one did that the file doesn't have.
 */
function LiveBoard(board: LiveBoardFile) {
  const { worker, moveIn, begun } = board;
  const { state, getState, send, connection, note, onCloseNote, canEdit, sendMove } = useLiveBoard<State, Commands>(board, {
    transport: cloudTransport<State, Commands>,
    initialState: begun ? BLANK : undefined,
    optimistic,
    queue: QUEUE,
    whole: wholeOf,
  });
  const moved = useMoveIn(!!state, () => movesOf(moveIn, worker.id, getState as () => State, (...note) => sendMove("add", ...note)), MOVE_WORDS);
  if (!state)
    return (
      <>
        <Waiting connection={connection} worker={worker} what="stickies" />
        <Bar />
      </>
    );
  return (
    <>
      <Board state={state} send={send} canEdit={canEdit} connection={connection} note={moved.toast ?? note} onCloseNote={(id) => (onCloseNote(id), moved.close(id))} />
      <MoveQuestion question={moved.question} />
    </>
  );
}

/** What a new board has on it. */
const BLANK: State = { notes: [] };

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

/** How many stickies go before it is looked at again who can open the board. */
const STEP = 20;

/** How the stickies this browser kept under `keys` move into the file `to` (alto-ui/move-in): oldest first, each under its own id and where it was. */
function movesOf(keys: string[], to: string, board: () => State, add: (...note: Parameters<Commands["add"]>) => Promise<unknown>): MoveIn[] {
  // They are one person's, so those of one key don't make the board one in use for the next.
  const ours = new Set(keys.flatMap((key) => kept(key)?.notes.map((n) => n.id) ?? []));
  const began = !board().notes.length;
  return keys.map((key) => ({
    key,
    to,
    read: () => {
      const state = kept(key);
      return state && { parts: state.notes.map(({ id, color, x, y, text }) => ({ id, what: { color, x, y, text } })) };
    },
    empty: () => began && board().notes.every((n) => ours.has(n.id)),
    there: (id) => {
      const note = board().notes.find((n) => n.id === id);
      return note && { color: note.color, x: note.x, y: note.y, text: note.text };
    },
    next: (left) => left.slice(0, STEP),
    add: async (parts, got) => {
      for (const { id, what } of parts) {
        const { color, x, y, text } = what as Note;
        await add(id, color, x, y, text);
        got(id);
      }
    },
    copy: ({ id: of, what }, id) => {
      const note = what as Note;
      return [{ of, part: { id, what: { ...note, ...place(note.x + 16, note.y + 16) } } }];
    },
    drop: () => localStorage.removeItem(key),
  }));
}

const MOVE_WORDS: MoveWords = {
  moving: "Moving your stickies from this device…",
  parts: (n) => `${n} ${n === 1 ? "sticky" : "stickies"}`,
  file: "this board",
  elsewhere: { text: "Some stickies you made signed out may still be only on this device", detail: "To finish, open the board they were moving into in this browser." },
};

/** A board kept in this browser only, under `storage`: nobody else is on it and agents can't reach it. Every window that has it open shares it (alto-ui/shared-kept). */
function LocalBoard({ storage }: { storage: string }) {
  const [state, put, unkept] = useKept<State>(storage, boardIn, () => ({ notes: [] }));
  const { note, close, refused } = useUnkeptNote("board", unkept);
  const [send] = useState<Send>(() => {
    const change = (next: (notes: Note[]) => Note[]) => {
      if (put((s) => ({ notes: next(s.notes) }))) refused();
    };
    const edit = (id: string, to: Partial<Note>) => change((notes) => notes.map((n) => (n.id === id ? { ...n, ...to } : n)));
    return {
      add: async (id, color, x, y, text = "") => change((notes) => (notes.some((n) => n.id === id) ? notes : [...notes, { id, color, text, ...place(x, y), at: Date.now() }])),
      write: async (id, text, from) => change((notes) => notes.map((n) => (n.id === id ? { ...n, text: written(n, text, from, true)?.text ?? n.text } : n))),
      paint: async (id, color) => edit(id, { color }),
      move: async (id, x, y) => edit(id, place(x, y)),
      remove: async (id, saw) => change((notes) => notes.filter((n) => n.id !== id || !asSeen(n.text, saw))),
    };
  });
  return <Board state={state} send={send} canEdit note={note} onCloseNote={close} />;
}

/**
 * The board: its stickies, each where it was put, and the ways to put one up: New, or a double click on the ground,
 * which puts it there. On a phone they are a list, newest first: there is no room to place them. `connection`: the
 * file's, for one that is live. `note`: what the page itself has to say, with the board's own messages, and what closing
 * one does (its id).
 */
function Board({ state, send, canEdit, connection = HERE, note, onCloseNote }: { state: State; send: Send; canEdit: boolean; connection?: Connection; note?: Toast; onCloseNote?: (id: number) => void }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const shown = useMemo(() => (note ? [note, ...toasts] : toasts), [note, toasts]);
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
  /** The new sticky of each that somebody removed while words were written in it here. */
  const [instead] = useState(() => new Map<string, string>());
  /** The stickies removed here: what was still being typed on one goes with it, and isn't put on a new one. */
  const [taken] = useState(() => new Set<string>());
  const now = useRef(state);
  now.current = state;
  /** Writes on a sticky. Where it is gone, or has no room for what each of two wrote, the words written here go on a new one. */
  async function write(note: Note, text: string, from: string): Promise<Kept> {
    const other = instead.get(note.id);
    if (other) return run(send.write(other, text, from));
    if (now.current.notes.some((n) => n.id === note.id)) {
      try {
        const answer = (await send.write(note.id, text, from)) as { below?: true } | undefined;
        return answer?.below ? "below" : true;
      } catch (e) {
        // One still on its way as the connection ended is sent once it is back.
        if (carriedOut(e) === "no") return run(Promise.reject(e)).then(() => true);
        if (!["not-found", "no-room"].includes(refusedAs(e) ?? "")) return run(Promise.reject(e));
      }
    }
    const later = instead.get(note.id);
    if (later) return run(send.write(later, text, from));
    const gone = !now.current.notes.some((n) => n.id === note.id);
    if (!text || (gone && taken.has(note.id))) return true;
    const id = crypto.randomUUID();
    if (gone) instead.set(note.id, id);
    // The caret goes with the words, unless its person is somewhere else by now.
    if (document.activeElement === document.body || !gone) setFresh(id);
    const at = gone ? note : place(note.x + 24, note.y + 24);
    const kept = await run(send.add(id, note.color, at.x, at.y, text));
    if (kept) setToasts([{ id: Date.now(), text: gone ? "Someone removed that sticky while you wrote on it. Your words are on a new one." : "That sticky has no room for what each of you wrote. Yours is on a new one." }]);
    return kept;
  }
  /** A double click on the ground puts one up there, its top under the pointer. */
  function addAt(e: MouseEvent) {
    if (!canEdit || (e.target as Element).closest(".sticky, button")) return;
    const box = ground.current?.getBoundingClientRect();
    add(listed || !box ? undefined : place(e.clientX - box.left - SIZE / 2, e.clientY - box.top - 20));
  }
  /** Its words go along as they are now, with what was just typed here: written on by somebody else since, it stays. */
  const remove = ({ id }: Note) => {
    taken.add(id);
    void run(send.remove(id, now.current.notes.find((n) => n.id === id)?.text)).then((went) => went || taken.delete(id));
  };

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
              onWrite={(text, from) => write(note, text, from)}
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
      <Toasts connection={connection} canEdit={canEdit} toasts={shown} onClose={(id) => (onCloseNote?.(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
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
  onWrite: (text: string, from: string) => Promise<Kept>;
  onPaint: (color: Color) => void;
  onMove: (x: number, y: number) => Promise<boolean>;
  onRemove: () => void;
}) {
  const draft = useSharedDraft(note.text, onWrite);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    box.current?.focus();
    box.current?.setSelectionRange(box.current.value.length, box.current.value.length);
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

function Page(shown: BoardFile) {
  if ("worker" in shown) return <LiveBoard {...shown} />;
  if ("local" in shown) return <LocalBoard key={shown.local} storage={shown.local} />;
  return (
    <>
      <div className="alone" role="alert">
        <p>{shown.problem}</p>
      </div>
      <Bar />
    </>
  );
}

async function start(): Promise<BoardFile> {
  return (await openBoard("Stickies", {
    localKey,
    hasKept: (id) => !!kept(localKey(id)),
    moveIn: () => Object.keys(localStorage).filter((key) => key === LOCAL_KEY || key.startsWith(`${LOCAL_KEY}:`)),
  })) ?? { problem: "Open Stickies from Alto's Home." };
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
