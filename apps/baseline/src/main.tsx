// Baseline's page: the file's notes, live for everyone on the file. The state and the commands are the file's
// Statewire host's (backend/src/host.ts), over cloudTransport; an agent's note shows the moment it is added. Nothing
// is kept here. Drawn with appos-ui, as nomOS and the Board are: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "appos-client";
import { cloudTransport } from "appos-statewire/client";
import { Button, Input } from "appos-ui";
import { useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

function Notes({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands } = useStatewire<State | undefined, Commands>({ transport });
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

  // The atproto spaces pilot (backend/src/space.ts): the person allows the app, then the owner's command makes the space. // pilot:spaces
  const turnOnSpace = () => run(async () => (await appos.permissions.request("atproto")) === "granted" && commands.space()); // pilot:spaces

  function add(e: FormEvent) {
    e.preventDefault();
    if (text.trim()) void run(() => commands.add(text).then(() => setText("")));
  }

  return (
    <>
      <form aria-label="Add a note" className="flex items-center gap-1 py-3" onSubmit={add}>
        <Input aria-label="Note" placeholder="A note" value={text} className="h-control flex-1" onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={!text.trim()}>
          Add
        </Button>
      </form>
      {problem && <p className="pb-2 text-meta text-destructive">{problem}</p>}
      {state?.notes.map((note) => (
        <article key={note.id} className="flex items-baseline gap-2 border-b py-2.5">
          <p className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{note.text}</p>
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => void run(() => commands.remove(note.id))}>
            Remove
          </Button>
        </article>
      ))}
      {state && !state.notes.length && <p className="py-6 text-center text-muted-foreground">No notes yet.</p>}
      <footer className="pt-4 pb-8 text-meta text-muted-foreground">
        <p>Agents reach this file with the appOS CLI: appos attach &lt;this file's link, from Share&gt;.</p>
        {state?.space ? <p>Notes also go to an Atmosphere space (pilot).</p> : state && <Button variant="ghost" size="sm" onClick={() => void turnOnSpace()}>Keep notes in an Atmosphere space (pilot)</Button>} {/* pilot:spaces */}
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
