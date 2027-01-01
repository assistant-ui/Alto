// Baseline's page: the file's notes, live for everyone on the file. The state and the commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport; an agent's note shows the moment it is added. Nothing
// is kept here but what the file hasn't answered: a change made without a connection stays in this browser for a day and is
// sent when the same person opens the file again (unstable_keepUnsent), and the next note as it is typed (draft.ts). Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): a wall of cards to write in, and
// one place to add another, floating over them, with Ask Alto (assistant.ts) in the corner.
import "./styles.css";
import { CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { CheckListIcon, File01Icon, Idea01Icon, Luggage01Icon, PencilEdit02Icon, TextCheckIcon } from "@hugeicons/core-free-icons";
import { AskAlto, PANEL, type Suggested } from "alto-ui/ask-alto";
import { isBusy, useAssistant, type Given } from "alto-ui/assistant";
import { useAssistantLook } from "alto-ui/assistant-look";
import { canDictate, dictate } from "alto-ui/dictate";
import { carriedOut, errorText, refusedAs } from "alto-ui/error-text";
import { Flag } from "alto-ui/flag";
import { lastAnswer } from "alto-ui/last-answer";
import { useHere, useProfiles } from "alto-ui/here";
import { AskBar, Confirm, Skeleton, SkeletonReveal, Toasts, useNarrow, Waiting, type Toast } from "alto-ui/kit";
import { lay, type Kept } from "alto-ui/lay";
import { useCanWrite } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useRemovedWords } from "alto-ui/removed-words";
import { mayRestart, onRestart } from "alto-ui/restart";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import { firstWithDial } from "../../../packages/sdk/src/statewire/statewire-socket.ts";
import { openAppFile } from "../../shared/open-file";
import { notKept, useKeepUnsent } from "../../shared/use-keep-unsent";
import type { Commands, State } from "../backend/src/host";
import { sameNote, type Saw } from "../shared/saw";
import { place } from "../shared/order";
import { NotesAssistant, takenBack, type Desk, type Wrote } from "./assistant";
import { Bar } from "./bar";
import { useDraft } from "./draft";
import { useMoves } from "./moves";
import { offerNotes } from "./offer";
import { filesOf, NoteCard, PictureButton, small, type Note, type Pick } from "./note";

// The file's notes come as its socket opens: one trip to the file less on every opening. What goes with the dial is
// Statewire's versions and this page's context, which is a tab's random id alone (alto-ui/here).
firstWithDial.on = true;

/** What the chat's Suggestions button offers to ask, by what is on the wall. */
const SUGGESTED = {
  read: [
    { icon: File01Icon, label: "Summarize these notes" },
    { icon: CheckListIcon, label: "Find what to do next" },
  ],
  blank: [
    { icon: Idea01Icon, label: "Write down ideas for…", begins: "Write down ideas for " },
    { icon: CheckListIcon, label: "Plan my day" },
    { icon: Luggage01Icon, label: "Start a packing list" },
  ],
  written: [
    { icon: File01Icon, label: "Summarize these notes" },
    { icon: CheckListIcon, label: "Find what to do next" },
    { icon: TextCheckIcon, label: "Fix the spelling and grammar" },
    { icon: Idea01Icon, label: "Add more ideas like these" },
    { icon: PencilEdit02Icon, label: "Write a note about…", begins: "Write a note about " },
  ],
} satisfies Record<string, Suggested[]>;

/** The widest the chat's panel is made. */
const MOST = 480;

/** Note errors use negative ids and other actions use timestamps, leaving zero for Copy as text. */
const COPIED = 0;

