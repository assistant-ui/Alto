// Bakeoff's runs, in the file's SQLite. A run is a prompt for one agent: queued, then running on a runner, then done
// or failed. While it runs, the runner appends the agent's output (the log) and keeps its files up to date with the
// working tree so far (provisional: what changed since its last send); when it ends, the runner sends what changed
// since then, so the files are the repository's at its last commit, and the agent's commits. A run starts from an
// empty repository, so its files are its whole diff: every file is added.
//
// A run also keeps its trace: the agent's own session files as the agent wrote them (Claude Code's
// ~/.claude/projects, Antigravity's brain/), sent as they grow. The page reads them as a trajectory with
// @assistant-ui/trajectory, as Tracelake does, and draws them with its transcript. Runs before build 10 have none.
//
// A build run may start from a base instead of an empty repository (RunBase): a public git repository's files (an
// https URL, a ref and a folder in it), or an ended run's files. The agent gets the prompt on top of them.
//
// A build run may be one of Bakeoff's tests (Test): whether an agent takes a product's real install path when told it
// (install, from a base and a prompt that names it), or finds it from a bare prompt alone (discover). TESTS holds the
// assistant-ui chat test of each kind, which the composer offers and start runs when given a test and no prompt.
//
// A craft run (build 11, craft.ts) is Craft Anything rebuilding a target from the prompt: it keeps its job, where it
// runs (a runner of the owner's, or Alto's in the cloud) and its progress: Craft Anything's steps, questions and
// checks.
import type { Craft, Place, Progress } from "../../shared/craft.ts";
import { AGENTS, type Agent, type Status, type Kind, type RunBase, type Test, type App, type Run, type Entry, type File, type Commit, type TraceChunk, TRACE_RECORD, type Detail, type RunIndex, type Page, PARTS, type Part } from "../../shared/runs";

/** How long a runner's word on the agents it runs holds: past it, a runner not heard from is taken as gone. */
const RUNNER_TTL_MS = 24 * 60 * 60_000;
/** The blob's name keeps the extension signed bundles had before Alto bundles (AUI-846): the runs kept since have it. */
export const appKey = (id: number) => `run-${id}.swbn`;

/** What a convert run's agent is told. The runner gives it the run's files as its repository and Alto's kit, and
 * says where it mounted the kit after this (KIT_MOUNT), so the path lives with the runner alone. */
export const convertPrompt = (from: Run) => `This repository holds what a coding agent built in Bakeoff run ${from.id}, from this prompt:

${from.prompt.split("\n").map((l) => `> ${l}`).join("\n")}

Make it an Alto app that someone can install and use, with nothing else to set up. The kit's README.md says how, in two steps: a web app manifest, then \`npx vite build\` with \`alto()\` from \`@alto-os/sdk/vite\` (the SDK, on npm), which builds the page and the LiveWorker and packs them. Install what it names from npm; don't copy Alto's code into the repository.

1. The page stays a static site.
2. What has to be kept or shared on a server (a Node or Statewire server, an API, a database) becomes the app's LiveWorker: name its source in the manifest's alto.actors. A Statewire host moves onto statewireFile from @alto-os/sdk/statewire, as the kit's examples/baseline does.
3. Leave alto.network, alto.did and alto.update out of the manifest: Bakeoff signs the app with a key of its own.
4. Build it with \`npx vite build\`.

Don't sign or publish it: when you end, Bakeoff takes the build, signs it with a key made for this run alone and keeps it with the run, where it can be played. The npm registry is reachable; Alto isn't. Commit your work.`;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

const entryOf = (e: Record<string, unknown>): Entry => ({
  kind: String(e.kind) as Entry["kind"],
  text: String(e.text),
  at: Number(e.at),
  ...(e.call != null && { call: String(e.call) }),
  ...(e.error ? { error: true as const } : {}),
  ...(e.title != null && { title: String(e.title) }),
});

