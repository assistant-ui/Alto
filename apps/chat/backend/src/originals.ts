// The originals of conversations moved from Alto's earlier chat: each message exactly as the browser had it, beside the
// conversation as Chat shows it, where long steps are cut and big pictures made smaller (../../src/old.ts). So nothing of
// one is lost by moving it, down to an answer that was written again.
//
// An original is of one moment: `at`, when the conversation was last added to in that browser (a little later, where only
// its title or draft changed since). One that went on there comes again with a later `at`, as an original of its own, and
// takes the older one's place only once it is here whole, and only if it has every message the older one has, as it is
// there: another browser's copy may have gone on otherwise.
//
//   PUT /old/<chat>/<n>?at&message&size&sum&part   the owner, editors: line n of the original of `at`, in parts of PART
//                      bytes. 0 says what the conversation was, the others are its messages. A part that is here already
//                      is skipped, so one cut off goes on where it was
//   GET /old/<chat>    anyone on the file: the lines of the one that is here whole, each with its size and sum, and its
//                      `at`; of the one of ?at, whole or not. ?check: the sums worked out now, from what is stored now,
//                      for a browser that is about to delete its copy: "" for a line that can't be read whole any more
//   GET /old/<chat>/<n>, GET /old/<chat>/m/<message>   one line of the whole one, byte for byte
//
// A line counts only once it is here whole and its SHA-256 is the one the browser said. A short line's is worked out from
// the bytes that came in, before they are a row in the file's SQLite; a long one's (a message with big pictures) from its
// blob, read again once all of it is stored.
//
// Each upload of a long line is a blob with a name of its own that is never used again (original_uploads remembers it, to
// go on with). So what the sweep deletes, of a conversation that is gone, can never be what a later upload writes.
import { createHash } from "node:crypto";
import { canWrite } from "@alto-os/sdk/statewire";
import { ID, PART } from "../../shared/chat";

/** The part of env.alto.blobs this uses. */
export interface Blobs {
  put(key: string, bytes: Uint8Array, options: { type?: string; append?: boolean }): Promise<{ size: number }>;
  head(key: string): Promise<{ size: number } | null>;
  get(key: string): Promise<{ size: number; body: ReadableStream<Uint8Array> } | null>;
  delete(key: string): Promise<boolean>;
}
type Caller = { roles: string[] } | undefined;
type Query = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The longest line that is a row, and no blob. */
const ROW = 500_000;
/** The longest line there is. */
const MOST = 512 * 1024 * 1024;
/** How long the parts of a line that never got whole are kept, to go on with. */
const UNFINISHED_MS = 24 * 60 * 60_000;

const refuse = (status: number, error: string, message: string, more = {}) => Response.json({ error, message, ...more }, { status });
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
/**
 * Takes the bytes as they come, so a long line is never whole in memory. Workers' DigestStream does too, but altod has none.
 * "", which is no line's, where a stored part is gone or cut short: then nobody deletes a copy for it, and it is sent again.
 * A read that failed for another reason says nothing about what is stored, so it throws.
 */
async function summed(read: () => Promise<ReadableStream<Uint8Array> | null | undefined>): Promise<string> {
  try {
    const body = await read();
    if (!body) return "";
    const hash = createHash("sha256");
    for await (const bytes of body) hash.update(bytes);
    return hash.digest("hex");
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code === "damaged") return "";
    throw e;
  }
}
const count = (v: string | null) => (v !== null && /^\d{1,16}$/.test(v) ? Number(v) : -1);

export class Originals {
  readonly #sql: Query;
  readonly #blobs: () => Blobs | undefined;
  /** The puts of a line run one after the other: a part sent again never lands between another's check and its write. */
  readonly #writing = new Map<string, Promise<unknown>>();

