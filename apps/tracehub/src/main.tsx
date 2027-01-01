// TraceHub's page: one host's repositories, each repository's traces, and a trace: each of its sessions turned into
// a trajectory and drawn with its transcript (@assistant-ui/trajectory), as Tracelake draws one. The host is the file's LiveWorker (backend/index.ts); the tracehub CLI uploads to the file's address.
// The app serves that CLI (manifest alto.cli, cli/vite.config.ts), and the page shows the line that installs it.
// Drawn with alto-ui, as nomOS and the Board are. Addresses: #/<owner>/<repo> and #/<owner>/<repo>/<trace id>.
// The CLI writes a trace's into commits as the host answers it, /t/<owner>/<repo>/<trace id>, and that opens the same page.
import { AppName } from "alto-ui/app-name";
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { fromTracehub } from "@assistant-ui/trajectory/convert";
import { TrajectoryTranscript } from "@assistant-ui/trajectory/react";
import { Boundary } from "alto-ui/boundary";
import { shortDayTime } from "alto-ui/by-day";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { Notice } from "alto-ui/kit/notice";
import { newFile } from "alto-ui/new-file";
import { onPageBack } from "alto-ui/on-page-away";
import { keepPlaces, type Places } from "alto-ui/places";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  PANEL,
} from "alto-ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { CliLoginLine, useCliLogin } from "../../shared/cli-login";
import { showApp } from "../../shared/show-app";
import type { TraceDocument, TraceSession } from "../upstream/src/protocol/pages";
import { traceDocument, type StoredTrace } from "../upstream/tracehub/src/storage/traces";
import type { HostSummary, Person, TraceListItem } from "../shared/api";
import { gunzip } from "../shared/gzip";

const MUTED = "text-muted-foreground";

type Place = { owner?: string; repo?: string; trace?: string };
const place = (): Place => {
  const [owner, repo, trace] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  return { ...(owner && repo ? { owner, repo } : {}), ...(owner && repo && trace ? { trace } : {}) };
};
/** Goes from a trace's link in a commit to its page here. */
const fromLink = () => {
  const [, trace] = /^\/t(\/[^/]+\/[^/]+\/[^/]+?)(?:\.json)?\/?$/.exec(location.pathname) ?? [];
  if (trace) history.replaceState(history.state, "", `/#${trace}`);
};
// Before the page looks where it is (usePlace).
addEventListener("popstate", fromLink);
fromLink();
// Alto's shell moves the page with pushState and a popstate, a link with a hashchange: either is a new place.
const usePlace = () =>
  useSyncExternalStore(
    (f) => (addEventListener("hashchange", f), addEventListener("popstate", f), () => (removeEventListener("hashchange", f), removeEventListener("popstate", f))),
    () => location.hash,
  );
const go = (...parts: string[]) => (location.hash = parts.length ? `/${parts.map(encodeURIComponent).join("/")}` : "");

/** The host's answer. A refusal throws what the host says of it. */
async function answer(worker: LiveWorker, path: string, init?: RequestInit): Promise<Response> {
  const res = await worker.fetch(`api${path}`, init);
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `The host answered ${res.status}.`);
  return res;
}
async function read<T>(worker: LiveWorker, path: string, init?: RequestInit): Promise<T> {
  return (await (await answer(worker, path, init)).json()) as T;
}

let githubAsked: Promise<unknown> | undefined;
/**
 * The host, once this person's GitHub can be asked: it shows a repository's traces to people with write access to it
 * there (backend/access.ts). One GitHub call from the page first has Alto offer Connect GitHub when none is connected,
 * and ask whether TraceHub may use it, an answer the host and the CLI follow from then on.
 */
async function hostOf(worker: LiveWorker): Promise<HostSummary> {
  await (githubAsked ??= alto.github.fetch("/user").catch((e: unknown) => {
    githubAsked = undefined;
    throw e;
  }));
  return read<HostSummary>(worker, "/host");
}