const fileOf = (f: Record<string, unknown>): File => ({
  path: String(f.path),
  size: Number(f.size),
  lines: Number(f.lines),
  ...(f.text != null && { text: String(f.text) }),
  ...(f.skipped != null && { skipped: String(f.skipped) as File["skipped"] }),
  ...(f.blob_oid != null && { oid: String(f.blob_oid) }),
  ...(f.mode != null && { mode: String(f.mode) as File["mode"] }),
});

/** Leave room for the command envelope. Quotes, controls and non-ASCII can cost several bytes each. */
const CHARS = 700_000;
const BYTES = 900_000;
const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
function prefix(text: string, room: number, limit = CHARS): string {
  let end = Math.min(text.length, limit);
  while (end) {
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    const piece = text.slice(0, end);
    const size = bytes(piece);
    if (size <= room) return piece;
    end = Math.floor(end * room / size);
  }
  return "";
}

const runOf = (r: Record<string, unknown>): Run => ({
  id: Number(r.id),
  prompt: String(r.prompt),
  agent: String(r.agent) as Agent,
  ...(r.model != null && { model: String(r.model) }),
  ...(r.effort != null && { effort: String(r.effort) }),
  status: String(r.status) as Status,
  created: Number(r.created),
  ...(r.started != null && { started: Number(r.started) }),
  ...(r.finished != null && { finished: Number(r.finished) }),
  ...(r.runner != null && { runner: String(r.runner) }),
  ...(r.error != null && { error: String(r.error) }),
  files: Number(r.files),
  lines: Number(r.lines),
  ...(r.source != null && { from: Number(r.source) }),
  ...(r.app != null && { app: JSON.parse(String(r.app)) as App }),
  ...(r.craft != null && { craft: JSON.parse(String(r.craft)) as Craft }),
  ...(r.base != null && { base: JSON.parse(String(r.base)) as RunBase }),
  ...(r.place != null && { on: String(r.place) as Place }),
  ...(r.test != null && { test: String(r.test) as Test }),
  ...(r.copying === 1 && { copying: true as const }),
  // Only a running run is stopping: one that ended since keeps the mark, and it means nothing then.
  ...(r.stopping === 1 && r.status === "running" && { stopping: true as const }),
});
/** Which kind of run a row is, in SQL. */
const KIND_SQL = "(CASE WHEN craft IS NOT NULL THEN 'craft' WHEN source IS NOT NULL THEN 'convert' WHEN base IS NOT NULL THEN 'base' ELSE 'build' END)";

