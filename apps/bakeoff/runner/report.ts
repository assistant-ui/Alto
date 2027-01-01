import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { Client } from "@modelcontextprotocol/client";
import { SignedOut } from "../../../packages/cli/src/auth.ts";
import { LOOK_WAIT_MS } from "../../../packages/cli/src/client.ts";
import { connect, waitFor } from "../../../packages/cli/src/mcp/app.ts";
import { LIMITS, seedOf, type Commit, type Detail, type Entry, type File, type Run, type TracePart } from "../shared/runs.ts";
import { BATCH_BYTES, KIT_MOUNT, live, runDir, say, script, sleep, type TraceRead, type Traced } from "./docker.ts";
import { ensureKit } from "./kit.ts";
import pkg from "./package.json" with { type: "json" };
import sign from "./sign.mjs?raw";
import { cut, plural } from "./stream-parse.ts";

/** How often the output goes to the file throughout a run, including setup. */
export const FLUSH_MS = 2_000;
export const startTicker = (flush: () => Promise<void>) => setInterval(() => void flush(), FLUSH_MS);
/** With nothing of the output to send (the agent waits on a long build), how long until the file is asked whether someone stopped the run. */
const ASK_MS = 10_000;
/** How long a run that is over waits for a file that doesn't answer, to take what is left to send and its end. */
const END_MS = 2 * 60_000;
/** One piece of a trace file, in UTF-8 bytes as JSON: a batch of one stays under the cap. */
const TRACE_PIECE_BYTES = 600 * 1024;

