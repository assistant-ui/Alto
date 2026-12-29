// What each person on a repository has changed there and not committed yet: files with their text, and the commit message.
// It is theirs alone. The file's owner and its editors can't see it, whatever they ask, so:
//
// - It is only in tables named _private_…, which no copy of the file has, and by whose column "user" the platform deletes a
//   person's rows as their account goes (workers/cloud/apps/store/fork-copy.ts SKIPPED). Written out here, with no trigger on them, and
//   nothing of a draft anywhere else: not among the uploads, the git objects or the answers, which are in every copy.
// - `user` is only ever env.alto.caller().user (index.ts #draftCall), as here: no call names a person.
// - A path or a text is never in an address or in an error's words: those are logged.
//
// Two devices of one person come together by versions. Each path, and the message, has the number it was last changed at (`v`):
// the time in microseconds, or one more than the last. So none is given twice, also where everything of theirs went in between
// or a restore took the file back, and no row need stay to count them:
// a row under a person is work of theirs (fork-copy.ts SKIPPED). A change says which one it was made over (`was`): where
// another device changed the same thing since, both stay, that one's beside it under a name of its own. Where the device itself
// wrote what is there (`device`), its next one goes over that, also when it never heard the answer. Its saves are numbered: one
// that arrives after a later one is refused, so nothing older comes back.
import { OBJECT_MAX } from "../shared/git";
import { beside, same } from "../shared/versions";
import type { Sql } from "./sqlfs";

const MB = 1024 * 1024;
export const DRAFT_LIMITS = {
  /** One person's, and everybody's in one repository, which has 256 MB for all it holds. */
  bytes: 32 * MB,
  allBytes: 96 * MB,
  files: 2000,
  /** A file's (the page leaves bigger ones out, there.ts), a path's and the message's. */
  fileBytes: OBJECT_MAX,
  pathChars: 4096,
  messageChars: 100_000,
} as const;
/** A row holds this much of a file: SQLite here takes at most 2 MB. */
const CHUNK = MB;
/** A big file comes in parts first. What nobody used after this long goes. */
const PARTS_MS = 60 * 60_000;
/** How many of those one person may have waiting. */
const UPLOADS = 8;
/** How often it is looked who is off the file, and how long after its time a look counts as lost. */
const SWEEP_MS = 24 * 3600_000;
const SWEEP_LATE_MS = 10 * 60_000;
/** In a person's place in _private_left: when the next look is; in _private_last: each number that was the last one given. There, and not in the app's own storage, so that no copy has it. */
const NEXT = "";
/** So many of those are kept. A device that knows only an older one sends all of its person's again: it isn't lost, at worst it is back. */
const LASTS = 20_000;
/** How long the number of a device's last save is kept: no call is on its way for longer. */
const CALLS_MS = 24 * 3600_000;
/** And of how many of one person's saves. An older one of theirs could come late after that; nobody else can bring it about. */
const CALLS = 1000;
/** How long those of somebody taken off the file stay, in case they come back. */
export const LEFT_MS = 30 * 24 * 3600_000;

/** A refusal in fixed words. */
export class DraftRefused extends Error {
  constructor(
    readonly code: "bad-request" | "draft-full" | "draft-file" | "draft-missing" | "draft-late",
    message: string,
  ) {
    super(message);
  }
}
const FULL = "Your uncommitted changes in this repository are at their limit. Commit or discard some.";

/** One changed file. `base`: the blob it was changed from (null: there was none). `size` null: deleted. */
export interface DraftFile {
  path: string;
  v: number;
  base?: string | null;
  size: number | null;
}
export interface DraftState {
  /** Of a save, the last number it gave; else that of their last one, 0 where nothing of theirs is left. What a device says it knows (wasLast). Never anybody else's: that they save is theirs to know, too. */
  v: number;
  message: { text: string; v: number };
  files: DraftFile[];
}
export interface DraftChange {
  /** `was`: the version it was changed over, none if there was none. `bytes` null: deleted. `upload`: its bytes came in parts. */
  put: { path: string; was?: number; base?: string | null; bytes?: Uint8Array | null; upload?: string }[];
  drop: { path: string; was: number }[];
  message?: { text: string; was?: number };
  /** The name one browser's saves have here until it hears that all of it came, by chance and for one person and repository alone, and the number of this one. */
  device: string;
  n: number;
}

