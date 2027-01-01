// Tracelake's store: agents' session files kept byte for byte, each as one blob (env.alto.blobs), and the index the
// page lists sessions by, in the file's SQLite.
//
// A file arrives as zstd frames, in order, each one request (at most 1 MB, a blob part): the CLI resumes a log at the
// offset held and sends other files whole. The blob is the frames one after another, which
// decompress to the file's exact bytes (zstd reads concatenated frames as one stream). Nothing is converted on the
// way in: the raw file is the truth, and the trajectory is made from it whenever someone reads it (@assistant-ui/trajectory).
//
//   machines  one row per machine name: who imports it (the Alto user whose append first used the name).
//   files     one row per file: where it came from (machine, agent, path in the agent's store), the session the
//             agent's converter says it belongs to, the raw bytes held (size), the blob's bytes and frames, the last 4 KB of raw bytes (so the CLI can tell an
//             append from a rewrite), and for a log, its summary (the converter's FileSummary) of the lines its
//             frames held whole. carry (an unfinished line kept for the next frame by an earlier version) is cleared
//             when the store opens; a non-empty one sets skip (the next frame starts inside a line), an empty one
//             only goes.
//   sessions  one row per session: the sums and picks of its files' summaries.
//   dropped   one row per session deleted: an append to any of its files is refused from then on (410 dropped), so a
//             scheduled import, which sends any file the store doesn't hold, doesn't bring it back.
//
// An append at offset 0 replaces the file (a new file, or one rewritten in place, such as a SQLite store). An append
// at any other offset must be exactly at the end of what is held, or it is refused with what is held, so a rerun
// of a log resumes. For a file sent whole, only the upload that last wrote offset 0 may continue.
// The blob part goes first and the row after: if the LiveWorker stops between them, the blob has a frame the row doesn't count; the next append finds
// the blob's parts and the row's frames apart, and starts that file over from 0.
//
// Only a machine's importer, or the Tracelake file's owner, appends under its name or deletes its sessions: another member's append is refused,
// whatever the path, so no one replaces or adds to a session someone else imported, nor starts one shown as theirs (a
// machine and a session are only names the CLI sends, and a session's files are all on its machine). A machine from
// before machines were kept goes to whoever imported most of its files (their per-file importer); one with none goes
// to the next import under its name.
import { agentFiles, emptySummary, isoTime, modelsOf, usageOf, type FileSummary } from "@assistant-ui/trajectory/convert";
import { decompress } from "fzstd";
import { fromTable } from "alto-ui/from-table";

/** The most raw bytes one frame may hold: the CLI's frames are at most 8 MB, so a frame's summary fits in one call. */
const MAX_FRAME_RAW = 16 * 1024 * 1024;
/** A path in an agent's store: what a converter knows a session's files by. */
const MAX_PATH = 512;
/** The raw bytes the row keeps of a file's end. */
const TAIL = 4096;
const MACHINE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

type AppendInput = { machine: unknown; agent: unknown; path: unknown; offset: unknown; upload: string };

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** What a blob store does for the store: env.alto.blobs's calls it uses. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options?: { type?: string; append?: boolean }): Promise<{ size: number; parts: number }>;
  head(key: string): { size: number; parts: number } | null | Promise<{ size: number; parts: number } | null>;
  get(key: string): Promise<{ body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<boolean>;
}

/** A session as the page lists it. */
export interface Session {
  machine: string;
  agent: string;
  session: string;
  /** The folder it ran in (its last part names the project). */
  cwd?: string;
  title?: string;
  /** The model that wrote the most of it. */
  model?: string;
  first?: string;
  last?: string;
  /** Tokens: input (with cache reads and writes), output, and the cache's share of input. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  files: number;
  /** Raw bytes of all its files, and what they take stored. */
  bytes: number;
  stored: number;
  /** When an import last changed one of its files (ms): a page showing it reads it again then, even when nothing else
   * in the row moved (a text edit of the same size). */
  updated?: number;
}