/** The field the person is in, if any, with what it says and where the caret is. */
function field() {
  const el = document.activeElement as HTMLTextAreaElement | null;
  return el?.matches("textarea, input") ? { el, at: `${el.value} ${el.selectionStart} ${el.selectionEnd}` } : undefined;
}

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
  const kept = useKeepUnsent<Commands>(worker, ({ method, params }, answer): Record<string, string> => (answer ? {} : method === "change" ? { [params[0]]: params[1] } : method === "add" ? { [params[0]]: params[0] } : {}));
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const [toasts, setToasts] = useState<Toast[]>([]);
  const onCopied = () =>
    setToasts((all) => [
      ...all.filter((t) => t.id !== COPIED),
      { id: COPIED, text: "Copied", good: true },
    ]);
  // A note saving changes the list. Only another copy starts the wait over.
  const copied = toasts.find((t) => t.id === COPIED);
  useEffect(() => {
    if (!copied) return;
    const done = setTimeout(() => setToasts((all) => all.filter((t) => t !== copied)), 1500);
    return () => clearTimeout(done);
  }, [copied]);
  const { state, getState, commands, invoke, connection, outbox, setContext } = useStatewire<State | undefined, Commands>({
    transport,
    optimistic,
    // What a page sent while disconnected is sent by the next one. A change says what it began with, so both stay.
    ...kept.keeps,
  });
  const once = useOnce(outbox);
  const removed = useRemovedWords<Note>("note", {
    change: commands.change,
    add: async (_, text, key) => {
      const { id } = await commands.add(text, key);
      // The caret goes with the words, unless its person is somewhere else by now.
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLTextAreaElement>(`[data-id="${id}"] > textarea`);
        if (!field || document.activeElement !== document.body) return;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      });
      return id;
    },
  });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const names = useProfiles(worker, (state?.notes ?? []).flatMap((note) => note.by?.user ?? []));
  const me = people.find((person) => person.me)?.id;
  const [assistant] = useState(() => new NotesAssistant(worker.id));
  assistant.desk = { notes: state?.notes ?? [], commands: canEdit ? notKept<typeof commands>(invoke) : undefined };
  // Its chat, whole: a panel where there is room for one, what to ask it, and the person picks which changes it asks about.
  const narrow = useNarrow();
  const width = Math.min(useAssistantLook().wide ?? PANEL, MOST);
  const asks = !canEdit ? "read" : state?.notes.length ? "written" : "blank";
  const more = useMemo(() => ({ panel: narrow ? undefined : { width, most: MOST }, changes: canEdit, suggested: SUGGESTED[asks] }), [narrow, width, canEdit, asks]);
  const desk = useRef<Desk>(assistant.desk);
  desk.current = assistant.desk;
  const here = !!state;
  const offer = useRef<ReturnType<typeof offerNotes>>(undefined);
  useEffect(() => {
    if (!here) return;
    const one = (offer.current = offerNotes(() => desk.current, canEdit, (...made) => assistant.onChanged?.(...made)));
    return () => ((offer.current = undefined), one.stop());
  }, [here, canEdit, assistant]);
  /** The note Remove asks about, as it is while it asks: what somebody else changes meanwhile doesn't go with it. */
  const [removing, setRemoving] = useState<{ id: number; text: string; picture: Saw["picture"] | Promise<Saw["picture"]> }>();
  /** What the assistant wrote that the person hasn't seen to: each of its changes, in the order it made them. */
  const [flags, setFlags] = useState<readonly Wrote[]>([]);
  assistant.onChanged = (wrote, read) => setFlags((all) => (read ? all.filter(({ id }) => id !== wrote.id) : [...all, wrote]));
  const flagged = canEdit ? (state?.notes ?? []).filter((note) => flags.some(({ id }) => id === note.id)) : [];
  const { last, earlier } = lastAnswer(flags.filter(({ id }) => flagged.some((note) => note.id === id)), ({ turn }) => turn);
  const answering = useAssistant(assistant, (a) => a.turns.some(isBusy));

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
  const askRemove = (note: Note) => {
    const { id, text, picture = null } = now(note);
    setRemoving({ id, text, picture: putting.get(id) ?? picture });
  };
  const remove = ({ id, text, picture }: NonNullable<typeof removing>) =>
    run(async () => {
      const saw = { text, picture: await picture };
      await removed.take(id, () => commands.remove(id, saw));
    });
  /** Writes in a note. */
  const write = async (note: Note, text: string, from: string): Promise<Kept> => {
    // Written here, it is still as it was seen. A field may be left only as the question opens.
    const seen = (text: string) => setRemoving((asked) => asked && (asked.id === note.id ? { ...asked, text } : asked));
    seen(text);
    let kept: Kept = false;
    await run(async () => (kept = await removed.write(note, text, from)), note.id);
    if (!kept) seen(from);
    return kept;
  };

  /** Takes back what the assistant wrote in its last answer. What somebody wrote in a note since stays, and so does a note it added that has some. */
  const unwrite = () => {
    setFlags((all) => all.filter((wrote) => !last.includes(wrote)));
    offer.current?.undid();
    void run(() =>
      Promise.all(
        flagged.map(async (note) => {
          const wrote = last.filter(({ id }) => id === note.id);
          if (!wrote.length) return;
          const was = now(note).text;
          const { text, left } = takenBack(wrote, was);
          const [first] = wrote;
          if (first!.from === undefined && text === first!.to) return await removed.take(note.id, () => commands.remove(note.id, { text: was, picture: null }));
          if (text !== was) await commands.change(note.id, text, was);
          if (left || first!.from === undefined) throw new Error("Somebody has written in what the assistant wrote, so that stays.");
        }),
      ),
    );
  };
  /** What the assistant wrote, to go with a message about it. */
  const written = (): Given => ({ type: "text", name: flagged.length > 1 ? `${flagged.length} notes` : flagged[0]!.text.replace(/\s+/g, " ").slice(0, 60), about: { changed: "notes you wrote just now", ids: flagged.map((note) => note.id).join(", ") }, data: flagged.map((note) => note.text).join("\n\n") });
  /** Asks the assistant to write it another way: with those notes, which it may have added since the ones it knows. */
  const rewrite = (words: string) => {
    assistant.send(words, [written()]);
    assistant.show();
  };

  /**
   * Whether it worked. If not, the page says why. `field`: the note whose field saves, by itself as its person pauses, so
   * what else is said stays, and what that field said goes once it saves.
   */
  async function run(work: () => Promise<unknown>, field?: number): Promise<boolean> {
    if (field === undefined) setToasts([]);
    // A note's ids count up from 1: none is a toast's of another kind.
    const id = field === undefined ? Date.now() : -field;
    const others = (all: Toast[]) => all.filter((t) => t.id !== id);
    try {
      await work();
      if (field !== undefined) setToasts(others);
      return true;
    } catch (e) {
      // Their no to a question of Alto's is no problem.
      if (!(e instanceof CloudError && e.code === "cancelled")) setToasts((all) => [...others(all), { id, text: errorText(e), problem: true }]);
      return false;
    }
  }

  const draft = useDraft(worker.id, state?.notes, (text, as) => run(() => once(`add:${as}`, (id) => commands.add(text, id), { as })));
  /** A note that is spoken: its words come into the field, to look at before they are added. */
  const [hearing, setHearing] = useState<ReturnType<typeof dictate>>();
  const speak = (into: HTMLTextAreaElement, write: (text: string) => void) => {
    const ended = (why?: string) => {
      setHearing(undefined);
      if (why) setToasts([{ id: Date.now(), text: why, problem: true }]);
    };
    setHearing(dictate({ into, write, ended, mayRestart, answering: () => assistant.busy }));
  };

  /** The picks on their way. */
  const sending = useRef(new Set<string>()).current;
  // A picture on its way is only here (a change the file hasn't taken is kept, unstable_keepUnsent, and a note's words that
  // are only in its field onRestart knows of): Alto waits with a new build, and Dictate with the restart its first yes to
  // the microphone takes.
  useEffect(() => onRestart(() => (sending.size || putting.size ? false : undefined)), []);
  /**
   * A new note for each picture of a pick, with nothing said on it yet: what one alone says is written next. The same pick
   * again after it failed is sent whole under the same ids, so what the file has of it already isn't added twice.
   */
  const addPictures = (picks: Pick[]) =>
    void run(async () => {
      const from = field();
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
      if (picks.length !== 1) return;
      requestAnimationFrame(() => {
        // They may be writing elsewhere by now: the caret stays there.
        const now = field();
        if (!now || (now.el === from?.el && now.at === from.at)) document.querySelector<HTMLElement>(`[data-id="${last!.id}"] > textarea`)?.focus();
      });
    });

  const moves = useMoves(state?.notes ?? [], (id, under) => void run(() => commands.move(id, under)));

  return (
    <>
      {!state && connection.degraded ? (
        <Waiting connection={connection} worker={worker} what="notes" />
      ) : (
        <SkeletonReveal loading={!state} skeleton={<NotesWait />}>
          {state && (
            <main className="page" style={{ "--beside": `${width + 16}px` } as CSSProperties} onPaste={(e) => canEdit && addPictures(filesOf(e))} onDragOver={(e) => canEdit && e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={(e) => canEdit && addPictures(filesOf(e))}>
              <ul className="wall" ref={moves.wall}>
                {[...state.notes].reverse().map((note) => (
                  <NoteCard
                    key={note.id}
                    note={note}
                    flagged={flagged.includes(note)}
                    by={note.by && { ...names[note.by.user], agent: note.by.agent, me: note.by.user === me }}
                    canEdit={canEdit}
                    onChange={(text, from) => write(note, text, from)}
                    onPicture={(pick, more) => {
                      void putPicture(note, pick);
                      if (more) setToasts([{ id: Date.now(), text: "A note holds one picture, so the others were left out" }]);
                    }}
                    onLook={async () => (await commands.look(note.id)).data}
                    onRemove={() => askRemove(note)}
                    moves={moves}
                  />
                ))}
              </ul>
              <div className="add" data-empty={!state.notes.length || undefined}>
                {!state.notes.length && <h2>{canEdit ? "What's on your mind?" : "No notes yet"}</h2>}
                <AskBar
                  label="Write a note"
                  action="Add"
                  add={<PictureButton label="Add a picture" multiple onPick={addPictures} />}
                  onSpeak={canDictate ? speak : undefined}
                  hearing={hearing}
                  {...draft}
                  readOnly={!canEdit}
                />
              </div>
            </main>
          )}
        </SkeletonReveal>
      )}
      <Bar open={state && { file: worker.id, text: () => [...state.notes].reverse().map((note) => note.text).join("\n\n"), canEdit, people, run, onCopied }} />
      {flagged.length > 0 && !answering && (
        <Flag
          els={() => flagged.map((note) => document.querySelector(`.note[data-id="${note.id}"]`))}
          over=".add:not([data-empty])"
          last={earlier}
          onUndo={unwrite}
          onAsk={rewrite}
          onAccept={() => setFlags([])}
          onProblem={(text) => setToasts([{ id: Date.now(), text, problem: true }])}
          mayRestart={mayRestart}
          onRestart={(words) => assistant.draft(words, [written()])}
        />
      )}
      {state && <AskAlto assistant={assistant} placeholder={canEdit ? "Work with these notes" : "Ask about these notes"} more={more} mayRestart={mayRestart} />}
      <Confirm open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)} title="Remove this note?" action="Remove" onAction={() => void remove(removing!)}>
        It's gone for everyone on the file.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={[...kept.toasts, ...removed.toasts, ...toasts]} onClose={(id) => (kept.close(id), removed.close(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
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

void openAppFile("Baseline", "Open a Baseline file from Alto's Home.").then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
