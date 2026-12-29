// Downloading a file: GET /actor/<id>/_export. A copy of one file as a .zip anyone can read without Alto:
//
//   README.txt      what is in it and how to open it
//   file.json       the file's name, its app's DID and version, and when the copy was made
//   database.sql    the file's SQLite database as SQL: `sqlite3 -safe file.db < database.sql`
//   kv.json         what the app kept with the storage API's put(), by key
//   blobs/<key>     each attachment, as it was put
//   blobs.json      each attachment's type, size and date
//
// Only the file's owner, and only from Alto's own page (shellOnlyCall): a file's data can hold more than its app shows
// a viewer or an editor. Not of an app that works with an outside service (worksOutside): its files may hold keys to it.
//
// What a copy never has: the tables that no copy of a file has (fork-copy.ts SKIPPED), who the file is shared with, its links, invites,
// agents, connections, schedules and webhook URL. None of those are in the app's storage, and nothing here reads them. Nor
// what the SDK keeps there for itself (EXPORTER, left).
// What the app itself wrote is there as it wrote it: names people typed, and other people's ids in this app.
//
// The app stops only while its data is read into a facet beside its own (SPOOL), so the copy is one moment of the
// database and a slow download holds nobody up. Attachments are read as they are sent: one deleted meanwhile is left
// out, and one replaced half way ends the download with an error.
import type { Deployed } from "../../apps/deployment/deploy";
import { SKIPPED } from "../../apps/store/fork-copy";
import { worksOutside } from "../../../dashboard/src/lib/works-outside";

export const EXPORT_LIMITS = {
  /** Attachments in one download, in bytes: the room every file has. */
  blobBytes: 1024 ** 3,
  /** And in parts, each a read of the bucket (a request may make 10,000). */
  blobParts: 8000,
} as const;

/** Why a call may not download the file, if it may not. */
export function exportRefusal(method: string, isOwner: boolean, running?: Pick<Deployed, "network" | "connections">): { code: string; message: string; status: number } | undefined {
  if (method !== "GET") return { code: "method", message: "GET.", status: 405 };
  if (!isOwner) return { code: "forbidden", message: "Only the file's owner can export its data.", status: 403 };
  if (!running || worksOutside(running)) return { code: "no-export", message: "This file's app works with an outside service, so its files' data can't be exported yet.", status: 409 };
  return undefined;
}

/** The two parts of a file's storage, as the copy has them. */
export const STORED = ["database.sql", "kv.json"] as const;
export type Stored = (typeof STORED)[number];

/** Reads a file's storage: the platform's own class over the facet's data, as the fork's copier is (fork-copy.ts). */
export interface ReaderStub {
  /** The next bytes of one part; null once it is all read. */
  read(part: Stored): Promise<Uint8Array | null>;
}
/** Keeps what was read until it is sent. */
export interface SpoolStub {
  put(part: Stored, bytes: Uint8Array): Promise<void>;
  get(part: Stored, n: number): Promise<Uint8Array | null>;
}