const when = (at: string) => shortDayTime(Date.parse(at));
const nameOf = (people: Person[], id: string) => people.find((p) => p.id === id)?.name ?? "Someone";
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

function Connect({ login }: { login: ReturnType<typeof useCliLogin> }) {
  if (login === undefined) return null;
  return (
    <div className={`${PANEL} my-4 text-meta`}>
      <p className="mb-2 font-medium text-body">Upload traces here from the tracehub CLI</p>
      <CliLoginLine login={login} before={<p className="mb-2">In a terminal (Node 22.13 or newer), run</p>}>
        <p className="mt-2">
          It installs tracehub in ~/.local/bin and sets it up for this file: sign in to GitHub, allow the CLI in the browser, and install its Git hooks. Your next push uploads the traces of its commits here.{" "}
          <code className="font-mono">tracehub upgrade</code> updates it from this app.
        </p>
      </CliLoginLine>
      <p className={`mt-2 ${MUTED}`}>People this file is shared with can read a repository's traces if they have write access to it on GitHub. Uploading also needs edit access to this file.</p>
    </div>
  );
}

function Repos({ host, login, places }: { host: HostSummary; login: ReturnType<typeof useCliLogin>; places?: Places }) {
  useLayoutEffect(() => void places?.goToPlace(), [places]);
  return (
    <>
      {host.repos.map((r) => (
        <button key={`${r.owner}/${r.repo}`} className="-mx-2 flex w-[calc(100%+1rem)] items-baseline gap-3 border-b px-2 py-2.5 text-left hover:bg-foreground/[0.03]" onClick={() => go(r.owner, r.repo)}>
          <span className="min-w-0 flex-1 truncate font-medium">
            {r.owner}/{r.repo}
          </span>
          <span className={`text-meta ${MUTED}`}>
            {r.traces} {r.traces === 1 ? "trace" : "traces"}
            {host.isOwner && ` · ${size(r.bytes)}`} · {when(r.latest)}
          </span>
        </button>
      ))}
      {!host.repos.length && <p className={`pt-6 ${MUTED}`}>No traces here yet.</p>}
      {host.isOwner && host.repos.length > 0 && <p className={`pt-3 text-meta ${MUTED}`}>Sizes are what each repository takes of this file. When it's full, uploads stop: open a repository to delete its traces.</p>}
      <Connect login={login} />
    </>
  );
}

function Traces({ worker, host, owner, repo, places }: { worker: LiveWorker; host: HostSummary; owner: string; repo: string; places?: Places }) {
  const [traces, setTraces] = useState<TraceListItem[]>();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  /** The owner's delete waiting for a yes: one trace, or all that were listed as they pressed Delete all. */
  const [asked, setAsked] = useState<TraceListItem | TraceListItem[]>();
  const [deleteProblem, setDeleteProblem] = useState<string>();
  const readable = host.repos.find((r) => r.owner === owner && r.repo === repo)?.readable ?? true;
  async function remove(which: TraceListItem | TraceListItem[]) {
    setDeleteProblem(undefined);
    try {
      if (Array.isArray(which)) {
        // Those the question counted. One uploaded since stays, and the list read again shows it.
        await read(worker, `/repos/${owner}/${repo}/traces`, { method: "DELETE", body: JSON.stringify({ traces: which.map((t) => t.traceId) }) });
        setTraces(undefined);
        setProblem(undefined);
        return setTries((n) => n + 1);
      }
      await read(worker, `/repos/${owner}/${repo}/traces/${which.traceId}`, { method: "DELETE" });
      setTraces((t) => t?.filter((x) => x.traceId !== which.traceId));
      // A list asked for before the delete may still have it: that answer is dropped.
      setTries((n) => n + 1);
    } catch (e) {
      setDeleteProblem(errorText(e));
    }
  }
  // The rows are read again on the way back: only then is there a place to go to. Once: Delete all reads them again too.
  const placed = useRef(false);
  useLayoutEffect(() => {
    if (!traces || !places || placed.current) return;
    placed.current = true;
    places.goToPlace();
  }, [places, !traces]);
  // The CLI uploads while the page is left open: what it lists is read again on coming back.
  useEffect(() => onPageBack(() => setTries((n) => n + 1)), []);
  useEffect(() => {
    // What was read stays on the page while it is read again. One that works clears the last failure.
    let live = true;
    read<TraceListItem[]>(worker, `/repos/${owner}/${repo}/traces`).then(
      (t) => live && (setTraces(t), setProblem(undefined)),
      (e) => live && setProblem(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [worker, owner, repo, tries]);
  if (problem && !traces) return <div className="py-6"><Notice tone="problem" title="Couldn't read these traces" action={{ label: "Try again", run: () => setTries(tries + 1) }}>{problem}</Notice></div>;
  if (!traces) return null;
  return (
    <>
      {host.isOwner && traces.length > 0 && (
        <div className={`flex items-center gap-3 border-b py-2.5 text-meta ${MUTED}`}>
          <span className="flex-1">
            {readable ? "As this file's owner, you can delete any trace here, whoever uploaded it, to make room." : `You have no write access to ${owner}/${repo} on GitHub: as this file's owner, you can delete its traces but not read them.`}
          </span>
          <Button variant="destructive" size="sm" onClick={() => setAsked(traces)}>
            Delete all
          </Button>
        </div>
      )}
      {problem && <ErrorLine className="py-2.5">Couldn't update this list. {problem}</ErrorLine>}
      {deleteProblem && <ErrorLine className="py-2.5">{deleteProblem}</ErrorLine>}
      {traces.map((t) => (
        <div key={t.traceId} className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 border-b px-2 hover:bg-foreground/[0.03]">
          <button className="min-w-0 flex-1 py-2.5 text-left" onClick={() => go(owner, repo, t.traceId)}>
            <span className="block truncate font-medium">{("title" in t && t.title) || `Trace ${t.traceId}`}</span>
            <span className={`block text-meta ${MUTED}`}>
              {t.uploaders.map((u) => nameOf(host.people, u)).join(", ")}
              {"agents" in t && (
                <>
                  {" "}
                  · {t.agents.join(", ")} · {t.sessions} {t.sessions === 1 ? "session" : "sessions"}
                  {t.commits.length > 0 && <span className="font-mono"> · {t.commits.map((c) => c.slice(0, 7)).join(" ")}</span>}
                </>
              )}{" "}
              · {when(t.committedAt)}
            </span>
          </button>
          {host.isOwner && (
            <Button variant="ghost" size="sm" aria-label={`Delete ${("title" in t && t.title) || `trace ${t.traceId}`}`} onClick={() => setAsked(t)}>
              Delete
            </Button>
          )}
        </div>
      ))}
      {!traces.length && <p className={`pt-6 ${MUTED}`}>No traces of {owner}/{repo} here.</p>}
      <AlertDialog open={asked !== undefined} onOpenChange={(open) => !open && setAsked(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {!Array.isArray(asked) ? "Delete this trace?" : asked.length === 1 ? `Delete the only trace of ${owner}/${repo}?` : `Delete all ${asked.length} traces of ${owner}/${repo}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {Array.isArray(asked) && asked.length > 1
                ? "This deletes every session of these traces, whoever uploaded them, and frees their space. You can't undo this, but uploaders can upload them again."
                : "This deletes every session of this trace, whoever uploaded it, and frees its space. You can't undo this, but uploaders can upload it again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => asked && void remove(asked)}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** A trace's document, built here from its sessions (each read on its own: a request through Alto carries 1 MB). */
async function traceOf(worker: LiveWorker, owner: string, repo: string, traceId: string): Promise<{ doc: TraceDocument; unread: string[]; why?: string }> {
  const { names } = await read<{ names: string[] }>(worker, `/repos/${owner}/${repo}/traces/${traceId}`);
  // No rows at all: never uploaded, or its owner deleted it. A retraction keeps tombstones, so it has names.
  if (!names.length) throw new Error("This trace isn't here. It may have been deleted.");
  const reads = await Promise.allSettled(
    names.map(async (name) => {
      const res = await answer(worker, `/repos/${owner}/${repo}/traces/${traceId}/sessions/${encodeURIComponent(name)}`);
      return JSON.parse((await gunzip(new Uint8Array(await res.arrayBuffer())))!) as StoredTrace;
    }),
  );
  // One that can't be read leaves the others on the page.
  const sessions = reads.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = reads.find((r) => r.status === "rejected");
  if (failed && !sessions.length) throw failed.reason;
  const latest = sessions.map((s) => ("retractedAt" in s ? (s.retractedAt as string) : s.uploadedAt)).sort().at(-1) ?? new Date().toISOString();
  return { doc: traceDocument({ owner, repo }, traceId, sessions, new Date(latest)), unread: names.filter((_, i) => reads[i]!.status === "rejected"), why: failed && errorText(failed.reason) };
}

/** A session's transcript, made and drawn here so that a Boundary round it has both. */
function Transcript({ session }: { session: TraceSession }) {
  const document = useMemo(() => fromTracehub(session), [session]);
  return <TrajectoryTranscript document={document} />;
}

/** One session of a trace: who uploaded it (an Alto person) and when, then its trajectory as a chat. */
function SessionView({ session, people }: { session: TraceSession; people: Person[] }) {
  const person = people.find((p) => p.id === session.uploader.id);
  return (
    <section aria-label={session.title ?? session.name} className="flex min-w-0 flex-col gap-6 pb-8">
      <p className={`flex items-center gap-2 text-meta ${MUTED}`}>
        {person?.image && <img src={person.image} alt="" className="size-5 rounded-full" />}
        <span>
          {person?.name ?? session.uploader.name} · uploaded {when(session.uploadedAt)}
        </span>
      </p>
      <Boundary of={session}>
        <Transcript session={session} />
      </Boundary>
    </section>
  );
}

function Trace({ worker, host, owner, repo, trace }: { worker: LiveWorker; host: HostSummary; owner: string; repo: string; trace: string }) {
  const [found, setFound] = useState<{ doc: TraceDocument; unread: string[]; why?: string }>();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    // A read since asked for again is dropped. What was read stays on the page while it is.
    let live = true;
    setProblem(undefined);
    traceOf(worker, owner, repo, trace).then(
      (r) => live && setFound(r),
      (e) => live && setProblem(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [worker, owner, repo, trace, tries]);
  if (problem && !found) return <div className="mx-auto max-w-3xl px-gutter py-6"><Notice tone="problem" title="Couldn't read this trace" action={{ label: "Try again", run: () => setTries(tries + 1) }}>{problem}</Notice></div>;
  if (!found) return <p className={`py-10 text-center ${MUTED}`}>Reading the trace…</p>;
  if (!found.doc.sessions.length && !found.unread.length) return <ErrorLine className="mx-auto max-w-3xl px-gutter py-6">Its author retracted this trace.</ErrorLine>;
  return (
    <div className="mx-auto flex max-w-4xl min-w-0 flex-col px-gutter pt-5">
      {found.doc.sessions.map((s) => (
        <Boundary key={s.id} of={s}>
          <SessionView session={s} people={host.people} />
        </Boundary>
      ))}
      {found.unread.length > 0 && (
        <div className="pb-8">
          <Notice tone="problem" title={found.unread.length > 1 ? `${found.unread.length} sessions couldn't be read` : "A session couldn't be read"} action={{ label: "Try again", run: () => setTries(tries + 1) }}>
            {found.unread.join(", ")}
            <p>{problem ?? found.why}</p>
          </Notice>
        </div>
      )}
    </div>
  );
}

function Host({ worker }: { worker: LiveWorker }) {
  usePlace();
  const { owner, repo, trace } = place();
  const [host, setHost] = useState<HostSummary>();
  const login = useCliLogin(worker, "tracehub", ["setup", "--host"]);
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  // Where each history entry was left: the browser doesn't take an element back there. One `main` is the box that
  // scrolls for all three views.
  const [places, setPlaces] = useState<Places>();
  const box = useCallback(
    (scroller: HTMLElement | null) => {
      if (!scroller) return;
      const kept = keepPlaces({ key: `tracehub:places:${worker.id}`, page: () => location.hash, scroller });
      setPlaces({
        ...kept,
        // The box still stands where the view before left it: a new visit starts at its top.
        goToPlace() {
          const went = kept.goToPlace();
          if (!went) scroller.scrollTo({ top: 0, behavior: "instant" });
          return went;
        },
      });
      return () => kept.stop();
    },
    [worker],
  );
  useEffect(() => onPageBack(() => setTries((n) => n + 1)), []);
  useEffect(() => {
    // Only the latest read answers: an older one landing late changes nothing. One that works clears the last failure.
    let latest = true;
    hostOf(worker).then(
      (h) => {
        if (!latest) return;
        setHost(h);
        setProblem(undefined);
      },
      (e) => latest && setProblem(errorText(e)),
    );
    return () => {
      latest = false;
    };
  }, [worker, owner, repo, tries]);
  return (
    <div className="flex h-dvh flex-col text-body">
      <header className="flex h-bar shrink-0 items-center gap-2 border-b bg-background px-gutter">
        <button className="text-title" onClick={() => go()}>
          <AppName />
        </button>
        {owner && repo && (
          <>
            <span className={MUTED}>/</span>
            <button className={trace ? MUTED : ""} onClick={() => go(owner, repo)}>
              {owner}/{repo}
            </button>
          </>
        )}
        {trace && (
          <>
            <span className={MUTED}>/</span>
            <span className="font-mono text-meta">{trace}</span>
            <a className={`ml-auto text-meta ${MUTED}`} href={`https://github.com/${owner}/${repo}`} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </>
        )}
      </header>
      {/* A failed refresh over a host already read keeps showing it. */}
      {problem && !host ? (
        <div className="mx-auto w-full max-w-3xl px-gutter py-6">
          <Notice tone="problem" title="Couldn't read this host" action={{ label: "Try again", run: () => setTries(tries + 1) }}>{problem}</Notice>
        </div>
      ) : !host ? null : owner && repo && trace ? (
        <main ref={box} className="min-h-0 flex-1 overflow-auto">
          <Trace key={`${owner}/${repo}/${trace}`} worker={worker} host={host} owner={owner} repo={repo} trace={trace} />
        </main>
      ) : (
        <main ref={box} className="mx-auto w-full max-w-3xl flex-1 overflow-auto px-gutter">
          {owner && repo ? <Traces key={`${owner}/${repo}`} worker={worker} host={host} owner={owner} repo={repo} places={places} /> : (
            <>
              {problem && <ErrorLine className="py-2.5">Couldn't update this list. {problem}</ErrorLine>}
              <Repos host={host} login={login} places={places} />
            </>
          )}
        </main>
      )}
    </div>
  );
}

function Start({ why }: { why: ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-gutter py-10 text-body">
      <h1 className="text-title"><AppName /></h1>
      <div className={`py-3 ${MUTED}`}>{why}</div>
      <Button variant="secondary" onClick={() => void newFile()}>
        New TraceHub host
      </Button>
    </div>
  );
}

showApp(
  "Host",
  "Each TraceHub host is a file in Alto, on a server: make one, or open one shared with you.",
  (worker) => <Host worker={worker} />,
  (why) => <Start why={why} />,
  { Button, className: "mt-4" },
);
