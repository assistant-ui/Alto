// Tracelake's page: the file's sessions, live as the tracelake CLI imports them, and each session as its ATIF
// trajectory. The list is the file's Statewire state (backend/src/host.ts). Opening a session fetches its raw files
// (zstd frames, as the file keeps them), decompresses them here and converts them with packages/atif, so what you
// read is always made by the newest converter from the bytes the agent wrote. Sub-agents' logs load when opened.
// Drawn with appos-ui; a session (viewer.tsx) with atif-ui.
//
// Where the page is: / the sessions, /s/<machine>/<agent>/<session> one session. Real paths, so appOS's address bar
// shows them and a reload or a copied link lands on the same session.
import "./styles.css";
import { appos, CloudError, type LiveWorker, type LiveWorkerInfo } from "@assistant-ui/appos";
import { cloudTransport } from "@assistant-ui/appos/statewire";
import { Button, CommandLine, cn } from "appos-ui";
import { ChevronLeft, LoaderCircle, RotateCcw, Terminal } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useStatewire } from "statewire";
import manifest from "../manifest.json";
import type { Commands, State } from "../backend/src/host";
import type { Session } from "../backend/src/store";
import { SessionPage } from "./viewer";
import { ago } from "appos-ui/ago";
import { agentName, projectOf, size, tokens } from "./words";

const NAME = manifest.name;
document.title = NAME;
const GB = 1024 ** 3;
/** What a file's blobs may hold (LiveWorkerInfo.storage): bytes, how many blobs, and the most its host gives. */
type Room = NonNullable<LiveWorkerInfo["storage"]>;

/**
 * The file's room for blobs, as its host says (worker.info()), whether this person may give it more (its owner), and
 * a reload for after a grant. None while unread, or on a host that keeps no blobs.
 */
function useRoom(worker: LiveWorker): [(Room & { owner: boolean }) | undefined, (most: number) => void, () => void] {
  const [room, setRoom] = useState<Room & { owner: boolean }>();
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    worker
      .info()
      .then((info) => {
        if (live) setRoom(info.storage ? { ...info.storage, owner: info.isOwner } : undefined);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [worker, reads]);
  return [room, (most) => setRoom((was) => was && { ...was, most }), () => setReads((n) => n + 1)];
}

/**
 * The owner's ask for more room (appos.requestStorage): double it (5 GB at
 * least), up to the most the host gives. Asked once by itself when the page opens on a file 90% full; after that, on
 * the button. A host that gives no more (the personal host: 1 GB) says so, and imports go on until the file is full.
 */
function MakeRoom({ room, used, onMost, onGrant }: { room: Room; used: number; onMost: (most: number) => void; onGrant: () => void }) {
  const [problem, setProblem] = useState<string>();
  const [asked, setAsked] = useState(false);
  const want = Math.min(room.most, Math.max(5 * GB, room.bytes * 2));
  const ask = () => {
    setAsked(true);
    appos.requestStorage(want).then(
      (r) => {
        setProblem(r.allowed ? undefined : "Not now: imports stop when the file is full.");
        if (r.allowed) onGrant();
      },
      (e) => {
        if (e instanceof CloudError && e.code === "host-limit") {
          const most = typeof e.details.most === "number" ? e.details.most : room.bytes;
          onMost(most);
        } else setProblem(errorText(e));
      },
    );
  };
  useEffect(() => {
    if (!asked && want > room.bytes && used >= 0.9 * room.bytes) ask();
    // Once per page: the owner answers one prompt, not one per change.
  }, [room.bytes, room.most]);
  if (want <= room.bytes) return <span>{`This file's host gives it no more than ${size(room.bytes)}; imports stop when it's full.`}</span>;
  return (
    <>
      <button type="button" className="rounded-control border px-2 py-0.5 text-meta hover:bg-foreground/[0.05]" onClick={ask}>
        {`Make room: ${size(want)}`}
      </button>
      {problem && <span className="text-destructive">{problem}</span>}
    </>
  );
}

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

type Place = { machine: string; agent: string; session: string } | undefined;
const placeOf = (path: string): Place => {
  const m = /^\/s\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
  return m ? { machine: decodeURIComponent(m[1]!), agent: decodeURIComponent(m[2]!), session: decodeURIComponent(m[3]!) } : undefined;
};
const pathOf = (s: Pick<Session, "machine" | "agent" | "session">) => `/s/${encodeURIComponent(s.machine)}/${encodeURIComponent(s.agent)}/${encodeURIComponent(s.session)}`;
const goTo = (path: string) => {
  if (path === location.pathname) return;
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
};
// A click on one of the page's own links moves it in place; a new tab or window (a modifier, a middle click) as usual.
window.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a") : null;
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.origin !== location.origin) return;
  e.preventDefault();
  goTo(a.pathname);
});
function usePlace(): Place {
  const path = useSyncExternalStore(
    (listen) => (addEventListener("popstate", listen), () => removeEventListener("popstate", listen)),
    () => location.pathname,
  );
  return placeOf(path);
}


