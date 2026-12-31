// Bakeoff's page: a prompt and an agent to run it (composer.tsx), the runs, and each run's page (run-page.tsx), where
// you read what the agent built. The state and commands are the file's Statewire host's (backend/src/host.ts), over
// cloudTransport: the runs are its state, and a run's output, files, commits and trace are its keyed document, which
// open(id) asks for. A runner on a machine of the owner's (runner/runner.ts) takes each queued run. Drawn with
// alto-ui; code in color with alto-ui/highlight; a run's output is drawn with @assistant-ui/trajectory's transcript:
// its agent's trace, read as a trajectory, or for a run without one (a craft run, or one from before build 10), its
// log made into one (output.tsx). A run's files show against a base (compare.ts): the run it started from or last ran
// its prompt, or the empty repository (files.tsx). A craft run (Craft Anything rebuilding a web address) shows its
// steps, questions and checks too (craft.tsx), and opens the app it made. A build run can start from a base (a git
// repository or a run): the composer's Start from box names it, and the run's page links it.
//
// The app's name is manifest.json's (NAME below): the page says nothing else. Its id, bakeoff, stays.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Button } from "alto-ui";
import { ago } from "alto-ui/ago";
import { errorText } from "alto-ui/error-text";
import { Toasts } from "alto-ui/kit/toasts";
import { useCanWrite, Waiting } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useMinute } from "alto-ui/use-minute";
import { ChevronLeft, RotateCcw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import manifest from "../manifest.json";
import type { Commands, State } from "../backend/src/host";
import { TEST_NAMES, type Run } from "../shared/runs";
import { dropDraft, hasDraft, initDrafts, NewRun, useTurn } from "./composer";
import { usePlace, type Client } from "./place";
import { Manage, Play, RunPage, Status } from "./run-page";
import { hostOf, makerOf, plural, titleOf } from "./words";

const NAME = manifest.name;
document.title = NAME;

function Runs({ client, runs, canEdit }: { client: Client; runs: Run[]; canEdit: boolean }) {
  useMinute();
  return (
    <div className="mx-auto max-w-3xl">
      {canEdit && <NewRun client={client} />}
      <ul aria-label="Runs" className="border-t">
        {runs.map((run) => (
          <li key={run.id} className="border-b">
            <a href={`/runs/${run.id}`} className="-mx-2 flex flex-col gap-1.5 rounded-control px-2 py-3 outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.05]">
              <span className="line-clamp-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{titleOf(run)}</span>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted-foreground">
                <Status run={run} />
                <span>{makerOf(run)}</span>
                {run.craft?.target && <span>{hostOf(run.craft.target)}</span>}
                {run.test && <span>{`${TEST_NAMES[run.test]} test`}</span>}
                {run.base && <span>{"run" in run.base ? `from run ${run.base.run}` : `from ${hostOf(run.base.url)}`}</span>}
                {run.model && <span>{run.model}</span>}
                {(run.status === "done" || run.status === "failed") && !run.copying ? <span>{`${plural(run.files, "file")}, ${plural(run.lines, "line")}`}</span> : null}
                <span>{ago(run.created)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {!runs.length && <p className="py-6 text-center text-muted-foreground">{canEdit ? "No runs yet. Write a prompt and an agent builds it in an empty repository." : "No runs yet."}</p>}
    </div>
  );
}

/** No run has this id. What was typed into its Run again before somebody removed it is still here, for a new run. */
function Gone({ client, id, canEdit }: { client: Client; id: number; canEdit: boolean }) {
  const [kept] = useState(() => hasDraft(id));
  const again = kept && canEdit;
  return (
    <>
      <p className="py-10 text-center text-muted-foreground">{again ? "This run was removed. What you wrote is still here, for a new run." : "No such run."}</p>
      {again && <NewRun client={client} gone={id} />}
    </>
  );
}

function Bakeoff({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const statewire = useStatewire<State | undefined, Commands>({ transport });
  const client = { ...statewire, once: useOnce(statewire.outbox, { keepId: true }) };
  const place = usePlace();
  const canEdit = useCanWrite(worker);
  const [again, setAgain] = useState(false);
  const turn = useTurn();
  // What went wrong with the bar's Play, Open, Cancel, Stop or Remove, shown on the page of the run it is about.
  const [problem, setProblem] = useState<{ run: number; text: string }>();
  // Open again on its run when words typed into it were kept (the tab slept).
  useEffect(() => {
    setAgain(place.run !== undefined && hasDraft(place.run));
    setProblem((p) => (p?.run === place.run ? p : undefined));
  }, [place.run, turn]);
  const runs = client.state?.runs;
  const run = place.run === undefined ? undefined : runs?.find((r) => r.id === place.run);
  const onProblem = (text?: string) => setProblem(run && text !== undefined ? { run: run.id, text } : undefined);
  return (
    <>
      {place.run === undefined ? (
        <Bar>
          <h1 className="text-title">{NAME}</h1>
        </Bar>
      ) : (
        <Bar>
          <Button asChild variant="ghost" size="icon" className="-ml-2 text-muted-foreground">
            <a href="/" aria-label={NAME} title={NAME}>
              <ChevronLeft />
            </a>
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-title">{`Run ${place.run}`}</h1>
          {run && runs && <Play key={run.id} client={client} worker={worker} run={run} runs={runs} canEdit={canEdit} onProblem={onProblem} />}
          {run && run.from === undefined && canEdit && (
            <Button
              variant="outline"
              size="sm"
              aria-expanded={again}
              aria-label="Run again"
              title="Run again"
              onClick={() => {
                // Closed, what was typed in it goes, as before.
                if (again) dropDraft(run.id);
                setAgain(!again);
              }}
            >
              <RotateCcw />
              <span className="max-sm:hidden">Run again</span>
            </Button>
          )}
          {run && runs && canEdit && <Manage key={`manage ${run.id}`} client={client} run={run} runs={runs} onProblem={onProblem} />}
        </Bar>
      )}
      <main className="mx-auto max-w-6xl px-gutter pb-10">
        {runs && <Toasts connection={client.connection} canEdit={canEdit} />}
        {!runs ? (
          <Waiting connection={client.connection} worker={worker} loading="Loading the runs…" failed="The runs didn't load." />
        ) : place.run === undefined ? (
          <Runs client={client} runs={runs} canEdit={canEdit} />
        ) : run ? (
          <RunPage key={run.id} client={client} worker={worker} run={run} runs={runs} output={!!place.output} picked={place.base} again={again && canEdit} canEdit={canEdit} problem={problem?.run === run.id ? problem.text : undefined} />
        ) : (
          <Gone key={`${turn} ${place.run}`} client={client} id={place.run} canEdit={canEdit} />
        )}
      </main>
    </>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">{children}</header>;
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  return (
    <div className="text-body">
      {worker ? (
        <Bakeoff worker={worker} />
      ) : (
        <>
          <Bar>
            <h1 className="text-title">{NAME}</h1>
          </Bar>
          <p className="py-10 text-center text-muted-foreground">{problem}</p>
        </>
      )}
    </div>
  );
}

/** The file Alto opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Bakeoff" }))?.ids[0];
  } catch (e) {
    return { problem: `Open ${NAME} from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: `Open a ${NAME} file from Alto's Home.` };
  initDrafts(id);
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    alto.reportError("file-didnt-open", e);
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