/** Both classes' source. Plain JS: the Worker Loader runs it as it is. */
export const EXPORTER = String.raw`
import { DurableObject } from "cloudflare:workers";

${SKIPPED}
// What @alto-os/sdk/statewire keeps for itself: who has the file open, and the last changes for agents, which can still
// say what was deleted since.
const left = (name) => skipped(name) || ["statewire_clients", "mcp_events", "mcp_events_kept"].includes(name);
const q = (name) => '"' + name.replaceAll('"', '""') + '"';
const CHUNK = 1024 * 1024;

// A value as SQL. Integers come as digits after a mark, since a JS number loses the large ones and hides whether 1 was
// 1.0; a text that starts with the mark comes after one too.
const MARK = String.fromCharCode(1);
const reading = (c) => "CASE typeof(" + c + ") WHEN 'integer' THEN char(1) || 'i' || " + c + " WHEN 'text' THEN iif(unicode(" + c + ") = 1, char(1) || 't' || " + c + ", " + c + ") ELSE " + c + " END";
const quoted = (s) => "'" + s.replaceAll("'", "''") + "'";
const literal = (v) => {
  if (v === null) return "NULL";
  if (v instanceof ArrayBuffer) return "X'" + new Uint8Array(v).toHex() + "'";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return v > 0 ? "9e999" : "-9e999";
    return Object.is(v, -0) ? "-0.0" : Number.isInteger(v) && Math.abs(v) < 1e21 ? v + ".0" : String(v);
  }
  if (v[0] === MARK) {
    if (v[1] === "i") return v.slice(2);
    v = v.slice(2);
  }
  // sqlite3 ends its input at a NUL and drops a carriage return at a line's end.
  if (v.includes("\0") || (v.includes("\r") && v.includes("\\r"))) return "CAST(X'" + new TextEncoder().encode(v).toHex() + "' AS TEXT)";
  return v.includes("\r") ? "replace(" + quoted(v.replaceAll("\r", "\\r")) + ", '\\r', char(13))" : quoted(v);
};
// A statement the app wrote, which may end in a comment.
const statement = (sql) => sql + (sql.includes("--") ? "\n;\n" : ";\n");

// A stored value as JSON: what JSON can't say is { "$type": …, "value": … }.
const typed = (type, value) => ({ $type: type, value });
const plain = (v, above = []) => {
  if (v === undefined) return typed("undefined");
  if (typeof v === "bigint") return typed("bigint", String(v));
  if (typeof v === "number") return Number.isFinite(v) && !Object.is(v, -0) ? v : typed("number", Object.is(v, -0) ? "-0" : String(v));
  if (typeof v !== "object" || v === null) return v;
  if (above.includes(v)) return typed("circular");
  const inside = [...above, v];
  const on = (x) => plain(x, inside);
  if (v instanceof Date) return typed("Date", Number.isNaN(v.getTime()) ? null : v.toISOString());
  if (v instanceof ArrayBuffer) return typed("ArrayBuffer", new Uint8Array(v).toBase64());
  if (ArrayBuffer.isView(v)) return typed(v.constructor.name, new Uint8Array(v.buffer, v.byteOffset, v.byteLength).toBase64());
  if (v instanceof Map) return typed("Map", [...v].map(([k, x]) => [on(k), on(x)]));
  if (v instanceof Set) return typed("Set", [...v].map(on));
  if (v instanceof RegExp) return typed("RegExp", String(v));
  if (v instanceof Error) return typed("Error", v.name + ": " + v.message);
  if (Array.isArray(v)) return Array.from(v, on);
  const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, on(x)]));
  return "$type" in o ? typed("Object", o) : o;
};

export class Reader extends DurableObject {
  #all(query, ...params) {
    return this.ctx.storage.sql.exec(query, ...params).toArray();
  }

  *#sql() {
    const kinds = new Map(this.#all("SELECT name, type FROM pragma_table_list WHERE schema = 'main'").map((r) => [r.name, r.type]));
    const made = this.#all("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid")
      .filter((m) => m.sql && !left(m.name) && !left(m.tbl_name) && kinds.get(m.name) !== "shadow" && kinds.get(m.tbl_name) !== "shadow");
    const tables = made.filter((m) => m.type === "table");
    yield "PRAGMA foreign_keys = OFF;\nBEGIN;\n";
    for (const m of tables) yield statement(m.sql);
    for (const m of tables) {
      const columns = this.#all("SELECT name, type, pk FROM pragma_table_xinfo(?) WHERE hidden = 0 ORDER BY cid", m.name);
      const names = columns.map((c) => q(c.name));
      // A row keeps its rowid, unless a column is it.
      const key = columns.filter((c) => c.pk);
      if (!(key.length === 1 && key[0].type.toUpperCase() === "INTEGER")) {
        const rowid = ["rowid", "_rowid_", "oid"].find((n) => !columns.some((c) => c.name.toLowerCase() === n));
        if (rowid && columns.length < 100 && this.#has(m.name, rowid)) names.unshift(rowid);
      }
      const insert = "INSERT INTO " + q(m.name) + " (" + names.join(", ") + ") VALUES (";
      for (const row of this.ctx.storage.sql.exec("SELECT " + names.map(reading).join(", ") + " FROM " + q(m.name)).raw()) yield insert + row.map(literal).join(", ") + ");\n";
    }
    if (this.#all("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_sequence'").length) {
      for (const r of this.#all("SELECT name, CAST(seq AS TEXT) AS seq FROM sqlite_sequence")) {
        if (!left(r.name)) yield "DELETE FROM sqlite_sequence WHERE name = " + quoted(r.name) + ";\nINSERT INTO sqlite_sequence (name, seq) VALUES (" + quoted(r.name) + ", " + r.seq + ");\n";
      }
    }
    // Once the rows are in, so no trigger runs on them.
    for (const m of made) if (m.type !== "table") yield statement(m.sql);
    yield "COMMIT;\n";
  }

  #has(table, rowid) {
    try {
      this.#all("SELECT " + rowid + " FROM " + q(table) + " LIMIT 0");
      return true;
    } catch {
      return false;
    }
  }

  *#kv() {
    let sep = "{\n";
    for (const [key, value] of this.ctx.storage.kv.list()) {
      yield sep + JSON.stringify(key) + ": " + JSON.stringify(plain(value));
      sep = ",\n";
    }
    yield sep === "{\n" ? "{}\n" : "\n}\n";
  }

  #parts = {};
  read(part) {
    const from = (this.#parts[part] ??= part === "kv.json" ? this.#kv() : this.#sql());
    let text = "";
    while (text.length < CHUNK) {
      const { value, done } = from.next();
      if (done) break;
      text += value;
    }
    return text ? new TextEncoder().encode(text) : null;
  }
}

export class Spool extends DurableObject {
  #next = {};
  put(part, bytes) {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS spool (part TEXT NOT NULL, n INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (part, n))");
    for (let at = 0; at < bytes.length; at += CHUNK) {
      const n = (this.#next[part] = (this.#next[part] ?? -1) + 1);
      this.ctx.storage.sql.exec("INSERT INTO spool (part, n, bytes) VALUES (?, ?, ?)", part, n, bytes.slice(at, at + CHUNK));
    }
  }
  get(part, n) {
    const row = this.ctx.storage.sql.exec("SELECT bytes FROM spool WHERE part = ? AND n = ?", part, n).toArray()[0];
    return row ? new Uint8Array(row.bytes) : null;
  }
}
`;

/** The copy's own words on what is in it. */
export const readme = (title: string, app: string, made: string) => `${title}

This is the data of one file from Alto, exported ${made} from the app ${app}.
You don't need Alto to read it, and Alto can't open it as a file again.

database.sql  The file's data, as SQL. It is plain text. To open it as a SQLite database:
              sqlite3 -safe file.db < database.sql
kv.json       Small values the app kept beside the database, if it kept any.
blobs/        Pictures and other attachments, unchanged. blobs.json says what type each one is.
file.json     The file's name, and the app and version that wrote it.

Not in it: sign-ins, who the file was shared with, its links, its agents, and what each person kept in it for
themselves alone, yours too, such as changes to a repository that aren't committed yet.
It has everything else the app kept, which can be more than the app shows, such as what other people wrote in the
file. Share it as carefully as the file itself.
`;