function Sessions({ state, worker }: { state: State; worker: LiveWorker }) {
  const [shown, setShown] = useState(200);
  const [room, setMost, reloadRoom] = useRoom(worker);
  const { sessions } = state;
  const full = room ? Math.max(state.stored / room.bytes, state.blobs / room.blobs) : 0;
  return (
    <div className="mx-auto max-w-5xl">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 py-4 text-meta text-muted-foreground">
        <span>{`${sessions.length.toLocaleString("en")} sessions`}</span>
        {room ? (
          <>
            <span>{`${size(state.stored)} of ${size(room.bytes)} stored, ${state.blobs.toLocaleString("en")} of ${room.blobs.toLocaleString("en")} files`}</span>
            <span aria-hidden className="h-1.5 w-24 overflow-hidden rounded-full bg-foreground/[0.08]">
              <span className={cn("block h-full rounded-full", full > 0.9 ? "bg-destructive" : "bg-foreground/40")} style={{ width: `${Math.min(100, full * 100)}%` }} />
            </span>
            {room.owner && full > 0.8 && <MakeRoom room={room} used={state.stored} onMost={setMost} onGrant={reloadRoom} />}
          </>
        ) : (
          <span>{`${size(state.stored)} stored, ${state.blobs.toLocaleString("en")} files`}</span>
        )}
      </p>
      <table className="w-full table-fixed border-t text-left">
        <thead className="text-meta text-muted-foreground">
          <tr className="border-b">
            <th className="py-2 pr-3 font-normal">Session</th>
            <th className="hidden w-40 py-2 pr-3 font-normal md:table-cell">Model</th>
            <th className="w-24 py-2 pr-3 text-right font-normal">Tokens</th>
            <th className="hidden w-20 py-2 pr-3 text-right font-normal sm:table-cell">Size</th>
            <th className="w-24 py-2 text-right font-normal">Active</th>
          </tr>
        </thead>
        <tbody>
          {sessions.slice(0, shown).map((s) => (
            <tr key={`${s.machine}/${s.agent}/${s.session}`} className="border-b hover:bg-foreground/[0.03]">
              <td className="py-2.5 pr-3">
                <a href={pathOf(s)} className="flex min-w-0 flex-col gap-0.5 outline-none focus-visible:underline">
                  <span className="truncate">{s.title ?? s.session.slice(0, 8)}</span>
                  <span className="truncate text-meta text-muted-foreground">{[projectOf(s), agentName(s.agent), s.machine].filter(Boolean).join(" · ")}</span>
                </a>
              </td>
              <td className="hidden truncate py-2.5 pr-3 text-meta text-muted-foreground md:table-cell">{s.model ?? "—"}</td>
              <td className="py-2.5 pr-3 text-right text-meta tabular-nums" title={`${s.input.toLocaleString("en")} in (${s.cacheRead.toLocaleString("en")} cache read, ${s.cacheWrite.toLocaleString("en")} cache write), ${s.output.toLocaleString("en")} out`}>
                {tokens(s.input + s.output)}
              </td>
              <td className="hidden py-2.5 pr-3 text-right text-meta tabular-nums text-muted-foreground sm:table-cell" title={`${size(s.stored)} stored, ${s.files} files`}>
                {size(s.bytes)}
              </td>
              <td className="py-2.5 text-right text-meta text-muted-foreground">{s.last && Number.isFinite(Date.parse(s.last)) ? ago(Date.parse(s.last)) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sessions.length > shown && (
        <button type="button" className="mt-3 rounded-control px-2 py-1 text-meta text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground" onClick={() => setShown(shown + 200)}>
          {`Show ${Math.min(200, sessions.length - shown)} more`}
        </button>
      )}
      {!sessions.length && (
        <div className="mx-auto max-w-2xl py-10">
          <p className="pb-3 text-muted-foreground">No sessions yet.</p>
          <Import worker={worker} />
        </div>
      )}
    </div>
  );
}

/**
 * How sessions get here: the tracelake CLI, which the app publishes beside its DID document (manifest appos.cli), and
 * the one line that installs it and signs it in to this file by its address. An agent can run that line too: it prints
 * a link for the file's owner to approve, and waits.
 */
function Import({ worker }: { worker: LiveWorker }) {
  const [line, setLine] = useState<string | null>();
  useEffect(() => {
    let live = true;
    worker
      .info()
      .then(async (info) => {
        const { address } = info;
        // A build signed with its own did:key (dev, tests) publishes no CLI: the command alone, for a tracelake at hand.
        const got = address && ((await appos.cliLine("tracelake", ["login", address])) ?? `tracelake login ${address}`);
        if (live) setLine(got || null);
      })
      .catch(() => live && setLine(null));
    return () => {
      live = false;
    };
  }, [worker]);
  if (line === undefined) return null;
  return (
    <section aria-label="Import from your machine" className="flex flex-col gap-2 text-meta">
      <p>Import a machine's Claude Code and Antigravity sessions: in a terminal there (Node 22.18 or newer), run</p>
      {line ? <CommandLine line={line} /> : <p className="text-muted-foreground">This file has no address on its host yet, so the command can't name it.</p>}
      <p className="text-muted-foreground">
        It installs <code className="font-mono">tracelake</code> in ~/.local/bin and signs it in to this file only: open the link it prints and approve. Then run{" "}
        <code className="font-mono">tracelake import</code> whenever you like; it sends only what's new.
      </p>
    </section>
  );
}

function Tracelake({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const client = useStatewire<State | undefined, Commands>({ transport });
  const { state } = client;
  const place = usePlace();
  const session = place && state?.sessions.find((s) => s.machine === place.machine && s.agent === place.agent && s.session === place.session);
  const [importing, setImporting] = useState(false);
  return (
    <>
      <Bar>
        {place ? (
          <a href="/" className="-ml-2 inline-flex h-8 items-center gap-1 rounded-control px-2 text-muted-foreground outline-none hover:bg-foreground/[0.05] hover:text-foreground">
            <ChevronLeft aria-hidden className="size-4" />
            {NAME}
          </a>
        ) : (
          <h1 className="text-title">{NAME}</h1>
        )}
        <button
          type="button"
          aria-expanded={importing}
          className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-control px-2 text-meta text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground aria-expanded:bg-foreground/[0.05] aria-expanded:text-foreground"
          onClick={() => setImporting(!importing)}
        >
          <Terminal aria-hidden className="size-4" />
          Import
        </button>
      </Bar>
      {importing && (
        <div className="border-b px-gutter py-4">
          <div className="mx-auto max-w-5xl">
            <Import worker={worker} />
          </div>
        </div>
      )}
      <main className="px-gutter pb-10">
        {!state ? <Waiting connection={client.connection} /> : !place ? <Sessions state={state} worker={worker} /> : session ? <SessionPage key={pathOf(session)} worker={worker} session={session} /> : <p className="py-10 text-center text-muted-foreground">No such session.</p>}
      </main>
    </>
  );
}

/** While the sessions haven't come: a loading line, or why they can't and a way to try again. */
function Waiting({ connection }: { connection: ReturnType<typeof useStatewire<State | undefined, Commands>>["connection"] }) {
  if (!connection.degraded) {
    return (
      <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        Loading the sessions…
      </p>
    );
  }
  const stopped = connection.status === "stopped";
  const said = stopped ? connection.message : (connection.message ?? connection.lastError);
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      <p>{stopped ? "The sessions didn't load." : "Can't reach this file. Trying again…"}</p>
      {said && <p className="text-meta text-muted-foreground">{said}</p>}
      <Button className="mt-1" variant="outline" size="sm" onClick={() => connection.reconnect()}>
        <RotateCcw />
        Try again
      </Button>
    </div>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">{children}</header>;
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  return (
    <div className="text-body">
      {worker ? (
        <Tracelake worker={worker} />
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

/** The file appOS opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Tracelake" }))?.ids[0];
  } catch (e) {
    return { problem: `Open ${NAME} from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: `Open a ${NAME} file from appOS's Home.` };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
