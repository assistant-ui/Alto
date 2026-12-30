import { StatewireReject } from "statewire/host";
import { CRAFT_LIMITS, IMAGE_NAME, PLACES, STEPS, isPlace, refusal, type Check, type Craft, type Place, type Report } from "../../shared/craft";
import { AGENTS, KINDS, LIMITS, TEST_NAMES, TRACE_RECORD, isAgent, isTest, type Commit, type Entry, type File, type Run, type RunBase, type SetupRan, type TraceChunk, type TracePart } from "../../shared/runs";
import type { BakeoffFile } from "./host";
import { appKey } from "./store";

export const reject = (message: string, code: string): never => {
  throw new StatewireReject(message, { code });
};
export const whole = (value: unknown, what: string) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : reject(`${what} is a whole number.`, "bad-run"));
export const DID_KEY = /^did:key:z[1-9A-HJ-NP-Za-km-z]{1,100}$/;
/** A base's ref: a branch, a tag or a commit, as git fetch takes it (no option, no range, no refspec). */
const REF = /^(?![-/])(?!.*\.\.)[\w./-]{1,200}$/;
export const COMMIT = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
export const text = (value: unknown, max: number, what: string) =>
  typeof value === "string" && [...value].length <= max ? value : reject(`${what} is text of at most ${max} characters.`, "bad-text");
/** A relative path with no way out of where it is. */
const relativePath = (p: unknown, where: string, code: string) => {
  text(p, LIMITS.path, "A path");
  if (!p || (p as string).startsWith("/") || (p as string).split("/").includes("..")) reject(`${JSON.stringify(p)} isn't a path in ${where}.`, code);
  return p as string;
};