export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, prompt TEXT NOT NULL, agent TEXT NOT NULL, status TEXT NOT NULL,
      created INTEGER NOT NULL, started INTEGER, finished INTEGER, runner TEXT, error TEXT,
      files INTEGER NOT NULL DEFAULT 0, lines INTEGER NOT NULL DEFAULT 0, commits TEXT NOT NULL DEFAULT '[]')`);
    sql(`CREATE TABLE IF NOT EXISTS log (run INTEGER NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (run, seq))`);
    // Columns build 3 added: a run's model; a tool call's id, on the call and its result, and whether the result is
    // an error.
    // Build 5: a run's effort, and a tool call's title.
    // Build 7: a convert run's source (the run it converts) and its app.
    // Build 8: whether a run copied in from another file (copy) is still arriving.
    // Build 11: a craft run's job, where a run runs, and a craft run's progress.
    // Later: the ticket of the claim that took a run, so a claim sent again after a lost answer gets the same run; and
    // of the log call that added an entry (on its first), so one sent again after a lost answer adds nothing twice.
    // Then: who claimed a run (the caller's id), so only they report on it or abandon it; and who queued it, so each
    // person has only so many waiting.
    // Then: whether someone stopped a running run (cancel).
    // Then: what a build run starts from (RunBase).
    // Then: the test a build run is (Test).
    for (const [table, column] of [["runs", "model TEXT"], ["log", "call TEXT"], ["log", "error INTEGER"], ["runs", "effort TEXT"], ["log", "title TEXT"], ["runs", "source INTEGER"], ["runs", "app TEXT"], ["runs", "copying INTEGER"], ["runs", "craft TEXT"], ["runs", "place TEXT"], ["runs", "progress TEXT"], ["runs", "ticket TEXT"], ["log", "ticket TEXT"], ["runs", "claimant TEXT"], ["runs", "author TEXT"], ["runs", "stopping INTEGER"], ["runs", "base TEXT"], ["runs", "test TEXT"]]) {
      try {
        sql(`ALTER TABLE ${table} ADD COLUMN ${column}`);
      } catch {
        // Added already.
      }
    }
    sql(`CREATE TABLE IF NOT EXISTS files (run INTEGER NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, lines INTEGER NOT NULL, text TEXT, skipped TEXT, PRIMARY KEY (run, path))`);
    // A file's git blob id and mode. The id is blob_oid: a column named oid shadows the rowid, which newer SQLite (a
    // personal host's) refuses to add, so there an insert of oid wrote the id into the rowid ("datatype mismatch").
    for (const column of ["mode TEXT", "blob_oid TEXT"]) {
      try {
        sql(`ALTER TABLE files ADD COLUMN ${column}`);
        // Files from before, kept in a real oid column where SQLite added one (Alto cloud).
        if (column === "blob_oid TEXT" && sql(`SELECT 1 FROM pragma_table_info('files') WHERE name = 'oid'`).length) sql(`UPDATE files SET blob_oid = oid`);
      } catch {
        // Added already.
      }
    }
    // Build 9: the runners, each with the agents it said it runs at its last claim.
    sql(`CREATE TABLE IF NOT EXISTS runners (name TEXT PRIMARY KEY, agents TEXT NOT NULL, seen INTEGER NOT NULL)`);
    // Build 10: a run's trace, a piece per row in the order they came (a row stays well under SQLite's value cap), with
    // its length as JavaScript counts it (UTF-16 units, which add_trace's offsets are in; SQLite's length() counts code
    // points, one fewer for each emoji).
    sql(`CREATE TABLE IF NOT EXISTS trace (run INTEGER NOT NULL, seq INTEGER NOT NULL, path TEXT NOT NULL, text TEXT NOT NULL, size INTEGER NOT NULL, PRIMARY KEY (run, seq))`);
    // Build 11: the names of a craft run's images, whose bytes are blobs (craft.ts, imageKey).
    sql(`CREATE TABLE IF NOT EXISTS images (run INTEGER NOT NULL, name TEXT NOT NULL, PRIMARY KEY (run, name))`);
  }

  /** Keeps `name` as one of the run's images, if it is one already or the run has fewer than `max`: whether it did. */
  addImage(id: number, name: string, max: number): boolean {
    if (this.hasImage(id, name)) return true;
    if (Number(this.#sql(`SELECT count(*) AS n FROM images WHERE run = ?`, id)[0]!.n) >= max) return false;
    this.#sql(`INSERT INTO images (run, name) VALUES (?, ?)`, id, name);
    return true;
  }

  hasImage(id: number, name: string): boolean {
    return this.#sql(`SELECT 1 FROM images WHERE run = ? AND name = ?`, id, name).length > 0;
  }

  /** The agents the runners heard from in the last RUNNER_TTL_MS run, in AGENTS' order. */
  agents(): Agent[] {
    const now = Date.now();
    const said = new Set(this.#sql(`SELECT agents FROM runners WHERE seen > ?`, now - RUNNER_TTL_MS).flatMap((r) => JSON.parse(String(r.agents)) as string[]));
    return (Object.keys(AGENTS) as Agent[]).filter((a) => said.has(a));
  }

  /** Every run, newest first. */
  all(): Run[] {
    return this.#sql(`SELECT * FROM runs ORDER BY id DESC`).map(runOf);
  }

  get(id: number): Run | undefined {
    const [r] = this.#sql(`SELECT * FROM runs WHERE id = ?`, id);
    return r && runOf(r);
  }

  /** The runs `author` (the caller's id) has queued, and the file's runs not yet finished (queued or running). */
  counts(author: string): { queued: number; open: number } {
    const [r] = this.#sql(`SELECT count(*) AS n, coalesce(sum(author = ? AND status = 'queued'), 0) AS queued FROM runs WHERE status IN ('queued', 'running')`, author);
    return { queued: Number(r!.queued), open: Number(r!.n) };
  }

  /** A queued run, by `author` (the caller's id); with `from`, a convert run of that run; with `base`, a run from that base; with `test`, that test. */
  add(prompt: string, agent: Agent, model: string, effort: string, author: string, from?: number, base?: RunBase, test?: Test): Run {
    const now = Date.now();
    const [r] = this.#sql(
      `INSERT INTO runs (prompt, agent, model, effort, status, created, source, author, base, test) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?) RETURNING *`,
      prompt, agent, model, effort, now, from ?? null, author, base ? JSON.stringify(base) : null, test ?? null,
    );
    return runOf(r!);
  }

  /** A run's base, with the commit its runner fetched. */
  setBase(id: number, base: RunBase): Run {
    const [r] = this.#sql(`UPDATE runs SET base = ? WHERE id = ? RETURNING *`, JSON.stringify(base), id);
    return runOf(r!);
  }

  /** A queued craft run by `author`: Craft Anything on the request, with its job, to run on `on`. Its builder is Claude Code. */
  addCraft(prompt: string, craft: Craft, on: Place, author: string): Run {
    const now = Date.now();
    const [r] = this.#sql(`INSERT INTO runs (prompt, agent, status, created, craft, place, author) VALUES (?, 'claude-code', 'queued', ?, ?, ?, ?) RETURNING *`, prompt, now, JSON.stringify(craft), on === "local" ? null : on, author);
    return runOf(r!);
  }

  /** A craft run's progress, as its runner last reported it. */
  setProgress(id: number, progress: Progress): void {
    this.#sql(`UPDATE runs SET progress = ? WHERE id = ?`, JSON.stringify(progress), id);
  }

  progress(id: number): Progress | undefined {
    const [r] = this.#sql(`SELECT progress FROM runs WHERE id = ?`, id);
    return r?.progress == null ? undefined : (JSON.parse(String(r.progress)) as Progress);
  }

  /** Run `id` marked for its runner to stop. */
  stop(id: number): Run {
    const [r] = this.#sql(`UPDATE runs SET stopping = 1 WHERE id = ? RETURNING *`, id);
    return runOf(r!);
  }

  /** The names of run `id`'s images, whose bytes are blobs. */
  images(id: number): string[] {
    return this.#sql(`SELECT name FROM images WHERE run = ?`, id).map((r) => String(r.name));
  }

  /** Run `id` and everything it keeps here gone (not its blobs). */
  remove(id: number): void {
    for (const table of ["log", "files", "trace", "images", "runs"]) this.#sql(`DELETE FROM ${table} WHERE ${table === "runs" ? "id" : "run"} = ?`, id);
  }

  /** Every convert run of run `from`. */
  conversions(from: number): Run[] {
    return this.#sql(`SELECT * FROM runs WHERE source = ?`, from).map(runOf);
  }

  /** The newest convert run of run `from` that hasn't failed. */
  conversion(from: number): Run | undefined {
    const [r] = this.#sql(`SELECT * FROM runs WHERE source = ? AND status != 'failed' ORDER BY id DESC LIMIT 1`, from);
    return r && runOf(r);
  }

  /** A convert run's app, now that its bundle is in. */
  setApp(id: number, app: App): Run {
    const [r] = this.#sql(`UPDATE runs SET app = ? WHERE id = ? RETURNING *`, JSON.stringify(app), id);
    return runOf(r!);
  }

  /** A queued run's agent, model and effort, changed before a runner takes it; undefined once one has. */
  setAgent(id: number, agent: Agent, model: string, effort: string): Run | undefined {
    const [r] = this.#sql(`UPDATE runs SET agent = ?, model = ?, effort = ? WHERE id = ? AND status = 'queued' RETURNING *`, agent, model, effort, id);
    return r && runOf(r);
  }

  /** The model the agent says the run runs on. */
  setModel(id: number, model: string): Run {
    const [r] = this.#sql(`UPDATE runs SET model = ? WHERE id = ? RETURNING *`, model, id);
    return runOf(r!);
  }

  /**
   * The oldest queued run for one of `agents`, of one of `kinds`, to run on `on`, now running on `runner` for
   * `claimant` (the caller's id); first, the runs `runner` left running for the same claimant fail. The runner's agents
   * are kept as what it runs (agents()).
   */
  claim(runner: string, claimant: string, agents: readonly Agent[], kinds: readonly Kind[] = ["build"], on: Place = "local", ticket?: string): { run?: Run; abandoned: Run[] } {
    const now = Date.now();
    // The same claim again (its answer was lost): the run it took, still running.
    if (ticket) {
      const [same] = this.#sql(`SELECT * FROM runs WHERE status = 'running' AND runner = ? AND claimant = ? AND ticket = ?`, runner, claimant, ticket);
      if (same) return { run: runOf(same), abandoned: [] };
    }
    this.#sql(`INSERT OR REPLACE INTO runners (name, agents, seen) VALUES (?, ?, ?)`, runner, JSON.stringify(agents), now);
    // Counted as finish counts them: the files it sent before it stopped stay. A run claimed before claimants were
    // kept has none, and no one can report on it, so its runner's next claim fails it.
    const abandoned = this.#sql(
      `UPDATE runs SET status = 'failed', finished = ?, error = 'The runner stopped during this run.',
        files = (SELECT count(*) FROM files WHERE files.run = runs.id), lines = (SELECT coalesce(sum(lines), 0) FROM files WHERE files.run = runs.id)
       WHERE status = 'running' AND runner = ? AND (claimant = ? OR claimant IS NULL) RETURNING *`,
      now,
      runner,
      claimant,
    ).map(runOf);
    if (!agents.length) return { abandoned };
    const [r] = this.#sql(
      `UPDATE runs SET status = 'running', started = ?, runner = ?, claimant = ?, ticket = ? WHERE id = (SELECT id FROM runs WHERE status = 'queued' AND agent IN (SELECT value FROM json_each(?)) AND ${KIND_SQL} IN (SELECT value FROM json_each(?)) AND coalesce(place, 'local') = ? ORDER BY id LIMIT 1) RETURNING *`,
      now,
      runner,
      claimant,
      ticket ?? null,
      JSON.stringify(agents),
      JSON.stringify(kinds),
      on,
    );
    return { run: r && runOf(r), abandoned };
  }

  /** Who claimed run `id` (the caller's id at claim). */
  claimant(id: number): string | undefined {
    const [r] = this.#sql(`SELECT claimant FROM runs WHERE id = ?`, id);
    return r?.claimant == null ? undefined : String(r.claimant);
  }

  index(run: Run): RunIndex {
    const { id, prompt } = run;
    return {
      prompt,
      samePrompt: this.#sql(`SELECT id FROM runs WHERE prompt = ? AND id < ?`, prompt, id).map((r) => Number(r.id)),
      log: this.entries(id),
      files: this.fileIndex(id),
      trace: this.traceIndex(id),
      ...this.detail(id, ["commits", "craft"]),
    };
  }

  fileIndex(id: number): RunIndex["files"] {
    return this.#sql(`SELECT path, size, lines, skipped, blob_oid, mode, rowid AS revision FROM files WHERE run = ? ORDER BY path`, id).map((r) => ({
      ...fileOf(r),
      ...(r.blob_oid == null && { revision: Number(r.revision) }),
    }));
  }

  traceIndex(id: number): RunIndex["trace"] {
    return this.#sql(`SELECT path, sum(size) AS n, min(seq) AS first FROM trace WHERE run = ? GROUP BY path ORDER BY first`, id)
      .map((r) => ({ path: String(r.path), length: Number(r.n), start: Number(r.first) }));
  }

  readLog(id: number, at: number): Page {
    const entries: Entry[] = [];
    let left = CHARS;
    let room = BYTES;
    for (const row of this.#sql(`SELECT kind, text, at, call, error, title FROM log WHERE run = ? AND seq >= ? ORDER BY seq LIMIT 80`, id, at)) {
      const entry = entryOf(row);
      room -= bytes(entry) + 1;
      left -= entry.text.length + (entry.call?.length ?? 0) + (entry.title?.length ?? 0);
      if (room < 0 || left < 0) break;
      entries.push(entry);
    }
    return { part: "log", entries, next: at + entries.length };
  }

  readFiles(id: number, paths: string[], at: number): Page {
    const files: Extract<Page, { part: "files" }>["files"] = [];
    let room = BYTES;
    let left = CHARS;
    for (const path of paths) {
      const [row] = this.#sql(`SELECT text, coalesce(blob_oid, rowid) AS version FROM files WHERE run = ? AND path = ?`, id, path);
      if (row?.text == null) break;
      const version = row.version as string | number;
      const rest = String(row.text).slice(at);
      const text = prefix(rest, room - bytes({ path, version }) - 16, left);
      if (!text && rest) break;
      const file = { path, version, text };
      files.push(file);
      if (text.length < rest.length) return { part: "files", files, next: at + text.length };
      room -= bytes(file) + 1;
      left -= text.length;
      at = 0;
      if (room < 10_000 || !left) break;
    }
    return { part: "files", files, next: 0 };
  }

  readTrace(id: number, path: string, at: number): Page {
    // Find the overlapping rows by their UTF-16 lengths. SQLite substr counts code points instead.
    const rows = this.#sql(
      `WITH offsets AS (
         SELECT seq, size, sum(size) OVER (ORDER BY seq) AS end, min(seq) OVER () AS first
         FROM trace WHERE run = ? AND path = ?
       )
       SELECT t.text, o.first, o.end - o.size AS pos FROM offsets o JOIN trace t ON t.run = ? AND t.seq = o.seq
       WHERE o.size > 0 AND o.end > ? AND o.end - o.size < ? ORDER BY o.seq`,
      id, path, id, at, at + CHARS,
    );
    const skip = at - Number(rows[0]?.pos ?? 0);
    const text = prefix(rows.map((r) => String(r.text)).join("").slice(skip), BYTES);
    return { part: "trace", start: Number(rows[0]?.first ?? -1), text, next: at + text.length };
  }

  /** The run's Detail, or only the parts asked for (get's include, so a big trace isn't read for nothing); `path` keeps one file. */
  detail(id: number): Detail;
  detail(id: number, parts: ["commits", "craft"]): Pick<Detail, "commits" | "craft">;
  detail(id: number, parts: readonly Part[], path?: string): Partial<Detail>;
  detail(id: number, parts: readonly Part[] = PARTS, path?: string): Partial<Detail> {
    const has = (part: Part) => parts.includes(part);
    const [r] = has("commits") ? this.#sql(`SELECT commits FROM runs WHERE id = ?`, id) : [];
    const progress = has("craft") ? this.progress(id) : undefined;
    return {
      ...(has("log") && {
        log: this.#sql(`SELECT kind, text, at, call, error, title FROM log WHERE run = ? ORDER BY seq`, id).map(entryOf),
      }),
      ...(has("files") && {
        files: this.#sql(`SELECT path, size, lines, text, skipped, blob_oid, mode FROM files WHERE run = ? AND (? IS NULL OR path = ?) ORDER BY path`, id, path ?? null, path ?? null).map(fileOf),
      }),
      ...(has("commits") && { commits: r ? (JSON.parse(String(r.commits)) as Commit[]) : [] }),
      ...(has("trace") && { trace: this.trace(id) }),
      ...(progress && { craft: progress }),
    };
  }

  /** The first `limit` paths of the run's files, those of files called `name` before the others, and how many files it has. */
  paths(id: number, name: string, limit: number): { paths: string[]; of: number } {
    const [r] = this.#sql(`SELECT count(*) AS n FROM files WHERE run = ?`, id);
    const end = `/${name}`;
    return { paths: this.#sql(`SELECT path FROM files WHERE run = ? ORDER BY substr('/' || path, -length(?)) = ? DESC, path LIMIT ?`, id, end, end, limit).map((f) => String(f.path)), of: Number(r!.n) };
  }

  /** The run's trace, its pieces in order. */
  trace(id: number): TraceChunk[] {
    return this.#sql(`SELECT path, text FROM trace WHERE run = ? ORDER BY seq`, id).map((c) => ({ path: String(c.path), text: String(c.text) }));
  }

  /** The characters the run's trace holds (UTF-16 units, as a string's length): of one file, or all of it. */
  traceChars(id: number, path?: string): number {
    const [r] = path === undefined ? this.#sql(`SELECT coalesce(sum(size), 0) AS n FROM trace WHERE run = ?`, id) : this.#sql(`SELECT coalesce(sum(size), 0) AS n FROM trace WHERE run = ? AND path = ?`, id, path);
    return Number(r!.n);
  }

  /** The characters of the run's trace that are Bakeoff's record of its commands (TRACE_RECORD), not the agent's. */
  traceRecordChars(id: number): number {
    const [r] = this.#sql(`SELECT coalesce(sum(size), 0) AS n FROM trace WHERE run = ? AND substr(path, 1, ?) = ?`, id, TRACE_RECORD.length, TRACE_RECORD);
    return Number(r!.n);
  }

  /** Appends pieces to the run's trace; `replace` paths lose what they held first. */
  addTrace(id: number, chunks: readonly TraceChunk[], replace: readonly string[] = []): void {
    // Allocate before deleting even the last row. A restart always has a fresh first seq, across host restarts too.
    let seq = Number(this.#sql(`SELECT coalesce(max(seq) + 1, 0) AS n FROM trace WHERE run = ?`, id)[0]!.n);
    if (replace.length) this.#sql(`DELETE FROM trace WHERE run = ? AND path IN (SELECT value FROM json_each(?))`, id, JSON.stringify(replace));
    for (const c of chunks) this.#sql(`INSERT INTO trace (run, seq, path, text, size) VALUES (?, ?, ?, ?, ?)`, id, seq++, c.path, c.text, c.text.length);
  }

  entries(id: number): number {
    return Number(this.#sql(`SELECT count(*) AS n FROM log WHERE run = ?`, id)[0]!.n);
  }

  /** Whether a log call with this ticket added entries to the run already. */
  logged(id: number, ticket: string): boolean {
    return this.#sql(`SELECT 1 FROM log WHERE run = ? AND ticket = ? LIMIT 1`, id, ticket).length > 0;
  }

  /** Adds entries to a run's output, now, the call's ticket on the first (logged). */
  log(id: number, entries: readonly Omit<Entry, "at">[], ticket?: string): Entry[] {
    const first = this.entries(id);
    const now = Date.now();
    const added = this.append(
      id,
      entries.map((e) => ({ ...e, at: now })),
    );
    if (ticket && added.length) this.#sql(`UPDATE log SET ticket = ? WHERE run = ? AND seq = ?`, ticket, id, first);
    return added;
  }

  /** Appends entries as they are, each with its own time. */
  append(id: number, entries: readonly Entry[]): Entry[] {
    let seq = this.entries(id);
    for (const e of entries) {
      this.#sql(`INSERT INTO log (run, seq, kind, text, at, call, error, title) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, id, seq++, e.kind, e.text, e.at, e.call ?? null, e.error ? 1 : null, e.title ?? null);
    }
    return [...entries];
  }

  /**
   * A run copied in from another file, as it was there (its id, times, runner, commits and app), ended already: it
   * stays copying, taking its output, files, trace and app's bundle as they arrive, until endCopy.
   */
  copyIn(run: Run, commits: readonly Commit[]): Run {
    // A copy of it that stopped partway (still copying) starts over: what arrived of it goes.
    if (this.copying(run.id)) this.remove(run.id);
    const [r] = this.#sql(
      `INSERT INTO runs (id, prompt, agent, model, effort, status, created, started, finished, runner, error, commits, source, app, files, lines, craft, place, base, test, copying)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1) RETURNING *`,
      run.id,
      run.prompt,
      run.agent,
      run.model ?? null,
      run.effort ?? null,
      run.status,
      run.created,
      run.started ?? null,
      run.finished ?? null,
      run.runner ?? null,
      run.error ?? null,
      JSON.stringify(commits),
      run.from ?? null,
      run.app ? JSON.stringify(run.app) : null,
      run.files,
      run.lines,
      run.craft ? JSON.stringify(run.craft) : null,
      run.on && run.on !== "local" ? run.on : null,
      run.base ? JSON.stringify(run.base) : null,
      run.test ?? null,
    );
    return runOf(r!);
  }

  /** Whether run `id` is a copy still arriving. */
  copying(id: number): boolean {
    return this.#sql(`SELECT 1 FROM runs WHERE id = ? AND copying = 1`, id).length > 0;
  }

  /** A copied run has all of it: its files and lines counted from what arrived. */
  endCopy(id: number): Run {
    const [r] = this.#sql(
      `UPDATE runs SET copying = NULL, files = (SELECT count(*) FROM files WHERE run = ?), lines = (SELECT coalesce(sum(lines), 0) FROM files WHERE run = ?) WHERE id = ? RETURNING *`,
      id,
      id,
      id,
    );
    return runOf(r!);
  }

  /** The run's files but `except` (paths): how many, and their texts' characters together. */
  fileTotals(id: number, except: readonly string[] = []): { files: number; chars: number } {
    const [r] = this.#sql(
      `SELECT count(*) AS n, coalesce(sum(length(text)), 0) AS chars FROM files WHERE run = ? AND path NOT IN (SELECT value FROM json_each(?))`,
      id,
      JSON.stringify(except),
    );
    return { files: Number(r!.n), chars: Number(r!.chars) };
  }

  /** Adds or replaces files of the run, and removes the paths in `removed`. */
  putFiles(id: number, files: readonly File[], removed: readonly string[] = []): void {
    if (removed.length) this.#sql(`DELETE FROM files WHERE run = ? AND path IN (SELECT value FROM json_each(?))`, id, JSON.stringify(removed));
    for (const f of files) {
      this.#sql(
        `INSERT OR REPLACE INTO files (run, path, size, lines, text, skipped, blob_oid, mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id, f.path, f.size, f.lines, f.text ?? null, f.skipped ?? null, f.oid ?? null, f.mode ?? null,
      );
    }
  }

  finish(id: number, status: "done" | "failed", commits: readonly Commit[], error: string | undefined): Run {
    const now = Date.now();
    const [r] = this.#sql(
      `UPDATE runs SET status = ?, finished = ?, error = ?, commits = ?,
        files = (SELECT count(*) FROM files WHERE run = ?), lines = (SELECT coalesce(sum(lines), 0) FROM files WHERE run = ?)
       WHERE id = ? RETURNING *`,
      status,
      now,
      error ?? null,
      JSON.stringify(commits),
      id,
      id,
      id,
    );
    return runOf(r!);
  }

  /** Fails the runs still running, in a duplicate of the file their runner reports to, and answers them. */
  leave(): Run[] {
    return this.#sql(`SELECT id FROM runs WHERE status = 'running'`).map(({ id }) => this.finish(Number(id), "failed", [], "This file was duplicated during this run. The original file has the rest of it."));
  }
}
