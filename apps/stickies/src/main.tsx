// Stickies' page: a board of sticky notes, each typed into where it is and put where the person wants it. With a host
// (signed in) the board is the person's home file, live for everyone on it: its state and commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport, and an agent's sticky shows the moment it is put up.
// Signed out it is a board in this browser, which is only a cache (Safari wipes it at every quit). Signed in, its
// stickies move into the person's own file: by themselves while that is empty and nobody else is seen to have it, else
// once they say yes (alto-ui/move-in). Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the stickies
// on the ground, the controls floating over them.
import "./styles.css";
import { Add01Icon, StickyNote02Icon } from "@hugeicons/core-free-icons";
import { dropDeleted, openBoard, type BoardFile, type LiveBoardFile } from "../../shared/board-file";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useLiveBoard } from "../../shared/use-live-board";
import { AppName } from "alto-ui/app-name";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { Bar, Confirm, Icon, IconButton, Toasts, Waiting, useNarrow, type Connection, type Toast } from "alto-ui/kit";
import type { Kept } from "alto-ui/shared-draft";
import { useKept, useUnkeptNote } from "alto-ui/shared-kept";
import { useMoveIn } from "alto-ui/move-in";
import { MoveQuestion } from "alto-ui/move-question";
import { useMemo, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { MAX_CHARS, MAX_NOTES, SIZE, freeSpot, place, type Color, type Note, type State } from "../shared/board";
import type { Commands } from "../backend/src/host";
import { Sticky } from "./sticky";
import { BLANK, MOVE_WORDS, QUEUE, boardIn, kept, localSend, movesOf, optimistic, wholeOf, type Send } from "./sync";

dropDeleted("stickies");

const MOST = MAX_CHARS.toLocaleString("en-US");
/** A board in this browser has no connection to lose. */
const HERE: Connection = { reconnect: () => {}, degraded: false };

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
        <AppBar />
      </>
    );
  return (
    <>
      <Board state={state} send={send} canEdit={canEdit} connection={connection} note={moved.toast ?? note} onCloseNote={(id) => (onCloseNote(id), moved.close(id))} />
      <MoveQuestion question={moved.question} />
    </>
  );
}

/** A board kept in this browser only, under `storage`: nobody else is on it and agents can't reach it. Every window that has it open shares it (alto-ui/shared-kept). */
function LocalBoard({ storage }: { storage: string }) {
  const [state, put, unkept] = useKept<State>(storage, boardIn, () => ({ notes: [] }));
  const { note, close, refused } = useUnkeptNote("board", unkept);
  const [send] = useState<Send>(() => localSend(put, refused));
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
              onFull={(pasted) => setToasts([{ id: 1, text: pasted ? `That doesn't fit: a sticky holds ${MOST} characters, so nothing was pasted. A Canvas board has more room.` : `This sticky has the ${MOST} characters it can hold. Write the rest on a new one.`, problem: true }])}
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
            <p>No stickies yet.{canEdit && <span className="by-mouse"> Double-click anywhere to put one up.</span>}</p>
            {canEdit && (
              <button type="button" className="outline-btn" onClick={() => add()}>
                New sticky
              </button>
            )}
          </div>
        )}
      </main>
      {/* After the board, which scrolls under it: the bar is over what comes before it. */}
      <AppBar viewOnly={!canEdit} onAdd={canEdit ? () => add() : undefined} />
      <Confirm open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)} title="Remove this sticky?" action="Remove" onAction={() => remove(removing!)}>
        It's gone for everyone on the board.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={shown} onClose={(id) => (onCloseNote?.(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
    </>
  );
}

function AppBar({ viewOnly, onAdd }: { viewOnly?: boolean; onAdd?: () => void }) {
  return (
    <Bar
      left={
        <>
          <h1 className="pill is-words">
            <Icon name={StickyNote02Icon} />
            <span><AppName /></span>
          </h1>
          {onAdd && (
            <div className="pill">
              <IconButton icon={Add01Icon} label="New sticky" onClick={onAdd} />
            </div>
          )}
        </>
      }
      right={
        <>
          {viewOnly && (
            <p className="pill is-words">
              <span>View only</span>
            </p>
          )}
        </>
      }
    />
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
      <AppBar />
    </>
  );
}

async function start(): Promise<BoardFile> {
  return (await openBoard("Stickies", {
    storageKey: "stickies",
    hasKept: (key) => !!kept(key),
    moveIn: (prefix) => Object.keys(localStorage).filter((key) => key === prefix || key.startsWith(`${prefix}:`)),
  })) ?? { problem: "Open Stickies from Alto's Home." };
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