/** Everybody who has something here. */
const THEIRS = `SELECT user FROM _private_files UNION SELECT user FROM _private_notes UNION SELECT user FROM _private_parts`;

export class Drafts {
  constructor(
    private readonly sql: Sql,
    private readonly transaction: <T>(fn: () => T) => T,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_files (user TEXT NOT NULL, path TEXT NOT NULL, v INTEGER NOT NULL, base TEXT, based INTEGER NOT NULL, size INTEGER, PRIMARY KEY (user, path))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_data (user TEXT NOT NULL, path TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (user, path, n))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_notes (user TEXT PRIMARY KEY, v INTEGER NOT NULL, message TEXT NOT NULL, message_v INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_parts (user TEXT NOT NULL, id TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, id, n))`);
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_left (user TEXT PRIMARY KEY, since INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_last (user TEXT NOT NULL, v INTEGER NOT NULL, PRIMARY KEY (user, v))`);
    // Under nobody (NEXT) once the person has nothing here, as a person's row is work of theirs.
    sql.exec(`CREATE TABLE IF NOT EXISTS _private_calls (user TEXT NOT NULL, device TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, device))`);
    // Which device wrote all of it: '' where more than one did, or it isn't known.
    if (!this.#rows(`SELECT 1 FROM pragma_table_info('_private_files') WHERE name = 'device'`).length) sql.exec(`ALTER TABLE _private_files ADD COLUMN device TEXT NOT NULL DEFAULT ''`);
    if (!this.#rows(`SELECT 1 FROM pragma_table_info('_private_notes') WHERE name = 'device'`).length) sql.exec(`ALTER TABLE _private_notes ADD COLUMN device TEXT NOT NULL DEFAULT ''`);
  }

  #rows(query: string, ...bindings: unknown[]) {
    return this.sql.exec(query, ...bindings).toArray();
  }

