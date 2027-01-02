// Tracelake's page: the file's sessions, live as the tracelake CLI imports them, and each session as its
// trajectory. The list is the file's Statewire state (backend/src/host.ts). Opening a session fetches its raw files
// (zstd frames, as the file keeps them), decompresses them here and converts them with @assistant-ui/trajectory, so what you
// read is always made by the newest converter from the bytes the agent wrote. Sub-agents' logs load when opened.
// Drawn with alto-ui; a session (viewer.tsx) with @assistant-ui/trajectory's transcript.
//
// Where the page is: / the sessions, /s/<machine>/<agent>/<session> one session. Real paths, so Alto's address bar
// shows them and a reload or a copied link lands on the same session.
import "./styles.css";
import { alto, CloudError, type LiveWorker, type LiveWorkerInfo } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Button, cn } from "alto-ui";
import { ChevronLeft, Terminal } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useStatewire } from "statewire";
import { CliLoginLine, useCliLogin } from "../../shared/cli-login";
import { showApp } from "../../shared/show-app";
import { openPage, usePlace as usePlaceAt } from "../../shared/place";
import manifest from "../manifest.json";
import type { Commands, State } from "../backend/src/host";
import type { Session } from "../backend/src/store";
import { SessionPage } from "./viewer";
import { ago } from "alto-ui/ago";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { SocketWarning } from "alto-ui/kit/toasts";
import { Waiting } from "alto-ui/live";
import { useMinute } from "alto-ui/use-minute";
import { keepPlaces, type Places } from "alto-ui/places";
import { newestFirst } from "../shared/read";
import { agentName, count, projectOf, size, tokens } from "../shared/words";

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
 * The owner's ask for more room (alto.requestStorage): double it (5 GB at
 * least), up to the most the host gives. Asked once by itself when the page opens on a file 90% full; after that, on
 * the button. A host that gives no more (the personal host: 1 GB) says so, and imports go on until the file is full.
 */