export const createIngest = (file: BakeoffFile) => {
  const runOf = (id: unknown) => (Number.isSafeInteger(id) && file.runs.get(id as number)) || reject("No such run.", "not-found");

  /** Output for run `id`, checked, within what a run keeps. */
  const cleanEntries = (id: number, entries: unknown): Omit<Entry, "at">[] => {
    if (!Array.isArray(entries)) reject("entries is a list.", "bad-entries");
    const clean = (entries as Entry[]).map((e): Omit<Entry, "at"> => ({
      kind: e && KINDS.includes(e.kind) ? e.kind : reject(`An entry's kind is ${KINDS.join(", ")}.`, "bad-entries"),
      text: text(e.text, LIMITS.entry, "An entry"),
      ...(e.call !== undefined && { call: text(e.call, LIMITS.call, "A call's id") }),
      ...(e.error === true && { error: true as const }),
      ...(e.title !== undefined && { title: text(e.title, LIMITS.title, "A tool call's title") }),
    }));
    if (file.runs.entries(id) + clean.length > LIMITS.entries) reject(`A run keeps at most ${LIMITS.entries} entries of output.`, "full");
    return clean;
  };

  /** Files for run `id` and the paths it loses, checked, within what a run keeps; answers how many it then has. */
  const putFiles = (id: number, files: unknown, removed: unknown = []): number => {
    if (!Array.isArray(files)) reject("files is a list.", "bad-files");
    if (!Array.isArray(removed) || removed.length > LIMITS.files) reject(`removed is a list of at most ${LIMITS.files} paths.`, "bad-files");
    const path = (p: unknown) => relativePath(p, "the repository", "bad-files");
    for (const p of removed as unknown[]) path(p);
    const clean = (files as File[]).map((f): File => {
      if (!f || typeof f !== "object") return reject("A file is { path, size, lines, text? | skipped? }.", "bad-files");
      path(f.path);
      if (!Number.isSafeInteger(f.size) || f.size < 0 || !Number.isSafeInteger(f.lines) || f.lines < 0) reject("A file's size and lines are whole numbers.", "bad-files");
      if (f.oid !== undefined && (typeof f.oid !== "string" || !/^[0-9a-f]{40,64}$/.test(f.oid))) reject("A file's oid is its git blob id.", "bad-files");
      if (f.mode !== undefined && f.mode !== "100755" && f.mode !== "120000") reject("A file's mode is 100755 or 120000, or none.", "bad-files");
      const meta = { ...(f.oid !== undefined && { oid: f.oid }), ...(f.mode !== undefined && { mode: f.mode }) };
      if (f.text !== undefined) return { path: f.path, size: f.size, lines: f.lines, text: text(f.text, LIMITS.fileText, "A file's text"), ...meta };
      if (f.skipped !== "binary" && f.skipped !== "too-large") reject("A file without text says why: skipped is binary or too-large.", "bad-files");
      return { path: f.path, size: f.size, lines: f.lines, skipped: f.skipped, ...meta };
    });
    // What stays: the run's other files, those not replaced or removed.
    const totals = file.runs.fileTotals(id, [...clean.map((f) => f.path), ...(removed as string[])]);
    if (totals.files + clean.length > LIMITS.files) reject(`A run keeps at most ${LIMITS.files} files.`, "full");
    if (totals.chars + clean.reduce((n, f) => n + (f.text?.length ?? 0), 0) > LIMITS.runText) reject(`A run keeps at most ${LIMITS.runText} characters of files.`, "full");
    file.runs.putFiles(id, clean, removed as string[]);
    return totals.files + clean.length;
  };

  /** A trace's pieces, checked: each a path in the agent's store and text within a piece's size. */
  const cleanChunks = (chunks: unknown): TraceChunk[] => {
    if (!Array.isArray(chunks)) reject("A trace is a list of parts.", "bad-trace");
    return (chunks as TraceChunk[]).map((c) => {
      if (!c || typeof c !== "object") return reject("A trace part is { path, at, text }.", "bad-trace");
      return { path: relativePath(c.path, "the agent's store", "bad-trace"), text: text(c.text, LIMITS.traceChunk, "A trace part") };
    });
  };
  /**
   * Room for `more` characters of trace past `held` of it (what stays), in the agent's files' room or in Bakeoff's
   * record's (TRACE_RECORD), each its own.
   */
  const traceRoom = (held: number, more: number, record = false) =>
    held + more <= (record ? LIMITS.traceRecord : LIMITS.trace) ||
    reject(record ? `A run keeps at most ${LIMITS.traceRecord} characters of its command record.` : `A run keeps at most ${LIMITS.trace} characters of trace.`, "full");
  const isRecord = (path: string) => path.startsWith(TRACE_RECORD);

  /**
   * Parts of run `id`'s trace files: each at the character its file holds (appended), at 0 (the file starts over), or
   * one this file has already (a resend after a lost answer: skipped). Answers the pieces added and the paths started over.
   */
  const putTrace = (id: number, parts: unknown): { added: TraceChunk[]; replaced: string[] } => {
    const chunks = cleanChunks(parts);
    const held = new Map<string, number>();
    const added: TraceChunk[] = [];
    const replaced: string[] = [];
    const recorded = file.runs.traceRecordChars(id);
    /** What each room holds: the agent's files', and the record's. */
    const total = { agent: file.runs.traceChars(id) - recorded, record: recorded };
    for (const [i, part] of chunks.entries()) {
      let c = part;
      const at = whole((parts as TracePart[])[i]!.at, "A trace part's at");
      const has = held.get(c.path) ?? file.runs.traceChars(id, c.path);
      const room = isRecord(c.path) ? "record" : "agent";
      if (at === 0) {
        if (has) replaced.push(c.path);
        total[room] -= has;
        added.splice(0, added.length, ...added.filter((a) => a.path !== c.path));
      } else if (at + c.text.length <= has) continue;
      // Partly held already (a send whose answer was lost, then read again with more): only the rest is new.
      else if (at < has) c = { ...c, text: c.text.slice(has - at) };
      else if (at !== has) reject(`${c.path} holds ${has} characters, so a part goes at ${has}, not ${at}.`, "bad-offset");
      traceRoom(total[room], c.text.length, room === "record");
      total[room] += c.text.length;
      held.set(c.path, (at === 0 ? 0 : has) + c.text.length);
      added.push(c);
    }
    file.runs.addTrace(id, added, replaced);
    return { added, replaced };
  };

  /**
   * A part of a blob, base64, of at most `max` bytes in all: the first replaces, each next appends. Answers its size so
   * far. Every part but the last is whole (LIMITS.appPart characters), so part n goes on n whole parts: one the blob
   * holds already (sent again after a lost answer) is skipped, and one with a part missing before it or past `max` bytes
   * is refused before writing. A key's puts run one at a time (this file's one instance holds `writing`), so a resend
   * that comes while the first send's write is still going waits for it, then sees its size: the check and the append
   * are never split by another put.
   */
  const PART_BYTES = (LIMITS.appPart * 3) / 4;
  const writing = new Map<string, Promise<unknown>>();
  const putBlob = (key: string, type: string, max: number, part: unknown, data: unknown): Promise<number> => {
    const run = (writing.get(key) ?? Promise.resolve()).catch(() => {}).then(() => putBlobNow(key, type, max, part, data));
    writing.set(key, run);
    void run.catch(() => {}).finally(() => writing.get(key) === run && writing.delete(key));
    return run;
  };
  const putBlobNow = async (key: string, type: string, max: number, part: unknown, data: unknown): Promise<number> => {
    if (!Number.isSafeInteger(part) || (part as number) < 0 || (part as number) * PART_BYTES > max) reject("part counts from 0.", "bad-part");
    if (typeof data !== "string" || data.length > LIMITS.appPart || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) reject(`data is base64 of at most ${LIMITS.appPart} characters.`, "bad-part");
    const blobs = file.blobs() ?? reject("This host keeps no files for runs.", "no-blobs");
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(data as string), (c) => c.charCodeAt(0));
    } catch {
      return reject("The part isn't valid base64.", "bad-part");
    }
    const n = part as number;
    const start = n * PART_BYTES;
    if (start + bytes.byteLength > max) reject(`It is at most ${max} bytes.`, "too-big");
    if (n > 0 && blobs.head) {
      const has = (await blobs.head(key))?.size ?? 0;
      if (has > max) reject(`It is at most ${max} bytes.`, "too-big");
      if (has >= start + bytes.byteLength) return has;
      if (has > start) reject(`It holds ${has} bytes, not ${start}: start over from part 0.`, "bad-part");
      if (has < start) reject(`It holds ${has} bytes: send the parts before part ${n} first.`, "bad-part");
    }
    const { size } = await blobs.put(key, bytes, { type, append: n > 0 });
    if (size > max) reject(`It is at most ${max} bytes.`, "too-big");
    return size;
  };
  /** A part of run `id`'s app bundle. */
  const putApp = (id: number, part: unknown, data: unknown) => putBlob(appKey(id), "application/octet-stream", LIMITS.app, part, data);

  /** A runner's report on a craft run, checked: Craft Anything's state, its questions waiting and its checks. */
  const cleanReport = (report: unknown): Report => {
    if (!report || typeof report !== "object") return reject("A report is { status, label, step?, note?, questions, checks }.", "bad-report");
    const r = report as Report;
    const short = (v: unknown, what: string) => text(v, 100, what);
    const long = (v: unknown, what: string) => text(v, CRAFT_LIMITS.text, what);
    if (r.step !== undefined && !Object.hasOwn(STEPS, r.step)) reject(`A step is ${Object.keys(STEPS).join(", ")}.`, "bad-report");
    if (!Array.isArray(r.questions) || r.questions.length > CRAFT_LIMITS.cards) reject(`questions is a list of at most ${CRAFT_LIMITS.cards}.`, "bad-report");
    if (!Array.isArray(r.checks) || r.checks.length > CRAFT_LIMITS.checks) reject(`checks is a list of at most ${CRAFT_LIMITS.checks}.`, "bad-report");
    const list = (v: unknown, max: number, what: string) => (Array.isArray(v) && v.length <= max ? (v as unknown[]) : reject(`${what} is a list of at most ${max}.`, "bad-report"));
    return {
      status: short(r.status, "A status"),
      label: short(r.label, "A status's label"),
      ...(r.step !== undefined && { step: r.step }),
      ...(r.note !== undefined && { note: long(r.note, "A note") }),
      questions: r.questions.map((q) => ({
        id: typeof q?.id === "string" && /^[\w.-]{1,100}$/.test(q.id) ? q.id : reject("A question's id is letters, digits, dots and dashes.", "bad-report"),
        kind: q.kind === "approval" ? ("approval" as const) : q.kind === "question" ? ("question" as const) : reject("A question's kind is question or approval.", "bad-report"),
        title: long(q.title, "A question's title"),
        ...(q.detail !== undefined && { detail: long(q.detail, "A question's detail") }),
        choices: list(q.choices, CRAFT_LIMITS.choices, "A question's choices").map((c) => short(c, "A choice")),
        text: q.text === true,
      })),
      checks: r.checks.map((c): Check => ({
        round: whole(c?.round, "A check's round"),
        check: short(c.check, "A check's name"),
        passed: c.passed === true,
        ...(c.similarity !== undefined && { similarity: typeof c.similarity === "number" && c.similarity >= 0 && c.similarity <= 100 ? c.similarity : reject("A similarity is 0 to 100.", "bad-report") }),
        note: long(c.note, "A check's note"),
        images: list(c.images, CRAFT_LIMITS.images, "A check's images").map((n) => (typeof n === "string" && IMAGE_NAME.test(n) ? n : reject("An image's name ends in .png, .jpg or .webp.", "bad-report"))),
        claims: list(c.claims, 50, "A check's claims").map((x) => {
          const claim = x as Check["claims"][number];
          return { title: long(claim?.title, "A claim"), passed: claim.passed === true, ...(claim.detail !== undefined && { detail: long(claim.detail, "A claim's detail") }) };
        }),
      })),
    };
  };

  const cleanCommits = (commits: unknown): Commit[] => {
    if (!Array.isArray(commits) || commits.length > LIMITS.commits) reject(`commits is a list of at most ${LIMITS.commits}.`, "bad-commits");
    return (commits as Commit[]).map((c) => ({
      sha: typeof c?.sha === "string" && /^[0-9a-f]{7,64}$/.test(c.sha) ? c.sha : reject("A commit's sha is hex.", "bad-commits"),
      subject: text(c.subject, LIMITS.subject, "A commit's subject"),
      by: c.by === "runner" ? ("runner" as const) : ("agent" as const),
    }));
  };

  /** A run as another file had it, checked: ended, with what a run may hold. */
  const copiedRun = (id: number, run: Run): Run => {
    if (!run || typeof run !== "object" || run.id !== id) reject("run is the run being copied, with its id.", "bad-run");
    // A copy of it that stopped partway (still copying) is the one exception: it starts over (Store.copyIn).
    if (file.runs.get(id) && !file.runs.copying(id)) reject(`This file has a run ${id} already.`, "exists");
    if (run.status !== "done" && run.status !== "failed") reject(`Run ${id} is ${String(run.status)}; only ended runs are copied.`, "not-ended");
    text(run.prompt, LIMITS.prompt, "A prompt");
    if (!isAgent(run.agent)) reject(`No agent ${String(run.agent)}. Bakeoff runs ${Object.keys(AGENTS).join(", ")}.`, "bad-agent");
    const app = run.app;
    if (app !== undefined && (typeof app !== "object" || !DID_KEY.test(String(app.did)))) reject("An app is { name, did (a did:key), size }.", "bad-app");
    return {
      id,
      prompt: run.prompt,
      agent: run.agent,
      ...(run.model !== undefined && { model: text(run.model, 100, "A model") }),
      ...(run.effort !== undefined && { effort: text(run.effort, 100, "An effort") }),
      status: run.status,
      created: whole(run.created, "created"),
      ...(run.started !== undefined && { started: whole(run.started, "started") }),
      ...(run.finished !== undefined && { finished: whole(run.finished, "finished") }),
      ...(run.runner !== undefined && { runner: text(run.runner, 100, "A runner's name") }),
      ...(run.error !== undefined && { error: text(run.error, LIMITS.error, "An error") }),
      files: whole(run.files, "files"),
      lines: whole(run.lines, "lines"),
      ...(run.from !== undefined && { from: whole(run.from, "from") }),
      ...(app !== undefined && { app: { name: text(app.name, 100, "An app's name"), did: app.did, size: whole(app.size, "An app's size") } }),
      ...(run.craft !== undefined && { craft: cleanCraft(run.craft, run.on ?? "local") }),
      ...(run.on !== undefined && { on: isPlace(run.on) ? run.on : reject(`A run runs on ${Object.keys(PLACES).join(" or ")}.`, "bad-place") }),
      ...(run.base !== undefined && { base: cleanBase(run.base, true) }),
      ...(run.test !== undefined && { test: isTest(run.test) ? run.test : reject(`A run's test is ${Object.keys(TEST_NAMES).join(" or ")}.`, "bad-test") }),
    };
  };

  /**
   * A run's base, checked: a git repository's https address with no sign-in in it, a ref and a folder in it; or an
   * ended run of this file. `copied`: a run copied from another file, whose base run is that file's, with its commit.
   */
  const cleanBase = (base: unknown, copied = false): RunBase => {
    if (!base || typeof base !== "object") return reject("A base is { url, ref?, path? } or { run }.", "bad-base");
    const b = base as Record<string, unknown>;
    const setup = b.setup == null ? undefined : cleanSetup(b.setup);
    const ran = copied && b.ran != null ? cleanRan(b.ran) : undefined;
    const extra = { ...(setup && { setup }), ...(ran && { ran }) };
    if (b.run != null) {
      if (b.url != null) reject("A base is a repository's url or a run, not both.", "bad-base");
      if (copied) return { run: whole(b.run, "A base's run"), ...extra };
      const from = runOf(b.run);
      if (from.status !== "done" && from.status !== "failed") reject(`Run ${from.id} is ${from.status}; a run starts from an ended run's files.`, "bad-base");
      if (from.copying) reject(`Run ${from.id} is still being copied in.`, "bad-base");
      return { run: from.id, ...extra };
    }
    const url = text(b.url, 2000, "A base's url").trim();
    const parsed = URL.canParse(url) ? new URL(url) : undefined;
    if (parsed?.protocol !== "https:" || parsed.username || parsed.password) reject("A base's url is a git repository's https address, with no sign-in in it.", "bad-base");
    const ref = b.ref == null ? "" : text(b.ref, 200, "A base's ref").trim();
    if (ref && !REF.test(ref)) reject(`${JSON.stringify(ref)} isn't a branch, tag or commit.`, "bad-base");
    const path = b.path == null ? "" : text(b.path, LIMITS.path, "A base's path").trim().replace(/^\/+|\/+$/g, "");
    if (path) relativePath(path, "the base repository", "bad-base");
    if (copied && b.commit != null && !(typeof b.commit === "string" && COMMIT.test(b.commit))) reject("A base's commit is a git commit id.", "bad-base");
    return { url, ...(ref && { ref }), ...(path && { path }), ...(copied && b.commit != null && { commit: b.commit as string }), ...extra };
  };
  /** A base's setup commands: at most LIMITS.setup, each a line of text. */
  const cleanSetup = (setup: unknown): string[] => {
    if (!Array.isArray(setup) || setup.length > LIMITS.setup) return reject(`A base's setup is a list of at most ${LIMITS.setup} commands.`, "bad-base");
    return setup.map((c) => text(c, LIMITS.setupCommand, "A setup command").trim()).filter(Boolean);
  };
  /** How the setup commands the runner ran ended (SetupRan). */
  const cleanRan = (ran: unknown): SetupRan[] => {
    if (!Array.isArray(ran) || ran.length > LIMITS.setup) return reject(`setup is at most ${LIMITS.setup} commands' ends.`, "bad-setup");
    return ran.map((r) => {
      const o = (r ?? {}) as Record<string, unknown>;
      return { command: text(o.command, LIMITS.setupCommand, "A setup command"), exit: whole(o.exit, "A setup command's exit status"), ms: whole(o.ms, "A setup command's time") };
    });
  };

  /** A craft job, checked (craft.ts, refusal). */
  const cleanCraft = (craft: Craft, on: Place): Craft => {
    const why = refusal(craft, on);
    if (why) reject(why, "bad-craft");
    return { ...(craft.target !== undefined && { target: craft.target }), mode: craft.mode };
  };

  return { runOf, cleanEntries, putFiles, cleanChunks, traceRoom, isRecord, putTrace, putBlob, putApp, cleanReport, cleanCommits, copiedRun, cleanBase, cleanRan, cleanCraft };
};
