// Baseline's page: the file's notes, live for everyone on the file. The state and the commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport; an agent's note shows the moment it is added. Nothing
// is kept here. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): a wall of cards to write in, and
// one place to add another, floating over them, with Ask Alto (assistant.ts) in the corner.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { AskAlto } from "alto-ui/ask-alto";
import { canDictate, dictate } from "alto-ui/dictate";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { useHere, useProfiles } from "alto-ui/here";
import { AskBar, Confirm, Skeleton, SkeletonReveal, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { lay } from "alto-ui/lay";
import { useCanWrite } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { sameNote, type Saw } from "../shared/saw";
import { place } from "../shared/order";
import { NotesAssistant } from "./assistant";
import { Bar } from "./bar";
import { useMoves } from "./moves";
import { offerNotes, type Desk } from "./offer";
import { filesOf, NoteCard, PictureButton, small, type Note, type Pick } from "./note";

/** What Ask Alto says it is for, over a few things to ask first: for who can write here, and for who only reads. */
const WRITES = { about: "Ask about your notes, or say what to write.", placeholder: "Ask, or say what to write", starts: ["What should I do first?", "Sum up my notes", "Write a packing list for a weekend"] };
const READS = { about: "Ask about these notes.", placeholder: "Ask about these notes", starts: ["What should happen first?", "Sum up these notes"] };

/** A moved note is where it was let go at once, before the file answers, and a changed one says what was typed. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "move") draft.notes = place(draft.notes, ...command.params);
  if (command.method === "remove") draft.notes = draft.notes.filter((n) => n.id !== command.params[0] || !sameNote(n, command.params[1]));
  if (command.method !== "change") return;
  const [id, text, from] = command.params;
  const note = draft.notes.find((n) => n.id === id);
  if (note) note.text = typeof from === "string" ? lay(from, text, note.text).text : text;
}

function Notes({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, getState, commands, connection, outbox, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const once = useOnce(outbox);
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const names = useProfiles(worker, (state?.notes ?? []).flatMap((note) => note.by?.user ?? []));
  const me = people.find((person) => person.me)?.id;
  const [assistant] = useState(() => new NotesAssistant(worker.id));
  assistant.desk = { notes: state?.notes ?? [], commands: canEdit ? commands : undefined };
  const desk = useRef<Desk>(assistant.desk);
  desk.current = assistant.desk;
  const here = !!state;
  useEffect(() => (here ? offerNotes(() => desk.current, canEdit) : undefined), [here, canEdit]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [removing, setRemoving] = useState<Note>();

  /** A note as the page has it now, with what was written on it here a moment ago. */
  const now = (note: Note) => getState()?.notes.find((n) => n.id === note.id) ?? note;
  /**
   * The picture each note has once the one put there here a moment ago is answered, taken or not: what is done next to the
   * note is over that one. It isn't done where that one was refused as somebody else's stays, or may still go through.
   */
  const putting = useRef(new Map<number, Promise<Saw["picture"]>>()).current;
  const putPicture = (note: Note, pick: Pick | null) =>
    run(async () => {
      const before = putting.get(note.id);
      let shown: Saw["picture"] = now(note).picture ?? null;
      const sent = (async () => {
        if (before) shown = await before;
        const data = pick && (await small(pick));
        return (await commands.picture(note.id, data, { picture: shown })).picture;
      })();
      const after = sent.catch((e: unknown) => {
        if (refusedAs(e) === "changed" || carriedOut(e)) throw e;
        return shown;
      });
      // With nothing done next, nobody waits for it.
      after.catch(() => {});
      putting.set(note.id, after);
      await sent.finally(() => putting.get(note.id) === after && putting.delete(note.id));
    });
  const remove = (note: Note) =>
    run(async () => {
      const [before, { text, picture = null }] = [putting.get(note.id), now(note)];
      await commands.remove(note.id, { text, picture: before ? await before : picture });
    });

  /** Whether it worked. If not, the page says why. */
  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setToasts([]);
    try {
      await work();
      return true;
    } catch (e) {
      // Their no to a question of Alto's is no problem.
      if (!(e instanceof CloudError && e.code === "cancelled")) setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
      return false;
    }
  }

  /** A note that is spoken: its words come into the field, to look at before they are added. */
  const [hearing, setHearing] = useState<ReturnType<typeof dictate>>();
  const speak = (into: HTMLTextAreaElement, write: (text: string) => void) => {
    const ended = (why?: string) => {
      setHearing(undefined);
      if (why) setToasts([{ id: Date.now(), text: why, problem: true }]);
    };
    setHearing(dictate({ into, write, ended, mayRestart: () => true }));
  };

  /** The picks on their way. */
  const sending = useRef(new Set<string>()).current;
  /**
   * A new note for each picture of a pick, with nothing said on it yet: what one alone says is written next. The same pick
   * again after it failed is sent whole under the same ids, so what the file has of it already isn't added twice.
   */
  const addPictures = (picks: Pick[]) =>
    void run(async () => {
      const pictures = await Promise.all(picks.map(small));
      let key = `pictures:${pictures.join()}`;
      // Picked again while the first is still on its way, it is meant twice.
      while (sending.has(key)) key += "+";
      sending.add(key);
      const last = await once(key, async (id) => {
        let note: { id: number } | undefined;
        for (const [i, picture] of pictures.entries()) note = await commands.add("", `${id}/${i}`, picture);
        return note;
      }).finally(() => sending.delete(key));
      if (picks.length === 1) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-id="${last!.id}"] > textarea`)?.focus());
    });

  const moves = useMoves(state?.notes ?? [], (id, under) => void run(() => commands.move(id, under)));

  return (
    <>
      {!state && connection.degraded ? (
        <Waiting connection={connection} worker={worker} what="notes" />
      ) : (
        <SkeletonReveal loading={!state} skeleton={<NotesWait />}>
          {state && (
            <main className="page" onPaste={(e) => canEdit && addPictures(filesOf(e))} onDragOver={(e) => canEdit && e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={(e) => canEdit && addPictures(filesOf(e))}>
              <ul className="wall" ref={moves.wall}>
                {[...state.notes].reverse().map((note) => (
                  <NoteCard
                    key={note.id}
                    note={note}
                    by={note.by && { ...names[note.by.user], agent: note.by.agent, me: note.by.user === me }}
                    canEdit={canEdit}
                    onChange={async (text, from) => {
                      let below: true | undefined;
                      const kept = await run(async () => void (below = (await commands.change(note.id, text, from)).below));
                      return kept && below ? "below" : kept;
                    }}
                    onPicture={(pick) => void putPicture(note, pick)}
                    onLook={async () => (await commands.look(note.id)).data}
                    onRemove={() => setRemoving(note)}
                    moves={moves}
                  />
                ))}
              </ul>
              <div className="add" data-empty={!state.notes.length || undefined}>
                {!state.notes.length && <h2>{canEdit ? "What's on your mind?" : "No notes yet"}</h2>}
                {canEdit && (
                  <AskBar
                    label="Write a note"
                    action="Add"
                    add={<PictureButton label="Add a picture" multiple onPick={addPictures} />}
                    onSpeak={canDictate ? speak : undefined}
                    hearing={hearing}
                    onSend={(text) => run(() => once("add", (id) => commands.add(text, id)))}
                  />
                )}
              </div>
            </main>
          )}
        </SkeletonReveal>
      )}
      <Bar open={state && { file: worker.id, text: () => [...state.notes].reverse().map((note) => note.text).join("\n\n"), canEdit, people, run, onCopied: () => setToasts([{ id: Date.now(), text: "Copied", good: true }]) }} />
      {state && <AskAlto assistant={assistant} {...(canEdit ? WRITES : READS)} />}
      <Confirm open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)} title="Remove this note?" action="Remove" onAction={() => void remove(removing!)}>
        It's gone for everyone on the file.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/** The notes' shape while they are on their way. */
const NotesWait = () => (
  <div className="page">
    <ul className="wall">
      {[64, 82, 48].map((width) => (
        <li key={width} className="note is-waiting">
          <Skeleton width={`${width}%`} />
          <Skeleton width="36%" />
        </li>
      ))}
    </ul>
  </div>
);

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Notes worker={worker} />;
  return (
    <>
      <Bar />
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
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Baseline" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Baseline from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Baseline file from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