  read(user: string): DraftState {
    const note = this.#rows(`SELECT v, message, message_v FROM _private_notes WHERE user = ?`, user)[0];
    return {
      v: Number(note?.v ?? 0),
      message: { text: String(note?.message ?? ""), v: Number(note?.message_v ?? 0) },
      files: this.#rows(`SELECT path, v, base, based, size FROM _private_files WHERE user = ? ORDER BY path`, user).map((r) => ({
        path: String(r.path),
        v: Number(r.v),
        ...(r.based ? { base: r.base as string | null } : {}),
        size: r.size === null ? null : Number(r.size),
      })),
    };
  }

  /** The bytes of their change to `path`, and its version; undefined where there is none, or it is deleted. */
  file(user: string, path: string): { v: number; bytes: Uint8Array } | undefined {
    const row = this.#rows(`SELECT v, size FROM _private_files WHERE user = ? AND path = ?`, user, path)[0];
    return row && row.size !== null ? { v: Number(row.v), bytes: this.#bytes(user, path, Number(row.size)) } : undefined;
  }

  #bytes(user: string, path: string, size: number): Uint8Array {
    const all = new Uint8Array(size);
    let at = 0;
    for (const { data } of this.#rows(`SELECT data FROM _private_data WHERE user = ? AND path = ? ORDER BY n`, user, path)) {
      const part = new Uint8Array(data as ArrayBuffer);
      all.set(part, at);
      at += part.byteLength;
    }
    return all;
  }

  /** Uploads nobody finished go, and the numbers of calls long past. With somebody's last one gone, nothing of theirs is left to wait for (sweep): no row stays under them. */
  #expire(now: number) {
    this.sql.exec(`DELETE FROM _private_parts WHERE at < ?`, now - PARTS_MS);
    this.sql.exec(`DELETE FROM _private_calls WHERE at < ?`, now - CALLS_MS);
    this.sql.exec(`DELETE FROM _private_left WHERE user <> ? AND user NOT IN (${THEIRS})`, NEXT);
  }

  /** Part `n` of a file too big for one call, until a change names its `id`. */
  part(user: string, id: string, n: number, data: Uint8Array, now = Date.now()): void {
    this.transaction(() => {
      this.#expire(now);
      if (Number(this.#rows(`SELECT COUNT(DISTINCT id) AS n FROM _private_parts WHERE user = ? AND id <> ?`, user, id)[0]!.n) >= UPLOADS) throw new DraftRefused("draft-full", "Too many files are on their way at once. Try again in a moment.");
      const { size } = this.#rows(`SELECT COALESCE(SUM(LENGTH(data)), 0) AS size FROM _private_parts WHERE user = ? AND id = ? AND n <> ?`, user, id, n)[0]!;
      if (Number(size) + data.byteLength > DRAFT_LIMITS.fileBytes) throw new DraftRefused("draft-file", `A file is at most ${DRAFT_LIMITS.fileBytes / MB} MB here.`);
      this.sql.exec(`INSERT OR REPLACE INTO _private_parts (user, id, n, data, at) VALUES (?, ?, ?, ?, ?)`, user, id, n, data, now);
      this.#room(user);
    });
  }

  #upload(user: string, id: string): Uint8Array {
    const parts = this.#rows(`SELECT n, data FROM _private_parts WHERE user = ? AND id = ? ORDER BY n`, user, id);
    if (!parts.length || parts.some((p, i) => Number(p.n) !== i)) throw new DraftRefused("draft-missing", "Some of this file didn't arrive. Send it again.");
    const all = new Uint8Array(parts.reduce((n, p) => n + (p.data as ArrayBuffer).byteLength, 0));
    let at = 0;
    for (const p of parts) {
      all.set(new Uint8Array(p.data as ArrayBuffer), at);
      at += (p.data as ArrayBuffer).byteLength;
    }
    return all;
  }

  /** The last number given to anything here, whoever's: never told. */
  #last(): number {
    return Number(this.#rows(`SELECT MAX(v) AS v FROM _private_last WHERE user = ?`, NEXT)[0]?.v ?? 0);
  }
  /**
   * Whether `v` was the last number at some time. One it wasn't, though a device heard so, is from after the moment a restore took
   * the repository back to, however much was saved since: what that device misses here isn't gone. So are the oldest, after LASTS.
   * The number of what `user` has now is always known, however old: it is what a read answers.
   */
  wasLast(user: string, v: number): boolean {
    return v === 0 || this.#rows(`SELECT 1 FROM _private_last WHERE user = ? AND v = ? UNION ALL SELECT 1 FROM _private_notes WHERE user = ? AND v = ?`, NEXT, v, user, v).length > 0;
  }

  /** Whoever has nothing here any more has no row: the numbers stay as nobody's, so that what comes late is still refused. */
  #nobodys(user: string) {
    this.sql.exec(`UPDATE OR REPLACE _private_calls SET user = ? WHERE user = ?`, NEXT, user);
    this.#newest(NEXT, LASTS);
  }
  #newest(user: string, most: number) {
    this.sql.exec(`DELETE FROM _private_calls WHERE user = ? AND at < (SELECT at FROM _private_calls WHERE user = ? ORDER BY at DESC LIMIT 1 OFFSET ?)`, user, user, most - 1);
  }

  /** Keeps a change of theirs, whole or not at all, and answers what they have then. */
  save(user: string, change: DraftChange, now = Date.now()): DraftState {
    const { device } = change;
    // Nothing to do, and nothing to note.
    if (!change.put.length && !change.drop.length && !change.message) return this.read(user);
    return this.transaction(() => {
      this.sql.exec(`DELETE FROM _private_calls WHERE at < ?`, now - CALLS_MS);
      if (Number(this.#rows(`SELECT MAX(n) AS n FROM _private_calls WHERE user IN (?, ?) AND device = ?`, user, NEXT, device)[0]?.n ?? 0) >= change.n) throw new DraftRefused("draft-late", "A later change of this browser's is here.");
      this.sql.exec(`INSERT OR REPLACE INTO _private_calls (user, device, n, at) VALUES (?, ?, ?, ?)`, user, device, change.n, now);
      this.#newest(user, CALLS);
      const its = new Set(this.#rows(`SELECT path FROM _private_files WHERE user = ? AND device = ?`, user, device).map((r) => String(r.path)));
      const was = this.read(user);
      let v = Math.max(was.v, now * 1000, this.#last());
      const there = new Map(was.files.map((f) => [f.path, f]));
      for (const p of change.put) {
        const bytes = p.upload === undefined ? (p.bytes ?? null) : this.#upload(user, p.upload);
        if (bytes && bytes.byteLength > DRAFT_LIMITS.fileBytes) throw new DraftRefused("draft-file", `A file is at most ${DRAFT_LIMITS.fileBytes / MB} MB here.`);
        const old = there.get(p.path);
        // Another device changed it since: unless to the same, which is both's, that one stays beside this one. A deletion has nothing to keep.
        const unseen = !!old && old.v !== p.was && !its.has(p.path) && old.size !== null;
        const both = unseen && !!bytes && old.size === bytes.byteLength && same(bytes, this.#bytes(user, p.path, old.size!));
        if (unseen && !both) {
          const to = beside(p.path, "other device", there);
          this.sql.exec(`UPDATE _private_files SET path = ?, v = ?, base = NULL, based = 1, device = '' WHERE user = ? AND path = ?`, to, ++v, user, p.path);
          this.sql.exec(`UPDATE _private_data SET path = ? WHERE user = ? AND path = ?`, to, user, p.path);
          there.set(to, { ...old, path: to, v });
        }
        this.#drop(user, p.path);
        this.sql.exec(`INSERT INTO _private_files (user, path, v, base, based, size, device) VALUES (?, ?, ?, ?, ?, ?, ?)`, user, p.path, ++v, p.base ?? null, p.base === undefined ? 0 : 1, bytes ? bytes.byteLength : null, both ? "" : device);
        for (let n = 0; bytes && n * CHUNK < bytes.byteLength; n++) this.sql.exec(`INSERT INTO _private_data (user, path, n, data) VALUES (?, ?, ?, ?)`, user, p.path, n, bytes.slice(n * CHUNK, (n + 1) * CHUNK));
        there.set(p.path, { path: p.path, v, size: bytes ? bytes.byteLength : null });
        if (p.upload !== undefined) this.sql.exec(`DELETE FROM _private_parts WHERE user = ? AND id = ?`, user, p.upload);
      }
      // One that another device changed since stays.
      for (const { path, was: over } of change.drop) if ((there.get(path)?.v === over || its.has(path)) && there.delete(path)) this.#drop(user, path), v++;
      let { text, v: messageV } = was.message;
      let writer = String(this.#rows(`SELECT device FROM _private_notes WHERE user = ?`, user)[0]?.device ?? "");
      const seen = !text || messageV === (change.message?.was ?? 0) || writer === device;
      if (change.message && (change.message.text !== text || !seen)) {
        const mine = change.message.text;
        // Under the other's, but for the lines that are there already.
        text = seen || mine.includes(text) ? mine : [text, ...mine.split("\n").filter((line) => line && !text.split("\n").includes(line))].join("\n");
        writer = seen ? device : "";
        if (text.length > DRAFT_LIMITS.messageChars) throw new DraftRefused("draft-full", "This commit message is too long.");
        messageV = ++v;
      }
      if (there.size > DRAFT_LIMITS.files) throw new DraftRefused("draft-full", FULL);
      if (there.size || text) this.sql.exec(`INSERT OR REPLACE INTO _private_notes (user, v, message, message_v, device) VALUES (?, ?, ?, ?, ?)`, user, v, text, messageV, writer);
      else {
        this.sql.exec(`DELETE FROM _private_notes WHERE user = ?`, user);
        this.sql.exec(`DELETE FROM _private_left WHERE user = ?`, user);
        this.#nobodys(user);
      }
      this.#room(user);
      this.sql.exec(`INSERT OR REPLACE INTO _private_last (user, v) VALUES (?, ?)`, NEXT, v);
      this.sql.exec(`DELETE FROM _private_last WHERE user = ? AND v <= (SELECT v FROM _private_last WHERE user = ? ORDER BY v DESC LIMIT 1 OFFSET ?)`, NEXT, NEXT, LASTS);
      return { ...this.read(user), v };
    });
  }

  #drop(user: string, path: string) {
    this.sql.exec(`DELETE FROM _private_files WHERE user = ? AND path = ?`, user, path);
    this.sql.exec(`DELETE FROM _private_data WHERE user = ? AND path = ?`, user, path);
  }

  #room(user: string) {
    const size = (of: string, ...who: string[]) =>
      Number(this.#rows(`SELECT (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM _private_data ${of}) + (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM _private_parts ${of}) AS n`, ...who, ...who)[0]!.n);
    if (size("WHERE user = ?", user) > DRAFT_LIMITS.bytes) throw new DraftRefused("draft-full", FULL);
    // Not whose the others' are, nor that there are any.
    if (size("") > DRAFT_LIMITS.allBytes) throw new DraftRefused("draft-full", "This repository has no room for more uncommitted changes. Commit or discard some.");
  }

  /** Everything of theirs goes: they are off the file for good. */
  forget(user: string): void {
    this.transaction(() => {
      this.sql.exec(`DELETE FROM _private_files WHERE user = ?`, user);
      this.sql.exec(`DELETE FROM _private_data WHERE user = ?`, user);
      this.sql.exec(`DELETE FROM _private_notes WHERE user = ?`, user);
      this.sql.exec(`DELETE FROM _private_parts WHERE user = ?`, user);
      this.#nobodys(user);
      this.sql.exec(`DELETE FROM _private_left WHERE user = ?`, user);
    });
  }

  /**
   * When the next look (sweep) is to be set for, if it has to be: there is something to look at, and none is on its way. One on
   * its way stays as it is, however often this is asked: set anew each time, it would never come.
   */
  sweepDue(now = Date.now()): number | undefined {
    const next = this.#rows(`SELECT since FROM _private_left WHERE user = ?`, NEXT)[0]?.since;
    if (next !== undefined && now < Number(next) + SWEEP_LATE_MS) return undefined;
    if (!this.#rows(`SELECT 1 FROM _private_files UNION ALL SELECT 1 FROM _private_parts UNION ALL SELECT 1 FROM _private_notes UNION ALL SELECT 1 FROM _private_calls UNION ALL SELECT 1 FROM _private_left WHERE user <> ? LIMIT 1`, NEXT).length) return undefined;
    this.sql.exec(`INSERT OR REPLACE INTO _private_left (user, since) VALUES (?, ?)`, NEXT, now + SWEEP_MS);
    return now + SWEEP_MS;
  }
  /** It couldn't be set, or is running now. */
  sweepOff(): void {
    this.sql.exec(`DELETE FROM _private_left WHERE user = ?`, NEXT);
  }

  /**
   * By who is on the file now, not by a word that somebody left: one can get lost, and a restore brings back rows from then.
   * Those of anybody else go once they have been off it for LEFT_MS.
   */
  sweep(people: ReadonlySet<string>, now = Date.now()): void {
    this.transaction(() => {
      this.#expire(now);
      for (const user of this.#rows(THEIRS).map((r) => String(r.user))) {
        const since = this.#rows(`SELECT since FROM _private_left WHERE user = ?`, user)[0]?.since;
        if (people.has(user)) this.sql.exec(`DELETE FROM _private_left WHERE user = ?`, user);
        else if (since === undefined) this.sql.exec(`INSERT INTO _private_left (user, since) VALUES (?, ?)`, user, now);
        else if (now - Number(since) >= LEFT_MS) this.forget(user);
      }
    });
  }
}

// --- On the wire. A save's body is the length of its head (4 bytes), the head as JSON, then the bytes of the files that came
// with it, one after the other.

const isPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= DRAFT_LIMITS.pathChars && !p.endsWith("/");
const isV = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isId = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v);
const isBase = (v: unknown): v is string | null | undefined => v === undefined || v === null || (typeof v === "string" && /^[0-9a-f]{40}$/.test(v));
const bad = () => new DraftRefused("bad-request", "Forge can't read this change.");

/** Splits a body into its head and the bytes after it. */
export function readFrame(body: Uint8Array): { head: Record<string, unknown>; rest: Uint8Array } {
  const size = body.byteLength >= 4 ? new DataView(body.buffer, body.byteOffset, 4).getUint32(0) : -1;
  if (size < 0 || size > body.byteLength - 4) throw bad();
  let head: unknown;
  try {
    head = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.subarray(4, 4 + size)));
  } catch {
    // Its own words quote what it couldn't read.
    throw bad();
  }
  if (!head || typeof head !== "object" || Array.isArray(head)) throw bad();
  return { head: head as Record<string, unknown>, rest: body.subarray(4 + size) };
}

export function readChange(body: Uint8Array): DraftChange {
  const { head, rest } = readFrame(body);
  const { put = [], drop = [], message, device, n } = head as { [name: string]: unknown };
  if (!isId(device) || !isV(n) || !Array.isArray(put) || !Array.isArray(drop) || put.length + drop.length > 2 * DRAFT_LIMITS.files) throw bad();
  let at = 0;
  const seen = new Set<string>();
  const once = (path: unknown): string => {
    if (!isPath(path) || seen.has(path)) throw bad();
    seen.add(path);
    return path;
  };
  const change: DraftChange = {
    device,
    n,
    put: put.map((p: Record<string, unknown> | null) => {
      const path = once(p?.path);
      const { was, base, size, upload } = p!;
      if ((was !== undefined && !isV(was)) || !isBase(base)) throw bad();
      const over = { path, ...(was === undefined ? {} : { was: was as number }), ...(base === undefined ? {} : { base }) };
      if (upload !== undefined) {
        if (!isId(upload)) throw bad();
        return { ...over, upload };
      }
      if (size === null) return { ...over, bytes: null };
      if (!isV(size) || size > rest.byteLength - at) throw bad();
      return { ...over, bytes: rest.slice(at, (at += size)) };
    }),
    drop: drop.map((d: Record<string, unknown> | null) => {
      if (!isV(d?.was)) throw bad();
      return { path: once(d!.path), was: d!.was as number };
    }),
  };
  if (at !== rest.byteLength) throw bad();
  if (message !== undefined) {
    const { text, was } = (message ?? {}) as Record<string, unknown>;
    if (typeof text !== "string" || (was !== undefined && !isV(was))) throw bad();
    change.message = { text, ...(was === undefined ? {} : { was: was as number }) };
  }
  return change;
}

/** What POST /api/draft/part brings: which file's, which part, its bytes. */
export function readPart(body: Uint8Array): { id: string; n: number; data: Uint8Array } {
  const { head, rest } = readFrame(body);
  if (!isId(head.id) || !isV(head.n) || (head.n as number) >= Math.ceil(DRAFT_LIMITS.fileBytes / (64 * 1024)) || !rest.byteLength || rest.byteLength > CHUNK) throw bad();
  return { id: head.id as string, n: head.n as number, data: rest.slice() };
}

/** The last number the page heard of here (Drafts.wasLast), 0 where it heard of none. */
export function readKnown(body: Uint8Array): number {
  const { known = 0 } = readFrame(body).head;
  if (!isV(known)) throw bad();
  return known;
}

/** What POST /api/draft/file asks for. */
export function readPath(body: Uint8Array): string {
  const { head } = readFrame(body);
  if (!isPath(head.path)) throw bad();
  return head.path;
}
