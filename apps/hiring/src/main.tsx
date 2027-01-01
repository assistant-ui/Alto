// Hiring's page: the candidates in the file, live as an agent adds and screens them or somebody else moves them. The state
// and the commands are the file's Statewire host's (backend/src/host.ts). The one open is in the address (#HC-7), so a link
// opens it and Back closes it.
import "./styles.css";
import { CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { TooltipProvider } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { Toasts, type Toast } from "alto-ui/kit/toasts";
import "alto-ui/kit/mark-space";
import { canWrite, useCanWrite, Waiting } from "alto-ui/live";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { openAppFile } from "../../shared/open-file";
import { candidateLabel, stageLabel, type HiringStage, type Listed } from "../shared/hiring";
import { CandidatePage } from "./candidate";
import { List, type Filter } from "./list";
import { agentOf } from "./parts";
import { useUndo, type Say } from "./undo";

const TOAST_MS = 6000;

/** A move shows at once. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method !== "stage") return;
  const [key, stage] = command.params;
  const c = draft.candidates.find((x) => x.key === key);
  if (c) Object.assign(c, { stage, stageAt: new Date().toISOString(), stageBy: "person" });
}

/** Alto's shell moves the page with a popstate, a link and this page with a hashchange. */
const MOVES = ["hashchange", "popstate"];
const useAddress = () =>
  useSyncExternalStore(
    (moved) => (MOVES.forEach((name) => addEventListener(name, moved)), () => MOVES.forEach((name) => removeEventListener(name, moved))),
    () => /^#(HC-\d+)$/.exec(location.hash)?.[1],
  );

const Alone = ({ children }: { children?: string }) => (
  <p role="alert" className="mx-auto max-w-sm px-6 py-16 text-center text-sm text-balance text-muted-foreground">
    {children}
  </p>
);

/** `onBarred`: this person may not see the candidates any more. */
function Hiring({ worker, onBarred }: { worker: LiveWorker; onBarred: () => void }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  // Alto cuts the line of somebody whose role changed, and the file refuses a viewer the next one. What is on the page would
  // stay there, under "Offline": so their role is asked for as soon as the line is cut.
  const { degraded } = connection;
  useEffect(() => {
    if (!degraded) return;
    let gone = false;
    worker.info().then(
      ({ roles }) => !gone && !canWrite(roles) && onBarred(),
      (e: unknown) => !gone && e instanceof CloudError && e.status === 403 && onBarred(),
    );
    return () => void (gone = true);
  }, [degraded, worker, onBarred]);
  const [filter, setFilter] = useState<Filter>({ stage: "open", role: null });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const top = useRef(0);
  const key = useAddress();
  // Whether this page opened the candidate: then the way back is the browser's.
  const pushed = useRef(false);

  const say: Say = useCallback((text, action) => {
    const toast = { id: Date.now() + Math.random(), text, ...(action && { action }) };
    setToasts([toast]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== toast.id)), TOAST_MS);
  }, []);
  const undo = useUndo(worker.id, ({ key, from, to }) => commands.stage(key, to, from), say);

  const open = (key: string) => {
    pushed.current = true;
    location.hash = key;
  };
  const back = () => {
    if (pushed.current) history.back();
    else location.hash = "";
    pushed.current = false;
  };
  const move = async (c: Listed, stage: HiringStage) => {
    const from = c.stage;
    if (stage === from) return;
    try {
      await commands.stage(c.key, stage);
      undo.moved(`${candidateLabel(c)} → ${stageLabel(stage)}`, { key: c.key, from, to: stage });
    } catch (e) {
      say(`Couldn't move ${candidateLabel(c)}. ${errorText(e)}`);
    }
  };
  const askRoles = async () => {
    const agent = state ? agentOf(state.settings) : "your agent";
    try {
      await commands.askRoles();
      say(`Asked ${agent} to read the job pages again`);
    } catch (e) {
      say(`Couldn't ask ${agent}. ${errorText(e)}`);
    }
  };

  // A backend from before this app began again (build 5) has a state of its own, until the file's host has the new one.
  const before = !!state && !state.candidates;
  const shown = state?.candidates?.find((c) => c.key === key);
  const missing = !!state && !before && !!key && !shown;
  useEffect(() => {
    if (!missing) return;
    say("That candidate isn't in this file.");
    history.replaceState(history.state, "", location.pathname + location.search);
    dispatchEvent(new HashChangeEvent("hashchange"));
  }, [missing, say]);

  if (!state) return <Waiting connection={connection} worker={worker} loading="Loading candidates…" failed="The candidates couldn't be loaded." />;
  if (before) return <Alone>This file is from an earlier version of Hiring, and its host still runs that one. Once the host has the new version, it opens here with an empty list.</Alone>;
  return (
    <>
      {shown ? (
        <CandidatePage key={shown.key} c={shown} state={state} worker={worker} commands={commands} undo={undo} say={say} onBack={back} onMove={(c, stage) => void move(c, stage)} />
      ) : (
        <List state={state} filter={filter} setFilter={setFilter} top={top} ask={commands.github} onOpen={open} onRoles={() => void askRoles()} />
      )}
      <Toasts connection={connection} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  const mayWrite = useCanWrite(worker);
  const [barred, setBarred] = useState(false);
  const bar = useCallback(() => setBarred(true), []);
  if (!worker) return <Alone>{problem}</Alone>;
  // A viewer's connection is refused (backend/src/index.ts), so none is made.
  return mayWrite && !barred ? <Hiring worker={worker} onBarred={bar} /> : <Alone>Only the owner and editors of this file see its candidates.</Alone>;
}

void openAppFile("Hiring", "Open a Hiring file from Alto's Home.").then((shown) =>
  createRoot(document.getElementById("root")!).render(
    <TooltipProvider>
      <Page {...shown} />
    </TooltipProvider>,
  ),
);
