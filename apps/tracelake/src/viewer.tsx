// One session, read as a trajectory and drawn with @assistant-ui/trajectory's transcript: its raw files fetched as the
// file keeps them (zstd frames), decompressed, converted by @assistant-ui/trajectory, and the document handed to its
// transcript (the run as a chat: what was said, each tool call with its response a click away, sub-agents under the
// call that started them, and the run's totals). The session's own log and its small parts draw first; its sub-agents' logs, which can be most of a
// long session's bytes, load after and the page draws again with them. Leaving the page stops it all: the downloads
// are aborted and nothing more is converted. Nothing here reads the raw files. A viewer gets the files with secrets and
// personal details taken out by the file (backend/src/redact.ts), as text, and the page says so. Its machine's
// importer or the owner can delete it, after a confirm.
import type { TrajectoryDocument } from "@assistant-ui/trajectory";
import { TrajectoryTranscript } from "@assistant-ui/trajectory/react";
import { Boundary } from "alto-ui/boundary";
import { type LiveWorker } from "@alto-os/sdk";
import { Button, confirm } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { useEffect, useState } from "react";
import { rawText, sessionFiles } from "../shared/read";
import type { Part, Session } from "../backend/src/store";
import { agentName, count, projectOf, size, when } from "../shared/words";

async function fetchJson<T>(worker: LiveWorker, path: string, signal: AbortSignal): Promise<T> {
  const res = await worker.fetch(path, { signal });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Couldn't load the session (${res.status}). Reload to try again.`);
  return (await res.json()) as T;
}

/** One raw file's text: its blob's frames, decompressed; for a viewer, the redacted text the file answers. */
async function raw(worker: LiveWorker, part: Part, signal: AbortSignal): Promise<string> {
  const res = await worker.fetch(`/api/raw/${part.key}`, { signal });
  if (!res.ok) throw new Error(`Couldn't load ${part.path} (${res.status}). Reload to try again.`);
  if (res.headers.get("content-type")?.startsWith("text/plain")) return res.text();
  const bytes = new Uint8Array(await res.arrayBuffer());
  signal.throwIfAborted();
  return rawText(bytes);
}


/** The files of a session, eight fetched at a time, into `texts`. */
async function fetchAll(worker: LiveWorker, parts: Part[], texts: Map<string, string>, signal: AbortSignal) {
  for (let i = 0; i < parts.length; i += 8) {
    const batch = parts.slice(i, i + 8);
    (await Promise.all(batch.map((p) => raw(worker, p, signal)))).forEach((t, j) => texts.set(batch[j]!.path, t));
  }
}

/**
 * The session's trajectory document, shown twice: from its own log and every part that isn't another log or a database,
 * with how many sub-agents' logs are still to come, then from all of them. A sub-agent's log that fails to load leaves
 * the first one shown, with the problem above it. Once `signal` aborts, its downloads stop and nothing more is converted
 * or shown: it rejects with the signal's reason. `says` hears, with the files, whether this person may delete it and
 * whether they read it redacted.
 */
async function load(worker: LiveWorker, session: Session, signal: AbortSignal, show: (document: TrajectoryDocument, pending: number) => void, says: (may: { deletable: boolean; redacted: boolean }) => void) {
  const q = new URLSearchParams({ machine: session.machine, agent: session.agent, session: session.session });
  const { files: parts, deletable, redacted = false } = await fetchJson<{ files: Part[]; deletable: boolean; redacted?: boolean }>(worker, `/api/session?${q}`, signal);
  says({ deletable, redacted });
  const files = sessionFiles(session.agent, parts);
  if (!files) throw new Error(`Tracelake has no converter for ${session.agent}.`);
  const { converter, first, later } = files;
  const texts = new Map<string, string>();
  await fetchAll(worker, first, texts, signal);
  signal.throwIfAborted();
  show(converter.convert(texts), later.length);
  if (!later.length) return;
  await fetchAll(worker, later, texts, signal);
  signal.throwIfAborted();
  show(converter.convert(texts), 0);
}

/** `onDeleted`: where the page goes once the session is gone. */
export function SessionPage({ worker, session, onDeleted }: { worker: LiveWorker; session: Session; onDeleted: () => void }) {
  const [shown, setShown] = useState<{ document: TrajectoryDocument; pending: number }>();
  const [problem, setProblem] = useState<string>();
  /** Whether this person may delete it: its machine's importer, or the owner (the file says, with its files). */
  const [canDelete, setCanDelete] = useState(false);
  /** Whether this person reads it redacted: a viewer (the file says, with its files). */
  const [redacted, setRedacted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  async function remove() {
    // An answer that comes late moves no page opened since, and another may open under the question.
    const at = location.pathname;
    if (!(await confirm({ title: "Delete this session?", text: "Its files leave this file for everyone, and imports won't bring it back.", action: "Delete" }))) return;
    setDeleting(true);
    const q = new URLSearchParams({ machine: session.machine, agent: session.agent, session: session.session });
    try {
      const res = await worker.fetch(`/api/session?${q}`, { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `${res.status}`);
      if (location.pathname === at) onDeleted();
    } catch (e) {
      setProblem(errorText(e));
      setDeleting(false);
    }
  }
  // Again when an import changes the session (its row's updated: a file rewritten at the same size, tokens and times
  // too): the load before it is aborted, so the transcript and the list's row describe the same import.
  useEffect(() => {
    const gone = new AbortController();
    setProblem(undefined);
    load(worker, session, gone.signal, (document, pending) => setShown({ document, pending }), (may) => (setCanDelete(may.deletable), setRedacted(may.redacted))).catch((e) => !gone.signal.aborted && setProblem(errorText(e)));
    return () => gone.abort();
  }, [worker, session.machine, session.agent, session.session, session.bytes, session.stored, session.input, session.output, session.title, session.first, session.last, session.updated]);

  return (
    <div className="mx-auto flex max-w-4xl min-w-0 flex-col">
      <div className="flex flex-col gap-1 py-5">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-title break-words">{session.title ?? session.session}</h2>
          {canDelete && (
            <Button variant="ghost" size="sm" disabled={deleting} className="-my-1 text-muted-foreground" onClick={() => void remove()}>
              {deleting ? "Deleting" : "Delete"}
            </Button>
          )}
        </div>
        <p className="flex flex-wrap gap-x-3 text-meta text-muted-foreground">
          <span>{[projectOf(session), agentName(session.agent), session.machine].filter(Boolean).join(" · ")}</span>
          {session.first && <span>{when(session.first)}</span>}
          <span>{`${size(session.bytes)} in ${count(session.files, "file")}`}</span>
        </p>
        {session.cwd && <p className="truncate font-mono text-meta text-muted-foreground">{session.cwd}</p>}
        {redacted && <p className="text-meta text-muted-foreground">You're a viewer of this file: secrets and personal details it finds are hidden, shown as [secret:…].</p>}
      </div>
      {problem && <ErrorLine className="py-5 text-center">{problem}</ErrorLine>}
      {!shown ? (
        !problem && <p className="py-10 text-center text-muted-foreground">Reading the session…</p>
      ) : (
        <article aria-label="Trace" className="flex min-w-0 flex-col gap-6 pb-5">
          {shown.pending > 0 && !problem && <p className="text-meta text-muted-foreground">{`Reading ${shown.pending === 1 ? "a sub-agent's log" : `${shown.pending} sub-agents' logs`}…`}</p>}
          <Boundary of={shown.document}>
            <TrajectoryTranscript document={shown.document} />
          </Boundary>
        </article>
      )}
    </div>
  );
}
