// Hiring's page: the candidates in the file, live as an agent adds and screens them or somebody else moves them. The state
// and the commands are the file's Statewire host's (backend/src/host.ts). The one open is in the address (#HC-7), so a link
// opens it and Back closes it.
import "./styles.css";
import type { LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Button, TooltipProvider } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { Toasts, type Toast } from "alto-ui/kit/toasts";
import "alto-ui/kit/mark-space";
import { useCanWrite, Waiting } from "alto-ui/live";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useStatewire, type Statewire } from "statewire";
import type { Commands, State } from "../backend/src/host";
import { showApp } from "../../shared/show-app";
import { candidateLabel, type Listed } from "../shared/hiring";
import { atFirst, callsOf, offerWord, spotName, spotOf, withHappened, type Happened, type Spot } from "../shared/progress";
import { CandidatePage } from "./candidate";
import { List, type Filter } from "./list";
import { agentOf } from "./parts";
import type { Decide } from "./decide";
import { useUndo, type Say } from "./undo";

const TOAST_MS = 6000;
/** As long as an invite can be taken back before it goes. */
const UNDO_MS = 10_000;

/** A move and a decision show at once. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  const at = new Date().toISOString();
  const c = draft.candidates.find((x) => x.key === command.params[0]);
  if (!c) return;
  const happens = (what: Happened["what"]) => (c.happened = withHappened(c.happened, [{ at, what }]));
  if (command.method === "put") {
    const [, spot] = command.params;
    const call = spot === "first" || spot === "second";
    Object.assign(c, { stage: call ? "interviewing" : spot === "screening" ? (c.summary ? "screened" : "new") : spot, stageAt: at, stageBy: "person" });
    if (call && spotOf(c) !== spot) happens(spot);
    c.firstAt = atFirst(c);
  } else if (command.method === "decide") {
    const [, what] = command.params;
    if (what === "offer") Object.assign(c, { stage: "offer", stageAt: at, stageBy: "person" });
    else if (what === "next") (spotOf(c) === "first" && (happens("second"), (c.interview = undefined)), (c.inviteAskedAt = at));
    else happens(what);
  } else if (command.method === "askReject") c.rejection = { requestedAt: at };
  else if (command.method === "askStop") c.stopAt = at;
}

/** Alto's shell moves the page with a popstate, a link and this page with a hashchange. */
const MOVES = ["hashchange", "popstate"];
const useAddress = () =>
  useSyncExternalStore(
    (moved) => (MOVES.forEach((name) => addEventListener(name, moved)), () => MOVES.forEach((name) => removeEventListener(name, moved))),
    () => /^#(HC-\d+)$/.exec(location.hash)?.[1],
  );

const Alone = ({ children }: { children?: ReactNode }) => (
  <div role="alert" className="mx-auto max-w-sm px-6 py-16 text-center text-sm text-balance text-muted-foreground">
    {children}
  </div>
);

function Hiring({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const [filter, setFilter] = useState<Filter>({ role: null });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const top = useRef(0);
  const key = useAddress();
  // Whether this page opened the candidate: then the way back is the browser's.
  const pushed = useRef(false);

  const say: Say = useCallback((text, action, ms = TOAST_MS) => {
    const toast = { id: Date.now() + Math.random(), text, ...(action && { action }) };
    setToasts([toast]);
    setTimeout(() => setToasts((all) => all.filter((t) => t.id !== toast.id)), ms);
  }, []);
  const undo = useUndo(worker.id, ({ key, from, to }) => commands.put(key, to, from), say);

  const open = (key: string) => {
    pushed.current = true;
    location.hash = key;
  };
  const back = () => {
    if (pushed.current) history.back();
    else location.hash = "";
    pushed.current = false;
  };
  const move = async (c: Listed, spot: Spot) => {
    const from = spotOf(c);
    if (spot === from) return;
    try {
      await commands.put(c.key, spot);
      undo.moved(`${candidateLabel(c)} → ${spotName(spot, state!.settings)}`, { key: c.key, from, to: spot });
    } catch (e) {
      say(`Couldn't move ${candidateLabel(c)}. ${errorText(e)}`);
    }
  };
  const decide: Decide = async (c, what) => {
    const { settings } = state!;
    const name = candidateLabel(c);
    const from = spotOf(c);
    const stop = (label: string) => ({ label, run: () => void decide(c, "stop") });
    try {
      await (what === "no" ? commands.askReject(c.key) : what === "stop" ? commands.askStop(c.key) : commands.decide(c.key, what));
      if (what === "offer") return undo.moved(`${name} → ${offerWord(settings)}`, { key: c.key, from, to: "offer" });
      if (what === "no" && settings.approve) say(`${agentOf(settings)} will draft a rejection for ${name} into the Outbox`);
      else if (what === "no") say(`No to ${name}. It doesn't go out at once`, stop("Stop it"));
      else if (what === "next") say(`${name} is invited to ${callsOf(settings)[from === "screening" ? 0 : 1]!.name.toLowerCase()}`, stop("Undo"), UNDO_MS);
      else if (what === "later") say(`${name} is back on top tomorrow`);
      else if (what === "stop") say(`Stopped. Nothing goes out to ${name}`);
      // None of these goes back with ⌘Z: what goes out has Stop, and the rest another press.
      undo.did(name);
    } catch (e) {
      say(`That didn't work for ${name}. ${errorText(e)}`);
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
        <CandidatePage key={shown.key} c={shown} state={state} worker={worker} commands={commands} undo={undo} say={say} onBack={back} onMove={(c, spot) => void move(c, spot)} decide={decide} />
      ) : (
        <List state={state} filter={filter} setFilter={setFilter} top={top} ask={commands.github} onOpen={open} decide={decide} onRoles={() => void askRoles()} />
      )}
      <Toasts connection={connection} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

function Page({ worker }: { worker: LiveWorker }) {
  const canWrite = useCanWrite(worker);
  // A viewer's connection is refused (backend/src/index.ts), so none is made.
  return canWrite ? <Hiring worker={worker} /> : <Alone>Only the owner and editors of this file see its candidates.</Alone>;
}

showApp(
  "Hiring",
  "Open a Hiring file from Alto's Home.",
  (worker) => (
    <TooltipProvider>
      <Page worker={worker} />
    </TooltipProvider>
  ),
  (why) => <Alone>{why}</Alone>,
  { Button, className: "mt-4" },
);