  constructor(sql: Query, blobs: () => Blobs | undefined) {
    this.#sql = sql;
    this.#blobs = blobs;
    sql(`CREATE TABLE IF NOT EXISTS original_lines (chat TEXT NOT NULL, at INTEGER NOT NULL, n INTEGER NOT NULL, message TEXT NOT NULL, size INTEGER NOT NULL, sum TEXT NOT NULL, body BLOB, blob TEXT, PRIMARY KEY (chat, at, n))`);
    // The one of each conversation that is here whole.
    sql(`CREATE TABLE IF NOT EXISTS original_whole (chat TEXT PRIMARY KEY, at INTEGER NOT NULL)`);
    // A long line on its way: the blob its parts go to.
    sql(`CREATE TABLE IF NOT EXISTS original_uploads (chat TEXT NOT NULL, at INTEGER NOT NULL, n INTEGER NOT NULL, sum TEXT NOT NULL, blob TEXT NOT NULL UNIQUE, used INTEGER NOT NULL, PRIMARY KEY (chat, at, n))`);
    // When something of each original came last.
    sql(`CREATE TABLE IF NOT EXISTS original_moves (chat TEXT NOT NULL, at INTEGER NOT NULL, used INTEGER NOT NULL, PRIMARY KEY (chat, at))`);
    // Blobs to delete, that nothing names any more.
    sql(`CREATE TABLE IF NOT EXISTS original_trash (blob TEXT PRIMARY KEY)`);
  }

