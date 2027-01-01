// Maps's page: the map fills the window, with the bar and search floating over it. The map is a chunk of its own
// (map.tsx), asked for before the file opens: the bar draws at once, and the map as soon as MapLibre is here. Who is
// on the file comes from its Statewire host (backend/src/host.ts), over cloudTransport; nothing else is in a file yet.
// Where the map was left is kept for this browser tab, by file: it's a view, so Safari forgetting it at a quit loses nothing.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { errorText } from "alto-ui/error-text";
import { useHere } from "alto-ui/here";
import { Toasts, type Toast } from "alto-ui/kit";
import { useCanWrite } from "alto-ui/live";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { Bar } from "./bar";
import type { Place, View } from "./map";
import { Search } from "./search";

performance.mark("maps:start");
const chunk = import("./map");
const MapView = lazy(() => chunk);
/** The place panel opens only once a place is picked, so it comes in its own chunk then. */
const PlacePanel = lazy(() => import("./place").then((m) => ({ default: m.PlacePanel })));

/** Where the map was left in this tab, for one file. */
const viewKey = (file: string) => `maps:view:${file}`;
function keptView(file: string): View | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(viewKey(file)) ?? "null") ?? undefined;
  } catch {
    return undefined;
  }
}

function Maps({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, connection, setContext } = useStatewire<State | undefined, Commands>({ transport });
  const canEdit = useCanWrite(worker);
  const people = useHere(worker, state?.here, setContext);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [place, setPlace] = useState<Place>();
  const [view] = useState(() => keptView(worker.id));
  const looking = useRef(view);

  const problem = useCallback((text: string) => setToasts([{ id: Date.now(), text, problem: true }]), []);
  /** Whether it worked. If not, the page says why. */
  async function run(work: () => Promise<unknown>): Promise<boolean> {
    setToasts([]);
    try {
      await work();
      return true;
    } catch (e) {
      problem(errorText(e));
      return false;
    }
  }
  const onView = (now: View) => {
    looking.current = now;
    try {
      sessionStorage.setItem(viewKey(worker.id), JSON.stringify(now));
    } catch {
      // Storage that is full or off keeps nothing: the map opens on the whole area again.
    }
  };
  const near = () => looking.current && { lng: looking.current.center[0], lat: looking.current.center[1], zoom: looking.current.zoom };

  return (
    <>
      <Suspense>
        <MapView view={view} place={place} onPick={setPlace} onView={onView} onProblem={problem} />
      </Suspense>
      <Bar open={{ file: worker.id, canEdit, people, run }}>
        <Search near={near} onPlace={setPlace} onProblem={problem} />
      </Bar>
      <Suspense>{place && <PlacePanel place={place} onClose={() => setPlace(undefined)} />}</Suspense>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  if (worker) return <Maps worker={worker} />;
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
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Maps" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Maps from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a Maps file from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