/** A file as the CLI asks after it: how much is held, and a hash of its last raw bytes. */
interface Held {
  agent: string;
  path: string;
  size: number;
  tail: string;
  upload?: string;
}

/** A session's file as the page fetches it. */
export interface Part {
  key: string;
  path: string;
  size: number;
  stored: number;
}

export class Refusal extends Error {
  readonly code: string;
  readonly status: number;
  readonly extra: Record<string, unknown>;
  constructor(code: string, message: string, status: number, extra: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
const asBytes = (v: unknown): Uint8Array => (v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array());
const concat = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};

/** The content size a zstd frame's header declares, or undefined (not a frame, or one that doesn't say). */
function frameSize(frame: Uint8Array): number | undefined {
  if (frame.length < 6 || frame[0] !== 0x28 || frame[1] !== 0xb5 || frame[2] !== 0x2f || frame[3] !== 0xfd) return undefined;
  const fhd = frame[4]!;
  const fcsFlag = fhd >> 6;
  const single = (fhd >> 5) & 1;
  const dictFlag = fhd & 3;
  let at = 5 + (single ? 0 : 1) + [0, 1, 2, 4][dictFlag]!;
  const bytes = fcsFlag === 0 ? (single ? 1 : 0) : [0, 2, 4, 8][fcsFlag]!;
  if (!bytes || frame.length < at + bytes) return undefined;
  let n = 0;
  for (let i = bytes - 1; i >= 0; i--) n = n * 256 + frame[at + i]!;
  return bytes === 2 ? n + 256 : n;
}

export class Store {
  readonly #sql: Sql;
  /** The last append of each file: two at one offset would both find it held, and both be written. */
  readonly #appending = new Map<string, Promise<unknown>>();
  #listeners = new Set<(s: Session, deleted?: true) => void>();
  /** usage's answer, kept as rows change (#write): adding them up reads every row, and each append asks. */
  #usage: { stored: number; blobs: number } | undefined;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS files (
      key TEXT PRIMARY KEY, machine TEXT NOT NULL, agent TEXT NOT NULL, path TEXT NOT NULL, session TEXT NOT NULL, role TEXT NOT NULL,
      size INTEGER NOT NULL, stored INTEGER NOT NULL, frames INTEGER NOT NULL, tail BLOB NOT NULL, tail_hash TEXT NOT NULL,
      summary TEXT, carry BLOB, skip INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, importer TEXT, upload TEXT,
      UNIQUE (machine, agent, path))`);
    // Files from before importers were kept (importer: who imported the file, from before machines were kept).
    try {
      sql(`SELECT importer FROM files LIMIT 0`);
    } catch {
      sql(`ALTER TABLE files ADD COLUMN importer TEXT`);
    }
    // Whole files from before uploads were identified are sent again once.
    try {
      sql(`SELECT upload FROM files LIMIT 0`);
    } catch {
      sql(`ALTER TABLE files ADD COLUMN upload TEXT`);
    }
    // An unfinished line an earlier version kept for the next frame: dropped, and the next frame's rest of it left out.
    // An empty carry (the frame ended on a line end) only goes: the next frame starts on a line. The column stays
    // (empty) so that version, run again, still writes its rows.
    sql(`UPDATE files SET skip = CASE WHEN length(carry) > 0 THEN 1 ELSE skip END, carry = NULL WHERE carry IS NOT NULL`);
    sql(`CREATE TABLE IF NOT EXISTS machines (machine TEXT PRIMARY KEY, importer TEXT NOT NULL)`);
    sql(`CREATE INDEX IF NOT EXISTS files_session ON files (machine, agent, session)`);
    sql(`CREATE TABLE IF NOT EXISTS sessions (
      machine TEXT NOT NULL, agent TEXT NOT NULL, session TEXT NOT NULL, cwd TEXT, title TEXT, model TEXT, first TEXT, last TEXT,
      input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_write INTEGER NOT NULL,
      files INTEGER NOT NULL, bytes INTEGER NOT NULL, stored INTEGER NOT NULL,
      PRIMARY KEY (machine, agent, session))`);
    sql(`CREATE TABLE IF NOT EXISTS dropped (machine TEXT NOT NULL, agent TEXT NOT NULL, session TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (machine, agent, session))`);
  }

  /** Runs `fn` with each session whose row changed, and with each one deleted (`deleted`). */
  listen(fn: (s: Session, deleted?: true) => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  sessions(): Session[] {
    return this.#sql(
      `SELECT s.*, (SELECT max(updated) FROM files f WHERE f.machine = s.machine AND f.agent = s.agent AND f.session = s.session) AS updated
       FROM sessions s ORDER BY julianday(s.last) DESC`,
    ).map(toSession);
  }

  /** What the file holds from one machine: each file's size and the hash of its last raw bytes. */
  held(machine: string): Held[] {
    return this.#sql(`SELECT agent, path, size, tail_hash, upload FROM files WHERE machine = ? ORDER BY agent, path`, machine).map((r) => ({
      agent: String(r.agent), path: String(r.path), size: Number(r.size), tail: String(r.tail_hash), ...(r.upload ? { upload: String(r.upload) } : {}),
    }));
  }

  /** The sessions deleted from one machine: an import skips them. */
  dropped(machine: string): { agent: string; session: string }[] {
    return this.#sql(`SELECT agent, session FROM dropped WHERE machine = ?`, machine).map((r) => ({ agent: String(r.agent), session: String(r.session) }));
  }

  /** The bytes every blob takes, and how many there are. */
  usage(): { stored: number; blobs: number } {
    if (!this.#usage) {
      const [r] = this.#sql(`SELECT coalesce(sum(stored), 0) AS stored, count(*) AS blobs FROM files`);
      this.#usage = { stored: Number(r!.stored), blobs: Number(r!.blobs) };
    }
    return { ...this.#usage };
  }

  /** Runs a query that writes or deletes the row of `key`, and no other in files. */
  #write(key: string, query: string, ...bindings: unknown[]) {
    const { stored, blobs } = this.usage();
    const read = () => this.#sql(`SELECT stored FROM files WHERE key = ?`, key);
    const was = read();
    this.#sql(query, ...bindings);
    const now = read();
    this.#usage = { stored: stored + Number(now[0]?.stored ?? 0) - Number(was[0]?.stored ?? 0), blobs: blobs + now.length - was.length };
  }

  /** A session's files. The + keeps SQLite on files_session: for a plain path it reads all the machine's files, which are in that order. */
  parts(machine: string, agent: string, session: string): Part[] {
    return this.#sql(`SELECT key, path, size, stored FROM files WHERE machine = ? AND agent = ? AND session = ? ORDER BY +path`, machine, agent, session).map((r) => ({ key: String(r.key), path: String(r.path), size: Number(r.size), stored: Number(r.stored) }));
  }

  /** The file a blob key holds: its path in the agent's store and its raw size. */
  fileOf(key: string): { path: string; size: number } | undefined {
    const [r] = this.#sql(`SELECT path, size FROM files WHERE key = ?`, key);
    return r && { path: String(r.path), size: Number(r.size) };
  }

  /**
   * Appends one zstd frame of a file's bytes at `offset`, for `by` (the caller: their Alto user, and whether they own
   * the Tracelake file): 0 replaces the file, anything else must be what is held. Answers the raw size held after it.
   * Refuses (Refusal) a frame at the wrong offset with what is held, a machine someone else imports (unless `by` is the
   * owner), a path no converter knows, and a frame that isn't one or holds too much.
   */
  append(blobs: Blobs, input: AppendInput, frame: Uint8Array, by: { user: string; owner: boolean }): Promise<{ size: number }> {
    const { machine, agent, path } = input;
    const file = JSON.stringify([machine, agent, path]);
    const run = (this.#appending.get(file) ?? Promise.resolve()).catch(() => {}).then(() => this.#append(blobs, input, frame, by));
    this.#appending.set(file, run);
    return run.finally(() => this.#appending.get(file) === run && this.#appending.delete(file));
  }

  async #append(blobs: Blobs, input: AppendInput, frame: Uint8Array, by: { user: string; owner: boolean }): Promise<{ size: number }> {
    const now = Date.now();
    const { machine, agent, path } = input;
    const offset = Number(input.offset);
    if (typeof machine !== "string" || !MACHINE.test(machine)) throw new Refusal("bad-machine", "A machine is 1 to 64 letters, digits, dots, dashes or underscores.", 400);
    const converter = typeof agent === "string" ? fromTable(agentFiles, agent) : undefined;
    if (!converter) throw new Refusal("bad-agent", `Tracelake reads ${Object.keys(agentFiles).join(" and ")}.`, 400);
    const role = typeof path === "string" && path.length <= MAX_PATH ? converter.roleOf(path) : undefined;
    if (!role) throw new Refusal("bad-path", `${String(path).slice(0, 100)} isn't one of ${agent}'s session files.`, 400);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Refusal("bad-offset", "offset is the raw bytes held before this frame.", 400);
    const upload = role.log ? null : input.upload;
    if (!role.log && !/^[a-f0-9-]{36}$/.test(input.upload)) throw new Refusal("bad-upload", "This tracelake command is older than the file it imports into. Install it again from Tracelake's Import, then run it once more.", 400);
    const declared = frameSize(frame);
    if (declared === undefined || declared > MAX_FRAME_RAW) throw new Refusal("bad-frame", `Send one zstd frame that says its size, of at most ${MAX_FRAME_RAW} bytes.`, 400);
    let raw: Uint8Array;
    try {
      raw = decompress(frame, new Uint8Array(declared));
    } catch {
      throw new Refusal("bad-frame", "That frame doesn't decompress.", 400);
    }
    const p = path as string;
    const importer = this.#importer(machine) ?? by.user;
    if (importer !== by.user && !by.owner) {
      throw new Refusal("not-yours", `Someone else imports ${machine}: only they and this file's owner add files under it. To import yourself, use another --machine.`, 403);
    }
    // By session, not path: a new file of a deleted session (a sub-agent's log) would bring part of it back.
    const dropped = () => this.#sql(`SELECT 1 FROM dropped WHERE machine = ? AND agent = ? AND session = ?`, machine, agent, role.session).length > 0;
    const refuseDropped = () => new Refusal("dropped", "This session was deleted from the file, so it isn't imported again.", 410);
    if (dropped()) throw refuseDropped();
    const key = `f${(await sha256(new TextEncoder().encode(`${machine}\n${agent}\n${p}`))).slice(0, 40)}`;
    let row: Record<string, unknown> | undefined = this.#sql(`SELECT * FROM files WHERE key = ?`, key)[0];
    if (offset !== 0 && upload && row?.upload !== upload) throw new Refusal("upload", "Another upload has replaced this one or the file is missing.", 409);
    if (row && offset !== 0) {
      const blob = await blobs.head(key);
      if (!blob || blob.parts !== Number(row.frames) || blob.size !== Number(row.stored)) {
        // The blob and the row disagree (the LiveWorker stopped between them): the file starts over.
        await blobs.delete(key);
        this.#write(key, `DELETE FROM files WHERE key = ?`, key);
        row = undefined;
      }
    }
    const held = row ? Number(row.size) : 0;
    if (offset !== 0 && offset !== held) throw new Refusal("offset", `This file holds ${held} bytes of it.`, 409, { size: held });

    const fresh = offset === 0;
    const size = (fresh ? 0 : held) + raw.length;
    const tail = concat(fresh ? new Uint8Array() : asBytes(row!.tail), raw).slice(-TAIL);
    let summary: FileSummary | undefined;
    let skip = false;
    if (role.log) {
      // Only the lines a frame holds whole are summarized; nothing of a line is kept in the row for the next frame. The
      // importer cuts frames at line ends, and cuts a line only when it alone doesn't fit in one (tool results and
      // pasted images, which give the summary only a time and a folder). A frame that ends inside a line leaves the
      // rest of that line, up to the next frame's first line end, out (skip).
      summary = fresh || !row!.summary ? emptySummary() : (JSON.parse(String(row!.summary)) as FileSummary);
      let bytes = raw;
      if (!fresh && Number(row!.skip) === 1) {
        const nl = bytes.indexOf(10);
        bytes = nl === -1 ? new Uint8Array() : bytes.subarray(nl + 1);
        skip = nl === -1;
      }
      const end = bytes.lastIndexOf(10);
      const lines = new TextDecoder().decode(bytes.subarray(0, end + 1)).split("\n");
      for (const line of lines) converter.summarize(summary, line);
      if (end + 1 < bytes.length) skip = true;
    }

    let put: { size: number; parts: number };
    try {
      put = await blobs.put(key, frame, { type: "application/zstd", ...(fresh ? {} : { append: true }) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = (error as { code?: unknown }).code;
      if (code === "full" || code === "too-big" || /^(full|too-big)\b/.test(message)) throw new Refusal("full", `Tracelake's file is full: ${message}`, 507);
      throw error;
    }
    const tailHash = await sha256(tail);
    // Deleted while this frame was on its way: its blob goes too, and no row brings the session back. From here to the
    // row nothing awaits, so a delete can't land in between.
    if (dropped()) {
      await blobs.delete(key);
      throw refuseDropped();
    }
    this.#write(
      key,
      `INSERT INTO files (key, machine, agent, path, session, role, size, stored, frames, tail, tail_hash, summary, skip, updated, upload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET size = excluded.size, stored = excluded.stored, frames = excluded.frames, tail = excluded.tail,
         tail_hash = excluded.tail_hash, summary = excluded.summary, skip = excluded.skip, updated = excluded.updated, upload = excluded.upload`,
      key, machine, agent, p, role.session, role.role, size, put.size, put.parts, tail, tailHash, summary ? JSON.stringify(summary) : null, skip ? 1 : 0, now, upload,
    );
    this.#sql(`INSERT OR IGNORE INTO machines (machine, importer) VALUES (?, ?)`, machine, importer);
    this.#refresh(machine, agent as string, role.session);
    return { size };
  }

  /**
   * Deletes a session for `by` (its machine's importer, or the file's owner): its files' blobs and rows, and its row,
   * kept as dropped first so no append brings it back meanwhile. Answers how many files went.
   */
  async drop(blobs: Blobs, machine: string, agent: string, session: string, by: { user: string; owner: boolean }): Promise<{ files: number }> {
    const files = this.#sql(`SELECT key FROM files WHERE machine = ? AND agent = ? AND session = ?`, machine, agent, session).map((r) => String(r.key));
    if (!files.length) throw new Refusal("not-found", "No such session.", 404);
    if (!this.mayDrop(machine, by)) throw new Refusal("not-yours", `Someone else imports ${machine}: only they and this file's owner delete its sessions.`, 403);
    this.#sql(`INSERT OR REPLACE INTO dropped (machine, agent, session, at) VALUES (?, ?, ?, ?)`, machine, agent, session, Date.now());
    for (const key of files) {
      await blobs.delete(key);
      this.#write(key, `DELETE FROM files WHERE key = ?`, key);
    }
    this.#sql(`DELETE FROM sessions WHERE machine = ? AND agent = ? AND session = ?`, machine, agent, session);
    const gone: Session = { machine, agent, session, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, files: 0, bytes: 0, stored: 0 };
    for (const fn of this.#listeners) fn(gone, true);
    return { files: files.length };
  }

  /** Whether `by` may delete a machine's sessions: its importer, or the file's owner. */
  mayDrop(machine: string, by: { user: string; owner: boolean }): boolean {
    return by.owner || this.#importer(machine) === by.user;
  }

  /** Who imports under a machine name: its row, else (from before machines were kept) who imported most of its files. */
  #importer(machine: string): string | undefined {
    const [m] = this.#sql(`SELECT importer FROM machines WHERE machine = ?`, machine);
    if (m) return String(m.importer);
    const [f] = this.#sql(`SELECT importer FROM files WHERE machine = ? AND importer IS NOT NULL GROUP BY importer ORDER BY count(*) DESC, min(updated) LIMIT 1`, machine);
    return f ? String(f.importer) : undefined;
  }

  /** The session's row, from its files. */
  #refresh(machine: string, agent: string, session: string) {
    const rows = this.#sql(`SELECT path, role, size, stored, summary, updated FROM files WHERE machine = ? AND agent = ? AND session = ?`, machine, agent, session);
    const s: Session = { machine, agent, session, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, files: rows.length, bytes: 0, stored: 0 };
    for (const r of rows) s.updated = Math.max(s.updated ?? 0, Number(r.updated));
    const models: Record<string, number> = {};
    let mainModels: Record<string, number> | undefined;
    for (const r of rows) {
      s.bytes += Number(r.size);
      s.stored += Number(r.stored);
      if (!r.summary) continue;
      const f = JSON.parse(String(r.summary)) as FileSummary;
      const u = usageOf(f);
      s.input += u.input;
      s.output += u.output;
      s.cacheRead += u.cacheRead;
      s.cacheWrite += u.cacheWrite;
      // As instants: a summary kept before isoTime may spell its times another way.
      const first = isoTime(f.first);
      const last = isoTime(f.last);
      if (first && (!s.first || first < s.first)) s.first = first;
      if (last && (!s.last || last > s.last)) s.last = last;
      const m = modelsOf(f);
      for (const [k, v] of Object.entries(m)) models[k] = (models[k] ?? 0) + v;
      if (r.role === "main") {
        mainModels = m;
        if (f.title) s.title = f.title;
        if (f.cwd) s.cwd = f.cwd;
      } else if (!s.cwd && f.cwd) s.cwd = f.cwd;
    }
    const pick = (m: Record<string, number> | undefined) => Object.entries(m ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    const model = pick(mainModels) ?? pick(models);
    if (model) s.model = model;
    this.#sql(
      `INSERT INTO sessions (machine, agent, session, cwd, title, model, first, last, input, output, cache_read, cache_write, files, bytes, stored)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (machine, agent, session) DO UPDATE SET cwd = excluded.cwd, title = excluded.title, model = excluded.model, first = excluded.first,
         last = excluded.last, input = excluded.input, output = excluded.output, cache_read = excluded.cache_read, cache_write = excluded.cache_write,
         files = excluded.files, bytes = excluded.bytes, stored = excluded.stored`,
      machine, agent, session, s.cwd ?? null, s.title ?? null, s.model ?? null, s.first ?? null, s.last ?? null, s.input, s.output, s.cacheRead, s.cacheWrite, s.files, s.bytes, s.stored,
    );
    for (const fn of this.#listeners) fn(s);
  }
}

function toSession(r: Record<string, unknown>): Session {
  const opt = (k: string) => (r[k] === null || r[k] === undefined ? undefined : String(r[k]));
  const s: Session = {
    machine: String(r.machine),
    agent: String(r.agent),
    session: String(r.session),
    input: Number(r.input),
    output: Number(r.output),
    cacheRead: Number(r.cache_read),
    cacheWrite: Number(r.cache_write),
    files: Number(r.files),
    bytes: Number(r.bytes),
    stored: Number(r.stored),
    ...(r.updated != null && { updated: Number(r.updated) }),
  };
  for (const [k, col] of [["cwd", "cwd"], ["title", "title"], ["model", "model"], ["first", "first"], ["last", "last"]] as const) {
    const v = opt(col);
    if (v !== undefined) s[k] = v;
  }
  return s;
}