  lines(chat: string, at: number): { n: number; message: string; size: number; sum: string }[] {
    return this.#sql(`SELECT n, message, size, sum FROM original_lines WHERE chat = ? AND at = ? ORDER BY n`, chat, at).map((r) => ({ n: Number(r.n), message: String(r.message), size: Number(r.size), sum: String(r.sum) }));
  }
  /** Of when the original is that is here whole; undefined for none. */
  whole(chat: string): number | undefined {
    const [r] = this.#sql(`SELECT at FROM original_whole WHERE chat = ?`, chat);
    return r && Number(r.at);
  }
  /**
   * The original of `at` is whole if these lines, by their sums, are all here and nothing else: it is the conversation's
   * from then on, and an older one goes. "missing" if not all are; "differs" when a later one is here already, or one with
   * a message that this one doesn't have, or not as it is there.
   */
  keep(chat: string, at: number, sums: readonly unknown[]): "whole" | "missing" | "differs" {
    const had = this.whole(chat);
    const lines = this.lines(chat, at);
    if (!lines.length || lines.length !== sums.length || !lines.every((l, i) => l.n === i && l.sum === sums[i])) return "missing";
    const messages = new Map(lines.map((l) => [l.message, l.sum]));
    if (had !== undefined && (had > at || this.lines(chat, had).some((l) => l.n > 0 && messages.get(l.message) !== l.sum))) return "differs";
    this.#sql(`INSERT OR REPLACE INTO original_whole (chat, at) VALUES (?, ?)`, chat, at);
    // Only that one: another on its way is another browser's, which may have more.
    if (had !== undefined && had !== at) this.#drop(chat, had);
    this.#tidy();
    return "whole";
  }
  /** Goes with its conversation. */
  remove(chat: string): void {
    this.#forget(chat);
    this.#tidy();
  }
  #forget(chat: string): void {
    this.#sql(`DELETE FROM original_whole WHERE chat = ?`, chat);
    this.#drop(chat);
  }
  /** Lets go of a conversation's original of `at`, whole or on its way; without `at`, of all it has. */
  #drop(chat: string, at: number | null = null): void {
    for (const table of ["original_lines", "original_uploads"]) {
      this.#sql(`INSERT OR IGNORE INTO original_trash (blob) SELECT blob FROM ${table} WHERE chat = ? AND at = COALESCE(?, at) AND blob IS NOT NULL`, chat, at);
      this.#sql(`DELETE FROM ${table} WHERE chat = ? AND at = COALESCE(?, at)`, chat, at);
    }
    this.#sql(`DELETE FROM original_moves WHERE chat = ? AND at = COALESCE(?, at)`, chat, at);
  }
  /** Lets go of a blob, unless a line names it. */
  #trash(blob: unknown): void {
    if (this.#sql(`SELECT 1 FROM original_lines WHERE blob = ?`, blob).length) return;
    this.#sql(`INSERT OR IGNORE INTO original_trash (blob) VALUES (?)`, blob);
    this.#tidy();
  }
  /** Sweeps soon, once: whatever lets go of something asks for it itself. What a sweep doesn't get to, the next one does. */
  #tidy(): void {
    this.#sweeping ??= Promise.resolve()
      .then(() => ((this.#sweeping = undefined), this.sweep()))
      .catch(() => {});
  }
  #sweeping: Promise<void> | undefined;
  #awake = false;
  /** Deletes what nothing names any more, and what nobody went on with for a day. */
  async sweep(): Promise<void> {
    // What still came in for a conversation while it was deleted.
    for (const { chat } of this.#sql(`SELECT chat FROM original_lines UNION SELECT chat FROM original_uploads EXCEPT SELECT id FROM chats`)) this.#forget(String(chat));
    const blobs = this.#blobs();
    if (!blobs) return;
    // An upload nobody went on with: forgotten first, so that whoever comes back to it starts another.
    const old = Date.now() - UNFINISHED_MS;
    this.#sql(`INSERT OR IGNORE INTO original_trash (blob) SELECT blob FROM original_uploads WHERE used < ?`, old);
    this.#sql(`DELETE FROM original_uploads WHERE used < ?`, old);
    // And a move nobody went on with, of a conversation that has another original whole.
    for (const { chat, at } of this.#sql(
      `SELECT chat, at FROM (SELECT chat, at FROM original_lines UNION SELECT chat, at FROM original_uploads) JOIN (SELECT chat, at AS whole FROM original_whole) USING (chat) LEFT JOIN original_moves USING (chat, at) WHERE at <> whole AND COALESCE(used, 0) < ?`,
      old,
    )) this.#drop(String(chat), Number(at));
    for (const { blob } of this.#sql(`SELECT blob FROM original_trash WHERE blob NOT IN (SELECT blob FROM original_uploads) AND blob NOT IN (SELECT blob FROM original_lines WHERE blob IS NOT NULL)`)) {
      await blobs.delete(String(blob));
      this.#sql(`DELETE FROM original_trash WHERE blob = ?`, blob);
    }
  }

  async fetch(request: Request, caller: Caller): Promise<Response> {
    if (!caller?.roles.length) return refuse(403, "forbidden", "Only people on this file see its conversations.");
    const url = new URL(request.url);
    const [chat = "", at, message] = url.pathname.slice("/old/".length).split("/");
    if (!ID.test(chat)) return refuse(400, "bad-id", "A conversation has an id.");
    // What was left when this file last went to sleep.
    if (!this.#awake) this.#tidy();
    this.#awake = true;
    const q = url.searchParams;
    if (request.method === "GET") {
      const of = q.has("at") ? count(q.get("at")) : (this.whole(chat) ?? -1);
      if (at === undefined) {
        const lines = this.lines(chat, of);
        if (q.has("check")) for (const line of lines) line.sum = await this.#sumNow(chat, of, line.n);
        return Response.json({ at: of, lines }, { headers: { "cache-control": "no-store" } });
      }
      return this.#read(at === "m" ? this.#sql(`SELECT * FROM original_lines WHERE chat = ? AND at = ? AND message = ? AND n > 0`, chat, of, message ?? "")[0] : this.#sql(`SELECT * FROM original_lines WHERE chat = ? AND at = ? AND n = ?`, chat, of, count(at))[0]);
    }
    if (request.method !== "PUT") return refuse(405, "bad-method", "Lines are read and put.");
    if (!canWrite(caller.roles)) return refuse(403, "forbidden", "Only the file's owner and editors write here.");
    const line = { chat, at: count(q.get("at")), n: count(at ?? null), message: q.get("message") ?? "", size: count(q.get("size")), sum: q.get("sum") ?? "" };
    const part = count(q.get("part"));
    if (line.at < 0 || line.n < 0 || line.n > 100_000 || !(line.n === 0 ? line.message === "" : ID.test(line.message)) || line.size < 1 || line.size > MOST || !/^[0-9a-f]{64}$/.test(line.sum) || part < 0 || part * PART >= line.size) return refuse(400, "bad-line", "A line has a time, a place, a message, a size, a sum and a part.");
    const bytes = new Uint8Array(await request.arrayBuffer());
    // Its messages came before its original, so one that isn't here was deleted while it moved.
    if (!this.#sql(`SELECT 1 FROM chats WHERE id = ?`, chat).length) return refuse(404, "gone", "This conversation was deleted while it moved.");
    if (bytes.length !== Math.min(PART, line.size - part * PART)) return refuse(400, "cut-short", "A part didn't arrive whole. Send it again.");
    this.#sql(`INSERT OR REPLACE INTO original_moves (chat, at, used) VALUES (?, ?, ?)`, chat, line.at, Date.now());
    const key = `${chat}/${line.at}/${line.n}`;
    const run = (this.#writing.get(key) ?? Promise.resolve()).catch(() => {}).then(() => this.#put(line, part, bytes));
    this.#writing.set(key, run);
    return run.finally(() => this.#writing.get(key) === run && this.#writing.delete(key));
  }

  /** A line's sum, from what is stored; "" for one whose bytes aren't all there. */
  #sumNow(chat: string, at: number, n: number): Promise<string> {
    return summed(async () => {
      const { ok, body } = await this.#read(this.#sql(`SELECT * FROM original_lines WHERE chat = ? AND at = ? AND n = ?`, chat, at, n)[0]);
      return ok ? body : null;
    });
  }

  async #read(row: Record<string, unknown> | undefined): Promise<Response> {
    const blob = row?.blob ? await this.#blobs()?.get(String(row.blob)) : undefined;
    const body = blob?.body ?? (row?.body as ArrayBuffer | null | undefined);
    if (!row || !body) return refuse(404, "not-found", "That part of the conversation isn't here.");
    return new Response(body, { headers: { "content-type": "application/octet-stream", "content-length": String(row.size), "cache-control": "no-store" } });
  }

  async #put(line: { chat: string; at: number; n: number; message: string; size: number; sum: string }, part: number, bytes: Uint8Array): Promise<Response> {
    const { chat, at, n, message, size, sum } = line;
    const [had] = this.#sql(`SELECT sum FROM original_lines WHERE chat = ? AND at = ? AND n = ?`, chat, at, n);
    // What is here whole is never written over.
    if (had) return had.sum === sum ? Response.json({ size, whole: true }) : refuse(409, "other", "Another original of this conversation is here already.");
    if (size <= ROW) {
      if (hex(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)) !== sum) return refuse(409, "changed", "This changed on its way. Send it again.");
      this.#sql(`INSERT INTO original_lines (chat, at, n, message, size, sum, body) VALUES (?, ?, ?, ?, ?, ?, ?)`, chat, at, n, message, size, sum, bytes);
      return Response.json({ size, whole: true });
    }
    const blobs = this.#blobs();
    if (!blobs) return refuse(501, "no-blobs", "This file's host keeps no pictures.");
    const blob = this.#upload(line);
    const has = (await blobs.head(blob))?.size ?? 0;
    const start = part * PART;
    if (has < start) return refuse(409, "missing", "A part before this one is missing.", { size: has });
    let now = has;
    if (has === start) {
      try {
        ({ size: now } = await blobs.put(blob, bytes, { type: "application/octet-stream", append: part > 0 }));
      } catch (e) {
        if (e instanceof Error && /^full\b/.test(e.message)) return refuse(507, "full", "Your Chat file has no room left. Deleting conversations with pictures makes some.");
        throw e;
      }
    }
    // Let go of meanwhile, as its conversation was deleted or nobody went on with it: this line starts over.
    const gone = () => {
      if (this.#sql(`SELECT 1 FROM original_uploads WHERE blob = ?`, blob).length) return false;
      this.#trash(blob);
      return true;
    };
    const again = () => refuse(409, "changed", "This changed on its way. Send it again.");
    if (gone()) return again();
    if (now < size) return Response.json({ size: now, whole: false });
    // Worked out from what is stored, not from what came in.
    const right = now === size && (await summed(async () => (await blobs.get(blob))?.body)) === sum;
    if (gone()) return again();
    this.#sql(`DELETE FROM original_uploads WHERE blob = ?`, blob);
    if (!right) {
      this.#trash(blob);
      return again();
    }
    this.#sql(`INSERT INTO original_lines (chat, at, n, message, size, sum, blob) VALUES (?, ?, ?, ?, ?, ?, ?)`, chat, at, n, message, size, sum, blob);
    return Response.json({ size, whole: true });
  }

  /** The blob this line's parts go to: the one it was on its way to, else a new one. */
  #upload({ chat, at, n, sum }: { chat: string; at: number; n: number; sum: string }): string {
    const [was] = this.#sql(`SELECT sum, blob FROM original_uploads WHERE chat = ? AND at = ? AND n = ?`, chat, at, n);
    const blob = was?.sum === sum ? String(was.blob) : `old-${crypto.randomUUID()}`;
    this.#sql(`INSERT OR REPLACE INTO original_uploads (chat, at, n, sum, blob, used) VALUES (?, ?, ?, ?, ?, ?)`, chat, at, n, sum, blob, Date.now());
    if (was && was.blob !== blob) this.#trash(was.blob);
    return blob;
  }
}
