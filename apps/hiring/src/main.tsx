// Hiring's page: the applications in the file, with what each waits for and on whom, live as an agent or somebody else
// moves them. A press on one opens it beside the list, where a person decides. The file's half is
// apps/shared/collection.ts, and what can be done with an application is in backend/src/index.ts.
import "./styles.css";
import type { LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { FileBar } from "alto-ui/file-bar";
import { useHere, useProfiles } from "alto-ui/here";
import { showMarks } from "alto-ui/hidden-marks";
import { Badge, Collapsible, IconButton, Toasts, Waiting, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { useMinute } from "alto-ui/use-minute";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, Envelope, State } from "../../shared/collection";
import { openAppFile } from "../../shared/open-file";
import { openActivity, useOpenActivity } from "../../shared/use-open-activity";
import { Add } from "./add";
import { Application } from "./application";
import { addExamples, examplesLeft } from "./examples";
import { Time } from "./time";

/** What nobody has comes first, then what waits on this person, then the rest: the longest wait on top, one with a day to be done by at that day. */
const inOrder = (me?: string) => (a: Envelope, b: Envelope) => rank(a, me) - rank(b, me) || (a.waits?.due ?? a.waits?.since ?? a.updated) - (b.waits?.due ?? b.waits?.since ?? b.updated);
const rank = ({ waits }: Envelope, me?: string) => (!waits ? 0 : waits.on === me ? 1 : 2);

function Hiring({ worker }: { worker: LiveWorker }) {
  useMinute();
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, setContext } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const me = people.find((person) => person.me)?.id;
  const known = useProfiles(worker, (state?.activities ?? []).flatMap(({ waits }) => (waits && waits.on !== "agent" ? waits.on : [])));
  const [adding, setAdding] = useState(false);
  const [filling, setFilling] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const run = async (work: () => Promise<unknown>) => {
    setToasts([]);
    try {
      await work();
      return true;
    } catch (e) {
      setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
      return false;
    }
  };
  const shown = useOpenActivity(state, commands.read, (why) => void run(() => Promise.reject(why)));
  if (!state)
    return (
      <>
        <Waiting connection={connection} worker={worker} what="applications" />
        <FileBar />
      </>
    );

  const whose = (on: string) => (on === "agent" ? "agent" : on === me ? "you" : (known[on]?.name ?? "someone"));
  const active = state.activities.filter((a) => !a.ended).sort(inOrder(me));
  const ended = state.activities.filter((a) => a.ended).sort((a, b) => b.updated - a.updated);
  // Until all of them are in, also after a try that broke off.
  const examples = canEdit && examplesLeft(state.activities) && (
    <button
      type="button"
      className="outline-btn"
      disabled={filling}
      onClick={() => {
        setFilling(true);
        void run(() => addExamples(state.activities, commands.act)).then(() => setFilling(false));
      }}
    >
      Try with examples
    </button>
  );
  const row = (a: Envelope) => (
    <li key={a.id}>
      <button type="button" className="row" aria-current={a.id === shown?.id || undefined} data-mine={(!!me && a.waits?.on === me) || undefined} onClick={() => openActivity(a.id)}>
        <strong>{showMarks(a.title)}</strong>
        <span>{a.ended ? a.ended.outcome : a.waits ? `${a.waits.what} · ${whose(a.waits.on)}` : <Badge tone="danger">Nobody has it</Badge>}</span>
        <Time of={a} />
      </button>
    </li>
  );
  return (
    <>
      <main className="page" data-beside={shown ? "" : undefined}>
        <div className="column">
          {active.length > 0 && <ul className="card">{active.map(row)}</ul>}
          {active.length === 0 && (
            <div className="none">
              <p>{ended.length ? "Every application is closed." : canEdit ? "No applications yet. Add one, or have your agent add them." : "No applications yet."}</p>
              {canEdit && (
                <div className="alone-do">
                  <button type="button" className="solid-btn" onClick={() => setAdding(true)}>
                    Add an application
                  </button>
                  {examples}
                </div>
              )}
            </div>
          )}
          {active.length > 0 && !filling && examples && <div className="alone-do">{examples}</div>}
          {ended.length > 0 && (
            <Collapsible label="Closed" end={ended.length}>
              <ul className="card">{ended.map(row)}</ul>
            </Collapsible>
          )}
        </div>
      </main>
      {shown && <Application key={shown.id} worker={worker} activity={shown} commands={commands} canEdit={canEdit} me={me} run={run} onClose={() => openActivity()} />}
      <FileBar
        open={{ file: worker.id, canEdit, people, run, items: () => null }}
        left={
          <>
            {canEdit && (
              <div className="pill">
                <IconButton icon={Add01Icon} label="Add an application" onClick={() => setAdding(true)} />
              </div>
            )}
            <Badge>Experimental</Badge>
          </>
        }
      />
      {adding && <Add commands={commands} onAdded={openActivity} onClose={() => setAdding(false)} />}
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Hiring worker={worker} />;
  return (
    <>
      <FileBar />
      <div className="alone" role="alert">
        <p>{problem}</p>
      </div>
    </>
  );
}

void openAppFile("Hiring", "Open a Hiring file from Alto's Home.").then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
