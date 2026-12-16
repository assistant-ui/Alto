// Baseline's page: the file's notes, live for everyone on the file. The state and the commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport; an agent's note shows the moment it is added. Nothing
// is kept here. Drawn with appos-ui, as nomOS and the Board are: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { cloudTransport } from "@assistant-ui/appos/statewire";
import { Button, confirm, Input } from "appos-ui";
import { Offline, useCanWrite, Waiting } from "appos-ui/live";
import { useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

function Notes({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();

  async function run(work: () => Promise<unknown>) {
    try {
      await work();
      setProblem(undefined);
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  /** The note on its way: Add waits until it's in (disabled), so neither it nor a note typed meanwhile is lost or added twice. */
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

  if (!state) return <Waiting connection={connection} worker={worker} loading="Loading the notes…" failed="The notes didn't load." />;
  return (
    <>
      <Offline connection={connection} unsaved={canEdit} className="pt-3" />
      {canEdit ? (
        <form aria-label="Add a note" className="flex items-center gap-1 py-3" onSubmit={add}>
          <Input aria-label="Note" placeholder="A note" value={text} className="h-control flex-1" onChange={(e) => setText(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!text.trim() || sending}>
            Add
          </Button>
        </form>
      ) : (
        <p className="py-3 text-meta text-muted-foreground">View only</p>
      )}
      {problem && <p className="pb-2 text-meta text-destructive">{problem}</p>}
      {state.notes.map((note) => (
        <article key={note.id} className="flex items-baseline gap-2 border-b py-2.5">
          <p className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{note.text}</p>
          {canEdit && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={async () => (await confirm({ title: "Remove this note?", text: "It's gone for everyone on the file.", action: "Remove" })) && void run(() => commands.remove(note.id))}
            >
              Remove
            </Button>
          )}
        </article>
      ))}
      {!state.notes.length && <p className="py-6 text-center text-muted-foreground">No notes yet.</p>}
      <footer className="pt-4 pb-8 text-meta text-muted-foreground">
        <p>Agents reach this file with the appOS CLI: appos attach &lt;this file's link, from Share&gt;.</p>
      </footer>
    </>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Baseline</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">{worker ? <Notes worker={worker} /> : <p className="py-6 text-center text-muted-foreground">{problem}</p>}</main>
    </div>
  );
}

/** The file appOS opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Baseline" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Baseline from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Baseline file from appOS's Home." };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