type Result = { content?: { type: string; text?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

/** The file's MCP server, reconnected once when a call fails (an app token lasts an hour; a run can outlast one). */
export class Bakeoff {
  #client: Client | undefined;
  readonly open: () => Promise<Client>;
  constructor(open: () => Promise<Client>) {
    this.open = open;
  }

  async call<T = Record<string, unknown>>(name: string, args: Record<string, unknown>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        this.#client ??= await this.open();
        const result = (await this.#client.callTool({ name, arguments: args })) as Result;
        if (result.isError || !result.structuredContent) throw new Refused(result.content?.map((c) => c.text ?? "").join("\n") || `${name} answered nothing.`);
        return result.structuredContent as T;
      } catch (error) {
        if (error instanceof Refused || error instanceof SignedOut || attempt > 0) throw error;
        await this.close();
      }
    }
  }

  /**
   * Waits for `queued` after `cursor`, up to `ms`, and answers the cursor to pass next. Over the file's event stream
   * (statewire's events/stream), not wait_for_events: a stream's answer starts at once, where wait_for_events with
   * a cursor answers only when an event comes or 25 s pass, just under the 30 s after which a personal host stops the
   * call, and the whole LiveWorker with it.
   */
  async queued(cursor: string | undefined, ms: number): Promise<string | undefined> {
    const client = (this.#client ??= await this.open());
    const stop = new AbortController();
    let next = cursor;
    const heard = new Promise<void>((resolve) => {
      // The stream's notifications: active and heartbeat carry the cursor, event the occurrence (and its cursor).
      client.fallbackNotificationHandler = async ({ method, params }) => {
        const at = (params as { cursor?: unknown } | undefined)?.cursor;
        if (typeof at === "string") next = at;
        if (method === "notifications/events/event" || method === "notifications/events/error") resolve();
        // A first stream (no cursor) starts at the file's head: a run queued between the claim and now is behind it, so
        // the runner claims once more from here.
        if (method === "notifications/events/active" && cursor === undefined && typeof at === "string") resolve();
      };
    });
    const timer = setTimeout(() => stop.abort(), ms);
    const stream = client.request(
      { method: "events/stream", params: { name: "queued", arguments: {}, ...(cursor && { cursor }) } } as never,
      ANY as never,
      { signal: stop.signal, timeout: ms + 60_000 },
    );
    try {
      await Promise.race([
        heard,
        stream.then(
          () => {},
          (error: unknown) => {
            if (!stop.signal.aborted) throw error;
          },
        ),
      ]);
    } finally {
      clearTimeout(timer);
      stop.abort();
      client.fallbackNotificationHandler = undefined;
    }
    return next;
  }

  async close() {
    await this.#client?.close().catch(() => {});
    this.#client = undefined;
  }
}
/** A Standard Schema that takes any answer: events/stream's own, which comes only as its stream ends. */
const ANY = { "~standard": { version: 1, vendor: "bakeoff", validate: (value: unknown) => ({ value }) } };
/** The file answered a call with an error or without a result. */
export class Refused extends Error {}

export type Sent = Omit<Entry, "at">;
/**
 * Sends entries to a running run's log (with the model the agent said it runs on, if any). A batch the file refuses is
 * split in halves until each refused entry is alone, so one entry it won't take doesn't lose the rest. Answers how
 * many it refused and the file's reason; any other failure throws, with the entries not yet sent. Resending is
 * output()'s: it sends a chunk that failed so again with the same ticket, which the file takes as the same call.
 */
async function sendLog(file: Pick<Bakeoff, "call">, id: number, onStop: () => void, entries: Sent[], ticket: string, model?: string): Promise<{ refused: number; why?: string }> {
  try {
    const { stop } = await file.call<{ stop?: true }>("log", { id, entries, ...(model && { model }), ticket });
    // Someone on the file stopped the run (cancel).
    if (stop) onStop();
    return { refused: 0 };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    // Ended without this runner (Stop now): the file takes nothing more of the run, so its agent stops too.
    const going = await file.call<{ run: Run }>("get", { id, include: [] }).then(({ run }) => run.status === "running", (e: unknown) => !(e instanceof Refused));
    if (!going) {
      onStop();
      return { refused: entries.length, why: error.message };
    }
    if (entries.length <= 1) return { refused: entries.length, why: error.message };
    const half = Math.ceil(entries.length / 2);
    // The halves' tickets follow from the whole's, so sent again they are the same calls.
    const first = await sendLog(file, id, onStop, entries.slice(0, half), `${ticket}a`, model);
    const second = await sendLog(file, id, onStop, entries.slice(half), `${ticket}b`, first.refused === half ? model : undefined);
    return { refused: first.refused + second.refused, ...((first.why ?? second.why) !== undefined && { why: first.why ?? second.why }) };
  }
}

/** `text` with every copy of each secret replaced by its name. */
export const redactor =
  (secrets: Record<string, string>) =>
  (text: string): string =>
    Object.entries(secrets).reduce((t, [name, secret]) => (secret.length >= 8 ? t.replaceAll(secret, `[${name}]`) : t), text);
/**
 * The agent's stderr as the runner keeps it: `tail` with `chunk` added, redacted whole and then cut to its last `keep`
 * characters. Redacting before the cut means a token across the cut is gone before the cut can leave a piece of it.
 */
export const stderrTail = (redact: (text: string) => string, tail: string, chunk: string, keep = 4000): string =>
  redact(tail + chunk).slice(-keep);
/** The key of redactPath's tags: this runner's own and never in a container, so an agent can't name a path after another's tag. */
const PATH_TAG_KEY = randomBytes(32);
/**
 * `path` with `redact` applied. A path it changes ends in `~` and a tag of the whole, so two paths that redact alike
 * (one with a secret, one named after its redaction) stay two, and a path is sent as the same one each time.
 */
const redactPath = (redact: (text: string) => string, path: string): string => {
  const out = redact(path);
  return out === path ? path : `${out}~${createHmac("sha256", PATH_TAG_KEY).update(path).digest("hex").slice(0, 12)}`;
};

/**
 * Sends what is new of the trace with add_trace (`redact` applied to each path, and to each text before it is cut into
 * parts), in batches under the request cap, and keeps `traced` in step with what the file holds: a file's bytes count
 * as sent only once all of its parts are. A part the file already has (a resend) it skips.
 */
export async function sendTrace(file: Pick<Bakeoff, "call">, id: number, reads: TraceRead[], traced: Traced, redact: (text: string) => string): Promise<void> {
  const parts: TracePart[] = [];
  /** After which part each read is all sent: then its file's bytes count. */
  const ends = new Map<number, () => void>();
  for (const r of reads) {
    if (r.text === undefined) {
      traced[r.path] = [r.to, r.hash, traced[r.path]?.[2] ?? 0];
      continue;
    }
    const text = redact(r.text);
    const at = r.from === 0 ? 0 : (traced[r.path]?.[2] ?? 0);
    const path = redactPath(redact, r.path);
    for (const [i, piece] of pieces(text)) parts.push({ path, at: at + i, text: piece });
    ends.set(parts.length - 1, () => void (traced[r.path] = [r.to, r.hash, at + text.length]));
  }
  let sent = 0;
  await inBatches(parts, async (batch) => {
    await file.call("add_trace", { id, parts: batch });
    for (let i = sent; i < sent + batch.length; i++) ends.get(i)?.();
    sent += batch.length;
  });
}

/**
 * A run's output on its way to the file: entries pushed to `pending` go at each `flush`, one send at a time, in order,
 * each redacted (its text, title and call) and cut to what an entry holds, up to what a run keeps (with the model the
 * agent said it runs on, set with `model`, redacted too). What the file refuses is told on the run in a note; what
 * couldn't be sent for another reason (the connection) goes back to be sent at the next one. `finish` ends the run, once
 * all of it is sent: the file takes no output after that.
 */
export function output(file: Pick<Bakeoff, "call">, id: number, redact: (text: string) => string) {
  // Between containers there may be nothing in live to kill. Remember Stop for the next step.
  let stopped = false;
  const onStop = () => {
    stopped = true;
    live.get(runDir({ id }))?.("Stopped.");
  };
  const log = async (args: Record<string, unknown>) => {
    const { stop } = await file.call<{ stop?: true }>("log", { id, ...args, ticket: randomUUID() });
    if (stop) onStop();
  };
  const pending: Sent[] = [];
  let model: string | undefined;
  let sent = 0;
  /** A chunk whose send failed without an answer, with its ticket: sent first at the next flush, as the same call. */
  let unsure: { chunk: Sent[]; ticket: string } | undefined;
  /** The last send failed for the sign-in, so waiting doesn't help. */
  let signedOut = false;
  /** When the file last answered a send: it says there whether someone stopped the run. */
  let heard = Date.now();
  let sending = Promise.resolve();
  const flush = () =>
    (sending = sending.then(async () => {
      const batch = pending.splice(0).slice(0, Math.max(0, LIMITS.entries - sent - (unsure?.chunk.length ?? 0))).map((e) => ({ ...e, text: cut(redact(e.text), LIMITS.entry), ...(e.call !== undefined && { call: redact(e.call) }), ...(e.title !== undefined && { title: cut(redact(e.title), LIMITS.title) }) }));
      const chunks: { chunk: Sent[]; ticket: string }[] = unsure ? [unsure] : [];
      unsure = undefined;
      for (let i = 0; i < batch.length; i += 100) chunks.push({ chunk: batch.slice(i, i + 100), ticket: randomUUID() });
      if (!chunks.length && Date.now() - heard >= ASK_MS) chunks.push({ chunk: [], ticket: randomUUID() });
      let lost = 0;
      let why: string | undefined;
      for (const [n, { chunk, ticket }] of chunks.entries()) {
        try {
          const result = await sendLog(file, id, onStop, chunk, ticket, model && cut(redact(model), 100));
          heard = Date.now();
          if (result.refused < chunk.length) model = undefined;
          sent += chunk.length - result.refused;
          lost += result.refused;
          why ??= result.why;
        } catch (e) {
          unsure = chunks[n];
          signedOut = e instanceof SignedOut;
          pending.unshift(...chunks.slice(n + 1).flatMap((c) => c.chunk));
          say(`Run ${id}: couldn't send output, again at the next send: ${e instanceof Error ? e.message : String(e)}`);
          break;
        }
      }
      if (lost) {
        say(`Run ${id}: the file refused ${lost} entries of output: ${why}`);
        await log({ entries: [{ kind: "note", text: cut(redact(`${lost} ${lost === 1 ? "entry" : "entries"} of the agent's output didn't reach this run: the file refused ${lost === 1 ? "it" : "them"} (${why}).`), LIMITS.entry) }] }).catch(() => {});
      }
    }).catch((e: unknown) => void say(`Run ${id}: couldn't send output: ${e instanceof Error ? e.message : String(e)}`)));
  /** Until when `last` and `finish` wait for a file that doesn't answer: one time for both, until the file answers `last`. */
  let until: number | undefined;
  /** `file` for what goes to it once the agent has ended: a call that gets no answer is sent again, until `until`. */
  const last: Pick<Bakeoff, "call"> = {
    async call<T>(name: string, args: Record<string, unknown>) {
      for (;; await sleep(FLUSH_MS)) {
        try {
          const answer = await file.call<T>(name, args);
          until = undefined;
          return answer;
        } catch (error) {
          if (error instanceof Refused) until = undefined;
          if (error instanceof Refused || error instanceof SignedOut) throw error;
          until ??= Date.now() + END_MS;
          if (Date.now() > until) throw error;
          say(`Run ${id}: ${name} got no answer, again in ${FLUSH_MS} ms: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    },
  };
  /** Whether the file took the end. */
  const finish = async (end: { status: "done" | "failed"; commits: Commit[]; error?: string }): Promise<boolean> => {
    const omitted = end.commits.length - LIMITS.commits;
    if (omitted > 0) {
      const text = `Kept the last ${LIMITS.commits} commits. Omitted ${plural(omitted, "earlier commit")}.`;
      say(`Run ${id}: ${text}`);
      pending.push({ kind: "note", text });
    }
    const commits = end.commits.slice(-LIMITS.commits).map((c) => ({ ...c, subject: cut(redact(c.subject), LIMITS.subject) }));
    const payload = { id, ...end, commits, ticket: randomUUID() };
    let refused = false;
    for (until ??= Date.now() + END_MS; ; await sleep(FLUSH_MS)) {
      await flush();
      const late = Date.now() > until;
      if ((unsure || pending.length) && !late && !signedOut) continue;
      try {
        if (refused) {
          const { run } = await file.call<{ run: Run }>("get", { id, include: [] });
          if (run.status !== "running") return false;
          // A refusal can be temporary. Keep the commits with the end.
          refused = false;
        }
        await file.call("finish", payload);
        return true;
      } catch (error) {
        const over = late || error instanceof SignedOut || (refused && error instanceof Refused);
        say(`Run ${id}: couldn't finish (${end.error ?? end.status})${over ? "" : `, again in ${FLUSH_MS} ms`}: ${error instanceof Error ? error.message : String(error)}`);
        if (over) return false;
        if (error instanceof Refused) refused = true;
      }
    }
  };
  return { pending, flush, last, finish, log, cancelled: () => stopped, model: (said: string) => void (model = said) };
}

/**
 * Sends the paths gone, then the files that changed (`redact` applied to each path and text), each in batches under the
 * request cap: the removals first, so a long list of them never pushes a batch of files past it.
 */
export async function sendFiles(file: Pick<Bakeoff, "call">, id: number, files: File[], removed: string[], redact: (text: string) => string): Promise<void> {
  await inBatches(removed.map((path) => redactPath(redact, path)), (batch) => file.call("add_files", { id, files: [], removed: batch }));
  await inBatches(
    files.map((f) => ({ ...f, path: redactPath(redact, f.path), ...(f.text !== undefined && { text: redact(f.text) }) })),
    (batch) => file.call("add_files", { id, files: batch }),
  );
}

/**
 * `text` cut into pieces of at most LIMITS.traceChunk characters and TRACE_PIECE_BYTES bytes as JSON (what the request
 * cap counts), never inside a character: each with where it starts. An empty text is one empty piece.
 */
function pieces(text: string): [number, string][] {
  const out: [number, string][] = [];
  for (let i = 0; i < text.length || i === 0; ) {
    let end = Math.min(text.length, i + LIMITS.traceChunk);
    while (end > i + 1 && Buffer.byteLength(JSON.stringify(text.slice(i, end))) > TRACE_PIECE_BYTES) end = i + Math.ceil((end - i) / 2);
    // Not between the halves of a surrogate pair.
    if (end < text.length && end > i + 1 && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    out.push([i, text.slice(i, end)]);
    if (end === text.length) break;
    i = end;
  }
  return out;
}

/** Sends `items` in batches of whole items under BATCH_BYTES, counted as the request does: UTF-8 bytes of JSON. */
async function inBatches<T>(items: readonly T[], send: (batch: T[]) => Promise<unknown>): Promise<void> {
  let batch: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item));
    if (batch.length && bytes + size > BATCH_BYTES) {
      await send(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += size;
  }
  if (batch.length) await send(batch);
}

/**
 * Copies the ended runs of file `from` that file `to` lacks into it, each as it was there (the file's copy tool): the
 * run and its commits, its output, its files, its trace and its app's bundle (`appOf`), then end. Oldest first, so a
 * convert run's source is there before it. Queued and running runs stay behind, and craft runs: a copy carries none of
 * their steps, cards, checks or pictures. A run `to` has partly (a copy that stopped: still copying) is copied again
 * from the start. Run ids are kept, so a run whose id `to` has for another run (another file's history) isn't copied,
 * nor is a run that started from the files of one that isn't (`seedOf`), or of one removed since whose id `to` has:
 * `conflicts`. One `to` has already stays as it is, and runs that started from it are copied. How a file's runs move to
 * a file on another host (`bakeoff-runner copy`).
 */
export async function copyRuns(
  from: Pick<Bakeoff, "call">,
  to: Pick<Bakeoff, "call">,
  appOf: (id: number) => Promise<Uint8Array>,
  tell: (line: string) => void = () => {},
): Promise<{ copied: number[]; left: number[]; crafts: number[]; conflicts: number[] }> {
  const { runs } = await from.call<{ runs: Run[] }>("list", {});
  const have = new Map((await to.call<{ runs: Run[] }>("list", {})).runs.map((r) => [r.id, r]));
  const copied: number[] = [];
  const left: number[] = [];
  const crafts: number[] = [];
  const conflicts: number[] = [];
  // The same run as `to` has under its id: queued at the same moment, by the same agent, on the same prompt.
  const same = (a: Run, b: Run) => a.created === b.created && a.agent === b.agent && a.prompt === b.prompt;
  for (const listed of [...runs].reverse()) {
    const there = have.get(listed.id);
    if (there && !same(there, listed)) {
      conflicts.push(listed.id);
      tell(`Run ${listed.id}: not copied, ${listed.id} there is another run.`);
      continue;
    }
    if (there && !there.copying) continue;
    // One that is there in part is finished, whatever became of the run it started from.
    const source = there ? undefined : seedOf(listed);
    if (source !== undefined && conflicts.includes(source)) {
      conflicts.push(listed.id);
      tell(`Run ${listed.id}: not copied, its source run ${source} wasn't.`);
      continue;
    }
    // Removed in `from`, so nothing tells whether `to`'s run of that id is the one this started from.
    if (source !== undefined && have.has(source) && !runs.some((r) => r.id === source)) {
      conflicts.push(listed.id);
      tell(`Run ${listed.id}: not copied, its source run ${source} was removed, and ${source} there may be another run.`);
      continue;
    }
    if (listed.craft) {
      crafts.push(listed.id);
      continue;
    }
    if (listed.status !== "done" && listed.status !== "failed") {
      left.push(listed.id);
      continue;
    }
    // trace isn't in get's default; a file from before traces answers none, and one from before include answers all.
    const { run, log, files, commits, trace = [] } = await from.call<{ run: Run } & Partial<Detail> & Omit<Detail, "trace">>("get", { id: listed.id, include: ["log", "files", "commits", "trace"] });
    await to.call("copy", { id: run.id, run, commits });
    await inBatches(log, (batch) => to.call("copy", { id: run.id, log: batch, ticket: randomUUID() }));
    await inBatches(files, (batch) => to.call("copy", { id: run.id, files: batch }));
    await inBatches(trace, (batch) => to.call("copy", { id: run.id, trace: batch, ticket: randomUUID() }));
    if (run.app) {
      const data = Buffer.from(await appOf(run.id)).toString("base64");
      for (let part = 0; part * LIMITS.appPart < data.length; part++) {
        await to.call("copy", { id: run.id, app: { part, data: data.slice(part * LIMITS.appPart, (part + 1) * LIMITS.appPart) } });
      }
    }
    await to.call("copy", { id: run.id, end: true, ticket: randomUUID() });
    copied.push(run.id);
    tell(`Run ${run.id}: copied (${log.length} ${log.length === 1 ? "entry" : "entries"}, ${plural(files.length, "file")}${run.app ? `, its app` : ""}).`);
  }
  return { copied, left, crafts, conflicts };
}

/**
 * Packs and signs the app in `dir` (sign.mjs, with `options`) in a container with no network and no token, as the
 * did:key of a key made there for this run alone and gone with it, and sends it to the file (uploadApp).
 */
export const signApp = async (file: Pick<Bakeoff, "call">, id: number, dir: string, options: Record<string, unknown>, redact: (text: string) => string) =>
  uploadApp(file, id, await script([sign, JSON.stringify({ ...options, kit: KIT_MOUNT, max: LIMITS.app })], "", ["-v", `${dir}:/work:ro`, "-v", `${await ensureKit({ docs: false })}:${KIT_MOUNT}:ro`]), redact);

/**
 * Sends the app sign.mjs printed to the file with add_app, part by part, its name (the agent's manifest's) redacted.
 * Answers the app's name and did.
 */
export async function uploadApp(file: Pick<Bakeoff, "call">, id: number, signed: string, redact: (text: string) => string): Promise<{ name: string; did: string }> {
  const app = JSON.parse(signed) as { name: string; did: string; bundle: string };
  const bytes = (app.bundle.length * 3) / 4;
  if (bytes > LIMITS.app) throw new Error(`The app is ${Math.round(bytes / 1e6)} MB; Bakeoff keeps apps up to ${LIMITS.app / 1024 / 1024} MB.`);
  for (let part = 0; part * LIMITS.appPart < app.bundle.length; part++) {
    const last = (part + 1) * LIMITS.appPart >= app.bundle.length;
    await file.call("add_app", { id, part, data: app.bundle.slice(part * LIMITS.appPart, (part + 1) * LIMITS.appPart), ...(last && { app: { name: cut(redact(app.name), 100), did: app.did } }) });
  }
  return { name: redact(app.name), did: app.did };
}

/** A Bakeoff file by its CLI URL, signed in as the Alto CLI is on this machine. */
export const fileAt = (link: string) => new Bakeoff(() => connect({ url: link, command: "bakeoff", endpoint: `${link}/mcp` }, { name: "bakeoff-runner", version: pkg.version }, waitFor(LOOK_WAIT_MS, (line) => console.error(line))));
