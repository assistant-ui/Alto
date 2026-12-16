// One session, read as ATIF and drawn with atif-ui, as Bakeoff draws a run's trace: its raw files fetched as the file
// keeps them (zstd frames), decompressed, converted by packages/atif, and the document handed to atif-ui's header,
// waterfall (a row for each thing the agent did, sub-agents nested under the call that started them) and trace
// (every turn: what was said as Markdown, each tool call with its shell command laid out by cmdfold). The session's own
// log and its small parts draw first; its sub-agents' logs, which can be most of a long session's bytes, load after
// and the page draws again with them. Leaving the page stops it all: the downloads are aborted and nothing more is
// converted. Nothing here reads the raw files. Its machine's importer or the owner can delete it, after a confirm.
import { converters } from "atif";
import type { AtifTrajectoriesDocument } from "atif-ui/atif";
import { AtifTrace } from "atif-ui/trace";
import { AtifTraceHeader } from "atif-ui/trace-header";
import { AtifWaterfall } from "atif-ui/waterfall";
import { CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button, confirm } from "appos-ui";
import { Markdown } from "appos-ui/markdown";
import { fold } from "cmdfold";
import { decompress } from "fzstd";
import { useEffect, useState } from "react";
import type { Part, Session } from "../backend/src/store";
import { agentName, count, projectOf, size, when } from "./words";

const decoder = new TextDecoder();

async function fetchJson<T>(worker: LiveWorker, path: string, signal: AbortSignal): Promise<T> {
  const res = await worker.fetch(path, { signal });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `Couldn't load the session (${res.status}). Reload to try again.`);
  return (await res.json()) as T;
}

/** One raw file's text: its blob's frames, decompressed. */
async function raw(worker: LiveWorker, part: Part, signal: AbortSignal): Promise<string> {
  const res = await worker.fetch(`/api/raw/${part.key}`, { signal });
  if (!res.ok) throw new Error(`Couldn't load ${part.path} (${res.status}). Reload to try again.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  signal.throwIfAborted();
  return decoder.decode(decompress(bytes));
}

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

const markdown = (text: string) => <Markdown text={text} />;

/** The files of a session, eight fetched at a time, into `texts`. */
async function fetchAll(worker: LiveWorker, parts: Part[], texts: Map<string, string>, signal: AbortSignal) {
  for (let i = 0; i < parts.length; i += 8) {
    const batch = parts.slice(i, i + 8);
    (await Promise.all(batch.map((p) => raw(worker, p, signal)))).forEach((t, j) => texts.set(batch[j]!.path, t));
  }
}

/**
 * The session's ATIF document, shown twice: from its own log and every part that isn't another log or a database,
 * with how many sub-agents' logs are still to come, then from all of them. A sub-agent's log that fails to load leaves
 * the first one shown, with the problem above it. Once `signal` aborts, its downloads stop and nothing more is converted
 * or shown: it rejects with the signal's reason. `deletable` hears, with the files, whether this person may delete it.
 */
async function load(worker: LiveWorker, session: Session, signal: AbortSignal, show: (document: AtifTrajectoriesDocument, pending: number) => void, deletable: (yes: boolean) => void) {
  const q = new URLSearchParams({ machine: session.machine, agent: session.agent, session: session.session });
  const { files: parts, deletable: may } = await fetchJson<{ files: Part[]; deletable: boolean }>(worker, `/api/session?${q}`, signal);
  deletable(may);
  const converter = converters[session.agent];
  if (!converter) throw new Error(`Tracelake has no converter for ${session.agent}.`);
  const wanted = parts.filter((p) => converter.roleOf(p.path) && !/\.db(-wal)?$/.test(p.path));
  const later = wanted.filter((p) => converter.roleOf(p.path)!.role === "part" && converter.roleOf(p.path)!.log);
  const texts = new Map<string, string>();
  await fetchAll(worker, wanted.filter((p) => !later.includes(p)), texts, signal);
  signal.throwIfAborted();
  show(converter.convert(texts), later.length);
  if (!later.length) return;
  await fetchAll(worker, later, texts, signal);
  signal.throwIfAborted();
  show(converter.convert(texts), 0);
}

/** `onDeleted`: where the page goes once the session is gone. */
export function SessionPage({ worker, session, onDeleted }: { worker: LiveWorker; session: Session; onDeleted: () => void }) {
  const [shown, setShown] = useState<{ document: AtifTrajectoriesDocument; pending: number }>();
  const [problem, setProblem] = useState<string>();
  /** Whether this person may delete it: its machine's importer, or the owner (the file says, with its files). */
  const [canDelete, setCanDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  async function remove() {
    if (!(await confirm({ title: "Delete this session?", text: "Its files leave this file for everyone, and imports won't bring it back.", action: "Delete" }))) return;
    setDeleting(true);
    const q = new URLSearchParams({ machine: session.machine, agent: session.agent, session: session.session });
    try {
      const res = await worker.fetch(`/api/session?${q}`, { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { message?: string }).message ?? `${res.status}`);
      onDeleted();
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
    load(worker, session, gone.signal, (document, pending) => setShown({ document, pending }), setCanDelete).catch((e) => !gone.signal.aborted && setProblem(errorText(e)));
    return () => gone.abort();
  }, [worker, session.machine, session.agent, session.session, session.bytes, session.stored, session.input, session.output, session.title, session.first, session.last, session.updated]);

  return (
    <div className="mx-auto flex max-w-4xl min-w-0 flex-col">
      <div className="flex flex-col gap-1 py-5">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-title">{session.title ?? session.session}</h2>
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
      </div>
      {problem && <p className="py-5 text-center text-destructive">{problem}</p>}
      {!shown ? (
        !problem && <p className="py-10 text-center text-muted-foreground">Reading the session…</p>
      ) : (
        <article aria-label="Trace" className="flex min-w-0 flex-col gap-6 pb-5">
          <AtifTraceHeader document={shown.document} />
          {shown.pending > 0 && !problem && <p className="text-meta text-muted-foreground">{`Reading ${shown.pending === 1 ? "a sub-agent's log" : `${shown.pending} sub-agents' logs`}…`}</p>}
          <AtifWaterfall document={shown.document} />
          <AtifTrace document={shown.document} formatCommand={fold} renderText={markdown} />
        </article>
      )}
    </div>
  );
}
