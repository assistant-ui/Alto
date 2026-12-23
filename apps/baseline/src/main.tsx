// Baseline's page: the file's notes, live for everyone on the file. The state and the commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport; an agent's note shows the moment it is added. Nothing
// is kept here. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md): the notes on the ground, the
// controls floating over them.
import "./styles.css";
import { ArrowUp02Icon, Delete02Icon, Note01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Confirm, Icon, IconButton, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

type Note = State["notes"][number];

function Notes({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const [text, setText] = useState("");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [removing, setRemoving] = useState<Note>();

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (e) {
      setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
    }
  }

  /** The note on its way: Add waits until it's in, so neither it nor a note typed meanwhile is lost or added twice. */
  const adding = useRef(false);
  const [sending, setSending] = useState(false);

  function add(e: FormEvent) {
    e.preventDefault();
    const sent = text;
    if (!sent.trim() || adding.current) return;
    adding.current = true;
    setSending(true);
    // Once added, the box empties, unless something new was typed in it meanwhile.
    void run(() => commands.add(sent).then(() => setText((now) => (now === sent ? "" : now)))).finally(() => {
      adding.current = false;
      setSending(false);
    });
  }

  return (
    <>
      <Bar viewOnly={!!state && !canEdit} />
      {!state ? (
        <Waiting connection={connection} worker={worker} what="notes" />
      ) : (
        <main className="page">
          <div className="column">
            {canEdit && (
              <form aria-label="Add a note" className="field" onSubmit={add}>
                <input aria-label="Note" placeholder={state.notes.length ? "A note" : "No notes yet. Add one"} value={text} onChange={(e) => setText(e.target.value)} />
                <IconButton type="submit" icon={ArrowUp02Icon} label="Add" className="send" disabled={!text.trim() || sending} />
              </form>
            )}
            {state.notes.length > 0 && (
              <ul className="card">
                {state.notes.map((note) => (
                  <li key={note.id} className="note">
                    <p>{note.text}</p>
                    {canEdit && <IconButton icon={Delete02Icon} label="Remove" onClick={() => setRemoving(note)} />}
                  </li>
                ))}
              </ul>
            )}
            {!canEdit && !state.notes.length && <p className="quiet">No notes yet.</p>}
            <p className="quiet">Agentbase for Mac, from Alto's Agents page, runs agents on your computer. Choose Add agent in this file's tab menu to bring one in.</p>
          </div>
        </main>
      )}
      <Confirm open={!!removing} onOpenChange={(open) => !open && setRemoving(undefined)} title="Remove this note?" action="Remove" onAction={() => run(() => commands.remove(removing!.id))}>
        It's gone for everyone on the file.
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function Bar({ viewOnly }: { viewOnly?: boolean }) {
  return (
    <header className="bar">
      <div className="bar-side">
        <h1 className="pill is-words">
          <Icon name={Note01Icon} />
          <span>Baseline</span>
        </h1>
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
