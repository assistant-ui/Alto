// Per page, beside Statewire's documents. Keep the same few runs as open, including an answer that came
// after leaving a run. Only the visible tab asks for more, one command between both sides of a comparison.
import { FILE_BATCH, KEPT, type Entry, type File, type Page, type ReadFrom, type ReadPart, type RunIndex, type TraceChunk } from "../shared/runs";

type Request = { id: number; part: ReadPart; from: ReadFrom };
type Text = { version: string | number; text: string; next: number };
type Held = { count: number; log: Entry[]; trace: Map<string, Text>; files: Map<string, Text> };

function held(): Held {
  return { count: 0, log: [], trace: new Map(), files: new Map() };
}

export class Pieces {
  private runs = new Map<number, Held>();
  private busy = false;
  private failure?: Request;
  private retried?: Request;
  last?: number;
  private listeners = new Set<() => void>();
  private revision = 0;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.revision;
  private refresh() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  failed(request: Request) {
    return this.failure?.id === request.id && this.failure.part === request.part;
  }

  retry() {
    this.failure = undefined;
    this.refresh();
  }

  keep(ids: number[]) {
    for (const id of ids) {
      const run = this.runs.get(id) ?? held();
      this.runs.delete(id);
      this.runs.set(id, run);
    }
    while (this.runs.size > KEPT) this.runs.delete(this.runs.keys().next().value!);
  }

  // A live working tree can lose files as well as gain them.
  prune(id: number, index: RunIndex) {
    const run = this.runs.get(id);
    if (!run) return;
    const files = new Map(index.files.map((f) => [f.path, f.skipped ? undefined : f.oid ?? f.revision]));
    for (const [path, part] of run.files) if (files.get(path) !== part.version) run.files.delete(path);
    const trace = new Map(index.trace.map((f) => [f.path, f.start]));
    for (const [path, part] of run.trace) if (trace.get(path) !== part.version) run.trace.delete(path);
    if (index.log < run.count) run.log = [];
    run.count = index.log;
  }

  files(id: number, index: RunIndex) {
    const cache = this.runs.get(id)?.files;
    const paths: string[] = [];
    let at = 0;
    const files = index.files.map((f): File => {
      if (f.skipped) return f;
      const part = cache?.get(f.path);
      if (part && part.version === (f.oid ?? f.revision)) {
        if (!part.next) return { ...f, text: part.text };
        at = part.next;
        paths.unshift(f.path);
      } else paths.push(f.path);
      return f;
    });
    const remaining = paths.length;
    const request: Request | undefined = remaining ? { id, part: "files", from: { paths: paths.slice(0, FILE_BATCH), at } } : undefined;
    return { files, remaining, request };
  }

  output(id: number, index: RunIndex) {
    const run = this.runs.get(id);
    const log = run && run.count <= index.log ? run.log : [];
    const trace: TraceChunk[] = [];
    let request: Request | undefined;
    let remaining = 0;
    for (const { path, start, length } of index.trace) {
      const part = run?.trace.get(path);
      const text = part?.version === start ? part.text : "";
      if (text) trace.push({ path, text });
      if (text.length < length) {
        remaining += length - text.length;
        request ??= { id, part: "trace", from: { path, at: part?.version === start ? part.next : 0 } };
      }
    }
    const entries = Math.max(0, index.log - log.length);
    if (entries && !request) request = { id, part: "log", from: { at: log.length } };
    return { log, trace, remaining, entries, request };
  }

  // A disconnect can lose a command's answer even when Statewire remembers its number ("expired").
  // Ask again from the last received position. A repeated failure offers a manual retry.
  async load(request: Request, read: (id: number, part: ReadPart, from: ReadFrom) => Promise<Page>) {
    if (this.busy || this.failed(request)) return;
    this.busy = true;
    const { id, part, from } = request;
    const run = this.runs.get(id)!;
    try {
      const page = await read(id, part, from);
      if (page.part === "log") {
        if (page.next <= from.at) throw new Error("No entries");
        if (from.at === run.log.length) run.log = [...run.log, ...page.entries];
      } else if (page.part === "trace") {
        const before = run.trace.get(from.path!);
        if (from.at && before?.version !== page.start) run.trace.delete(from.path!);
        else {
          if (!page.text) throw new Error("No trace");
          run.trace.set(from.path!, { version: page.start, text: (from.at ? before!.text : "") + page.text, next: page.next });
        }
      } else {
        if (!page.files.length) throw new Error("No files");
        for (const [i, file] of page.files.entries()) {
          const before = i === 0 && from.at ? run.files.get(file.path) : undefined;
          if (i === 0 && from.at && before?.version !== file.version) run.files.delete(file.path);
          else run.files.set(file.path, { version: file.version, text: (before?.text ?? "") + file.text, next: i === page.files.length - 1 ? page.next : 0 });
        }
      }
      this.failure = undefined;
      this.last = id;
      this.retried = undefined;
    } catch {
      if (this.retried?.id === id && this.retried.part === part) {
        this.failure = request;
        this.retried = undefined;
      } else this.retried = request;
    } finally {
      this.busy = false;
      this.refresh();
    }
  }
}