function MakeRoom({ room, used, onMost, onGrant }: { room: Room; used: number; onMost: (most: number) => void; onGrant: () => void }) {
  const [problem, setProblem] = useState<string>();
  const [asked, setAsked] = useState(false);
  const want = Math.min(room.most, Math.max(5 * GB, room.bytes * 2));
  const ask = () => {
    setAsked(true);
    alto.requestStorage(want).then(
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
      {problem && <ErrorLine>{problem}</ErrorLine>}
    </>
  );
}


type Place = { machine: string; agent: string; session: string } | undefined;
const placeOf = (path: string): Place => {
  const m = /^\/s\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
  return m ? { machine: decodeURIComponent(m[1]!), agent: decodeURIComponent(m[2]!), session: decodeURIComponent(m[3]!) } : undefined;
};
const pathOf = (s: Pick<Session, "machine" | "agent" | "session">) => `/s/${encodeURIComponent(s.machine)}/${encodeURIComponent(s.agent)}/${encodeURIComponent(s.session)}`;
const usePlace = (): Place => usePlaceAt(placeOf);

function Sessions({ state, worker, shown, onMore, places }: { state: State; worker: LiveWorker; shown: number; onMore: () => void; places: Places }) {
  useMinute();
  useLayoutEffect(() => void places.goToPlace(), [places]);
  const [room, setMost, reloadRoom] = useRoom(worker);
  const sessions = newestFirst(state.sessions);
  const full = room ? Math.max(state.stored / room.bytes, state.blobs / room.blobs) : 0;
  return (
    <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-4 text-meta text-muted-foreground">
        <span>{count(sessions.length, "session")}</span>
        {room ? (
          <>
            <span>{`${size(state.stored)} of ${size(room.bytes)} stored, ${state.blobs.toLocaleString("en")} of ${room.blobs.toLocaleString("en")} files`}</span>
            <span aria-hidden className="h-1.5 w-24 overflow-hidden rounded-full bg-foreground/[0.08]">
              <span className={cn("block h-full rounded-full", full > 0.9 ? "bg-destructive" : "bg-foreground/40")} style={{ width: `${Math.min(100, full * 100)}%` }} />
            </span>
            {room.owner && full > 0.8 && <MakeRoom room={room} used={state.stored} onMost={setMost} onGrant={reloadRoom} />}
          </>
        ) : (
          <span>{`${size(state.stored)} stored, ${count(state.blobs, "file")}`}</span>
        )}
      </div>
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
              <td className="hidden truncate py-2.5 pr-3 text-meta text-muted-foreground md:table-cell">{s.model}</td>
              <td className="py-2.5 pr-3 text-right text-meta tabular-nums" title={`${s.input.toLocaleString("en")} in (${s.cacheRead.toLocaleString("en")} cache read, ${s.cacheWrite.toLocaleString("en")} cache write), ${s.output.toLocaleString("en")} out`}>
                {tokens(s.input + s.output)}
              </td>
              <td className="hidden py-2.5 pr-3 text-right text-meta tabular-nums text-muted-foreground sm:table-cell" title={`${size(s.stored)} stored, ${count(s.files, "file")}`}>
                {size(s.bytes)}
              </td>
              <td className="py-2.5 text-right text-meta text-muted-foreground">{s.last && Number.isFinite(Date.parse(s.last)) ? ago(Date.parse(s.last)) : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sessions.length > shown && (
        <button type="button" className="mt-3 rounded-control px-2 py-1 text-meta text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground" onClick={onMore}>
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
 * How sessions get here: the tracelake CLI, which the app publishes beside its DID document (manifest alto.cli), and
 * the one line that installs it and signs it in to this file by its address. An agent can run that line too: it prints
 * a link for the file's owner to approve, and waits.
 */
function Import({ worker }: { worker: LiveWorker }) {
  const login = useCliLogin(worker, "tracelake");
  if (login === undefined) return null;
  return (
    <section aria-label="Import from your machine" className="flex flex-col gap-2 text-meta">
      <p>Import a machine's Claude Code and Antigravity sessions{login?.line ? ": in a terminal there (Node 22.18 or newer), run" : "."}</p>
      <CliLoginLine login={login}>
        <p className="text-muted-foreground">
          It installs <code className="font-mono">tracelake</code> in ~/.local/bin and signs it in to this file only: open the link it prints and approve. Then run{" "}
          <code className="font-mono">tracelake import</code> whenever you like; it sends only what's new.
        </p>
      </CliLoginLine>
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
  // Kept here, not in the list: a session takes the list's place, and Back needs the same rows to go where you were.
  const [shown, setShown] = useState(200);
  // Where each history entry was left: in a frame WebKit doesn't take the list back there by itself.
  const [places] = useState(() => keepPlaces({ key: `tracelake:places:${worker.id}`, page: () => location.pathname }));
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
      {state && <SocketWarning connection={client.connection} />}
      <main className="px-gutter pb-10">
        {!state ? <Waiting connection={client.connection} worker={worker} loading="Loading the sessions…" failed="The sessions didn't load." /> : !place ? <Sessions state={state} worker={worker} shown={shown} onMore={() => setShown(shown + 200)} places={places} /> : session ? <SessionPage key={pathOf(session)} worker={worker} session={session} onDeleted={() => openPage("/")} /> : <p className="py-10 text-center text-muted-foreground">No such session.</p>}
      </main>
    </>
  );
}

function Bar({ children }: { children: ReactNode }) {
  return <header className="sticky top-0 z-10 flex h-bar items-center gap-2 border-b bg-background px-gutter">{children}</header>;
}

showApp(
  "Tracelake",
  `Open a ${NAME} file from Alto's Home.`,
  (worker) => (
    <div className="text-body">
      <Tracelake worker={worker} />
    </div>
  ),
  (why) => (
    <div className="text-body">
      <Bar>
        <h1 className="text-title">{NAME}</h1>
      </Bar>
      <div className="py-10 text-center text-muted-foreground">{why}</div>
    </div>
  ),
  { Button, className: "mt-4" },
);
