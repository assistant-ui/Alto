// A copy of assistant-ui/inbox packages/cli/src/workspace-move.ts: change it there, then pnpm -C packages/cli sync:board.
/**
 * A workspace moved whole to another host (AUI-1092; apps/board/src/actor/workspace-move.ts is the workspace's side):
 *
 *   board workspace export <dir> [--from <url>]     every table's rows and every file's bytes into <dir>, each table
 *                                                   counted and hashed as read, and the workspace's own counts and
 *                                                   hashes before and after. Changes to tables, files, the lane head or
 *                                                   the export version go in `drift`. Drift or missing files exit 1.
 *   board workspace import <dir> --to <url>         <dir> into an empty workspace, which checks every table's count and
 *                                                   hash and every file's size and SHA-256 before it opens; then both
 *                                                   are compared again from the outside
 *   board workspace compare <url> <url>             two workspaces' tables (counts, hashes) and files (sizes, SHA-256)
 *   board workspace moved --to <url> [--from <url>] the mark: the old one refuses everything but its info and export and
 *                         | --clear [--from <url>]  names the new one, which the page, this CLI and nomOS follow;
 *                                                   --clear takes it off (a rollback)
 *
 * <dir>: meta.json, tables/<name>.jsonl (a row a line, `[rowid, …cells]` in `columns`' order), files/<blob>. The
 * workspace without --from: the one attached here.
 */
import { cmd } from "./edition.ts";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Usage } from "./args.ts";
import { Refused, type Identity } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import { WorkspaceClient, actorOfUrl } from "./workspace.ts";

type Cell = string | number | null | { $b64: string };
export type TableMeta = { name: string; sql?: string; columns: string[]; rows: number; hash: string };
export type FileMeta = { blob: string; size: number; type: string; sha256?: string };
type ExportMeta = { kind: string; version: number; tables: TableMeta[]; files: FileMeta[]; missing?: string[]; head: number; moved?: unknown };
type Written = { kind: "workspace-export"; version: number; from: string; exportedAt: string; head: number; tables: TableMeta[]; files: FileMeta[]; missing?: string[]; drift?: string[] };

/** Bytes per request, under the smallest host's body cap (nomOS's host: 1 MB). */
const BATCH_BYTES = 600 * 1024;
const REQUEST_BYTES = 1_000_000;
const PART_BYTES = 512 * 1024;

/** Names a host's answer gives that become paths here, checked first as the workspace checks them (workspace-move.ts). */
const TABLE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const BLOB_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const tableFile = (dir: string, name: string) => {
  if (!TABLE_NAME.test(name)) throw new Error(`"${name.slice(0, 80)}" isn't a table's name: nothing is written under it.`);
  return join(dir, "tables", `${name}.jsonl`);
};
const blobFile = (dir: string, blob: string) => {
  if (!BLOB_KEY.test(blob)) throw new Error(`"${blob.slice(0, 80)}" isn't a file's blob name: nothing is written under it.`);
  return join(dir, "files", blob);
};

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** The workspace over its move routes; it never follows a move of its own (an export reads the one it's given). */
export class MoveClient extends WorkspaceClient {
  protected override followMove() {
    return undefined;
  }
  meta = () => this.request<ExportMeta>("GET", "export");
  page = (table: string, after: number) => this.request<{ table: string; columns: string[]; rows: Cell[][]; next?: number }>("GET", `export/table/${encodeURIComponent(table)}?after=${after}&limit=1000`);
  files = (hash: boolean) => this.request<{ files: FileMeta[]; missing?: string[] }>("GET", `export/files${hash ? "?hash=1" : ""}`);
  async file(blob: string): Promise<Uint8Array> {
    const res = await this.raw("GET", `export/file/${encodeURIComponent(blob)}`);
    if (!res.ok) throw new Error(`The file ${blob} didn't read (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  }
  importStep = <T>(body: unknown) => this.request<T>("POST", "import", body);
  async importPart(blob: string, offset: number, type: string, bytes: Uint8Array): Promise<void> {
    const res = await this.raw("POST", `import/file/${encodeURIComponent(blob)}?offset=${offset}&type=${encodeURIComponent(type)}`, bytes, "application/octet-stream");
    if (!res.ok) throw new Error(`Part ${offset} of ${blob} wasn't taken (${res.status}: ${(await res.text()).slice(0, 200)}).`);
  }
  /** The mark; as an agent, an ask its owner confirms (409 owner-confirms): `{ proposed }`, nothing moved. */
  mark = (body: { to: { actor?: string; url: string } } | { clear: true }) =>
    this.request<{ moved?: unknown; changed: boolean; proposed?: unknown }>("POST", "moved", body).catch((error: unknown) => {
      if (error instanceof Refused && error.code === "owner-confirms") return { changed: false, proposed: error.data?.proposed ?? true };
      throw error;
    });
}

const short = (h: string) => h.slice(0, 12);
const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));

function differences(tables: TableMeta[], files: FileMeta[], before: ExportMeta, after: ExportMeta): string[] {
  const changes = new Set<string>();
  const written = new Map(tables.map((t) => [t.name, t]));
  const copied = new Map(files.map((f) => [f.blob, f]));
  for (const snapshot of [before, after]) {
    const seen = new Set<string>();
    for (const t of snapshot.tables) {
      seen.add(t.name);
      const w = written.get(t.name);
      if (!w || t.rows !== w.rows || t.hash !== w.hash || t.sql !== w.sql || JSON.stringify(t.columns) !== JSON.stringify(w.columns)) changes.add(t.name);
    }
    for (const name of written.keys()) if (!seen.has(name)) changes.add(name);
    const names = new Set(snapshot.files.map((f) => f.blob));
    for (const f of snapshot.files) {
      const w = copied.get(f.blob);
      if (!w || f.size !== w.size || f.type !== w.type || (f.sha256 && f.sha256 !== w.sha256)) changes.add(`file ${f.blob}`);
    }
    for (const blob of copied.keys()) if (!names.has(blob)) changes.add(`file ${blob}`);
  }
  if (before.head !== after.head) changes.add("lane head");
  if (before.version !== after.version) changes.add("export version");
  return [...changes];
}

/** Every table's rows and every file into `dir`. */
export async function exportWorkspace(client: MoveClient, dir: string, say: (line: string) => void): Promise<Written> {
  if (existsSync(join(dir, "meta.json"))) throw new Usage(`${dir} holds an export already: give an empty folder.`);
  mkdirSync(join(dir, "tables"), { recursive: true });
  mkdirSync(join(dir, "files"), { recursive: true });
  const start = await client.meta();
  const tables: TableMeta[] = [];
  for (const t of start.tables) {
    const hash = createHash("sha256");
    let rows = 0;
    let columns = t.columns;
    const fd = openSync(tableFile(dir, t.name), "w");
    try {
      for (let after = 0; ; ) {
        const page = await client.page(t.name, after);
        columns = page.columns;
        if (page.rows.length) {
          const text = (rows ? "\n" : "") + page.rows.map((row) => JSON.stringify(row)).join("\n");
          writeFileSync(fd, text);
          hash.update(text);
          rows += page.rows.length;
        }
        if (page.next === undefined) break;
        if (page.next <= after) throw new Error(`The export of ${t.name} didn't advance past row ${after}.`);
        after = page.next;
      }
    } finally {
      closeSync(fd);
    }
    tables.push({ name: t.name, ...(t.sql && { sql: t.sql }), columns, rows, hash: hash.digest("hex") });
  }
  const listed = await client.files(true);
  const files: FileMeta[] = [];
  for (const f of listed.files) {
    const bytes = await client.file(f.blob);
    const sum = sha256(bytes);
    if (bytes.byteLength !== f.size || (f.sha256 && sum !== f.sha256)) throw new Error(`The file ${f.blob} read as ${bytes.byteLength} bytes (${short(sum)}), not ${f.size} (${short(f.sha256 ?? "")}): export again.`);
    writeFileSync(blobFile(dir, f.blob), bytes);
    files.push({ blob: f.blob, size: f.size, type: f.type, sha256: sum });
  }
  const end = await client.meta();
  const drift = differences(tables, files, start, end);
  const missing = [...new Set([...(start.missing ?? []), ...(listed.missing ?? []), ...(end.missing ?? [])])];
  const written: Written = { kind: "workspace-export", version: start.version, from: client.entry.url, exportedAt: new Date().toISOString(), head: end.head, tables, files, ...(missing.length && { missing }), ...(drift.length && { drift }) };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(written, null, 2));
  say(`Exported ${client.entry.url} into ${dir}: ${tables.length} tables, ${tables.reduce((n, t) => n + t.rows, 0)} rows, ${files.length} files (${files.reduce((n, f) => n + f.size, 0)} bytes), lane at ${end.head}.`);
  for (const t of tables) say(`  ${pad(t.name, 28)} ${pad(String(t.rows), 7)} ${short(t.hash)}${drift.includes(t.name) ? "  changed while it was read" : ""}`);
  if (missing.length) say(`  ${missing.length} file(s) named but not on the host (removed meanwhile): ${missing.join(", ")}`);
  if (drift.length) say(`The workspace was written to while it was read (${drift.join(", ")}): for a move, mark it moved first (it then takes no writes) and export again.`);
  return written;
}

const jsonBytes = (body: unknown) => Buffer.byteLength(JSON.stringify(body));
function isCell(value: unknown): value is Cell {
  if (value === null || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "object" && "$b64" in value && Object.keys(value).length === 1 && typeof value.$b64 === "string" &&
    Buffer.from(value.$b64, "base64").toString("base64") === value.$b64;
}

function rowId(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === "string" && /^\d{1,19}$/.test(value)) return BigInt(value);
  return 0n;
}

/** JSONL separates records with LF only. U+2028 and U+2029 are ordinary text inside a JSON string. */
async function* tableLines(file: string, hash: ReturnType<typeof createHash>) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let line = "";
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk);
    const parts = decoder.decode(chunk, { stream: true }).split("\n");
    parts[0] = line + parts[0];
    line = parts.pop()!;
    for (const part of parts) yield part;
    if (line.length > REQUEST_BYTES) throw new Usage(`A row of ${file} is too large for one import request.`);
  }
  line += decoder.decode();
  if (line) yield line;
}

/** Walk the same bytes and batches before begin and again while sending. The export may change between the two. */
async function replay(dir: string, meta: Written, client?: MoveClient) {
  const tables = new Set<string>();
  for (const t of meta.tables) {
    if (typeof t?.name !== "string" || tables.has(t.name) || t.name.startsWith("sqlite_") || t.name === "workspace_move" ||
        !Array.isArray(t.columns) || !t.columns.length || !t.columns.every((c) => typeof c === "string" && TABLE_NAME.test(c)) ||
        new Set(t.columns).size !== t.columns.length || (t.sql !== undefined && typeof t.sql !== "string")) throw new Usage("Invalid table in the workspace export.");
    tables.add(t.name);
    const file = tableFile(dir, t.name);
    const table = { table: t.name, ...(t.sql && { sql: t.sql }), columns: t.columns };
    const empty = jsonBytes({ ...table, rows: [] });
    if (empty > REQUEST_BYTES) throw new Usage(`The definition of ${t.name} is too large for one import request.`);
    let batch: Cell[][] = [];
    let bytes = empty;
    let count = 0;
    let last = 0n;
    const hash = createHash("sha256");
    for await (const line of tableLines(file, hash)) {
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Usage(`Row ${count + 1} of ${file} is not valid JSON.`);
      }
      const key = Array.isArray(row) ? rowId(row[0]) : 0n;
      if (!Array.isArray(row) || row.length !== t.columns.length + 1 || !row.every(isCell) || key <= last || key > 9_223_372_036_854_775_807n) {
        throw new Usage(`Invalid row ${count + 1} of ${file}.`);
      }
      last = key;
      const size = jsonBytes(row);
      if (empty + size > REQUEST_BYTES) throw new Usage(`Row ${count + 1} of ${t.name} takes ${empty + size} bytes with its table definition. One request holds ${REQUEST_BYTES}.`);
      count++;
      if (batch.length && bytes + 1 + size > BATCH_BYTES) {
        if (client) await client.importStep({ ...table, rows: batch });
        batch = [];
        bytes = empty;
      }
      bytes += size + (batch.length ? 1 : 0);
      batch.push(row);
    }
    if (count !== t.rows || hash.digest("hex") !== t.hash) throw new Error(`${file} isn't what was exported (its count or hash differs).`);
    if (client) await client.importStep({ ...table, rows: batch });
  }
  const files = new Set<string>();
  for (const f of meta.files) {
    if (typeof f?.blob !== "string" || files.has(f.blob) || typeof f.type !== "string") throw new Usage("Invalid file in the workspace export.");
    files.add(f.blob);
    const file = blobFile(dir, f.blob);
    const hash = createHash("sha256");
    let size = 0;
    for await (const bytes of createReadStream(file, { highWaterMark: PART_BYTES })) {
      hash.update(bytes);
      if (client) await client.importPart(f.blob, size, f.type, bytes);
      size += bytes.byteLength;
    }
    const sum = hash.digest("hex");
    if (size !== f.size || (f.sha256 !== undefined && sum !== f.sha256)) throw new Error(`${file} isn't what was exported.`);
    f.sha256 ??= sum;
    if (client && !size) await client.importPart(f.blob, 0, f.type, new Uint8Array());
  }
}

/** `dir` into the empty workspace `client`; it checks itself, then both are compared again from here. */
export async function importWorkspace(client: MoveClient, dir: string, say: (line: string) => void): Promise<boolean> {
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as Written;
  if (meta?.kind !== "workspace-export" || meta.version !== 1 || !Array.isArray(meta.tables) || !Array.isArray(meta.files) || !Number.isSafeInteger(meta.head))
    throw new Usage(`${dir} isn't a workspace export (${cmd("workspace")} export makes one).`);
  if (meta.missing?.length || meta.drift?.length) throw new Usage("The export lists missing files or content that changed while it was read. Export the workspace again before importing it.");
  await replay(dir, meta);
  const finish = { finish: { tables: meta.tables, files: meta.files } };
  if (jsonBytes(finish) > REQUEST_BYTES) throw new Usage("The workspace inventory is too large to finish in one import request.");
  await client.importStep({ begin: true });
  await replay(dir, meta, client);
  try {
    await client.importStep(finish);
  } catch (error) {
    if (error instanceof Refused && error.code === "import-differs") {
      say(`Not imported: ${error.message}`);
      for (const d of (error.data?.differ ?? []) as { table?: string; file?: string; want: unknown; got: unknown }[]) say(`  ${d.table ?? d.file}: exported ${JSON.stringify(d.want)}, here ${JSON.stringify(d.got)}`);
      return false;
    }
    throw error;
  }
  say(`Imported ${dir} into ${client.entry.url}; the workspace checked every table and file.`);
  return compareWith(meta, client, say);
}

/** A workspace against an export's counts and hashes, read again from outside. */
async function compareWith(want: Pick<Written, "tables" | "files" | "head" | "missing">, client: MoveClient, say: (line: string) => void, label = "export"): Promise<boolean> {
  const got = await client.meta();
  const { files, missing } = await client.files(true);
  let same = true;
  for (const [side, absent] of [[label, want.missing], ["here", [...(got.missing ?? []), ...(missing ?? [])]]] as const) {
    if (!absent?.length) continue;
    same = false;
    say(`Missing files (${side}): ${[...new Set(absent)].join(", ")}`);
  }
  say(`${pad("table", 28)} ${pad(label, 22)} ${pad("here", 22)}`);
  for (const t of want.tables) {
    const g = got.tables.find((x) => x.name === t.name);
    const ok = !!g && g.rows === t.rows && g.hash === t.hash;
    same &&= ok;
    say(`${pad(t.name, 28)} ${pad(`${t.rows} ${short(t.hash)}`, 22)} ${pad(g ? `${g.rows} ${short(g.hash)}` : "none", 22)} ${ok ? "same" : "DIFFERENT"}`);
  }
  for (const g of got.tables) if (!want.tables.some((t) => t.name === g.name) && g.rows) (same = false), say(`${pad(g.name, 28)} ${pad("none", 22)} ${g.rows} ${short(g.hash)}  DIFFERENT`);
  const byBlob = new Map(files.map((f) => [f.blob, f]));
  const fileSame = !want.missing?.length && !got.missing?.length && !missing?.length && want.files.length === files.length && want.files.every((f) => {
    const g = byBlob.get(f.blob);
    return g && g.size === f.size && !!g.sha256 && g.sha256 === f.sha256;
  });
  same &&= fileSame;
  say(`files: ${want.files.length} (${want.files.reduce((n, f) => n + f.size, 0)} bytes) / ${files.length} (${files.reduce((n, f) => n + f.size, 0)} bytes), SHA-256 ${fileSame ? "same" : "DIFFERENT"}`);
  const headSame = got.head === want.head;
  same &&= headSame;
  say(`lane head: ${want.head} / ${got.head} ${headSame ? "same" : "DIFFERENT"}`);
  say(same ? "Verified: every table, file and the lane's position are the same." : "Not the same: see DIFFERENT above.");
  return same;
}

/** Two workspaces, table by table and file by file. */
export async function compareWorkspaces(a: MoveClient, b: MoveClient, say: (line: string) => void): Promise<boolean> {
  const meta = await a.meta();
  const { files, missing } = await a.files(true);
  say(`${a.entry.url} against ${b.entry.url}:`);
  return compareWith({ tables: meta.tables, files, missing: [...(meta.missing ?? []), ...(missing ?? [])], head: meta.head }, b, say, "first");
}

/** The mark on `from`: where it moved (`to`, its CLI URL; its actor id where the URL names one), or none. */
export async function markMoved(from: MoveClient, to: string | undefined, say: (line: string) => void): Promise<void> {
  // An agent's mark is only asked for: the owner confirms it on the Board page (Your workspace), in person.
  const asked = "Nothing moved yet: waiting for your owner's confirmation on the Board page (Your workspace).";
  if (!to) {
    const r = await from.mark({ clear: true });
    say(r.proposed ? `Asked to take the moved mark off ${from.entry.url}. ${asked}` : r.changed ? `${from.entry.url} is no longer marked moved: it reads and writes again.` : `${from.entry.url} wasn't marked moved.`);
    return;
  }
  const actor = actorOfUrl(to);
  const r = await from.mark({ to: { ...(actor && /-(?:Workspace|Inbox)-/.test(actor) && { actor }), url: to } });
  if (r.proposed) return say(`Asked to mark ${from.entry.url} moved to ${to}${actor ? ` (${actor})` : ""}. ${asked}`);
  say(`${from.entry.url} is marked moved to ${to}${actor ? ` (${actor})` : ""}: it now refuses everything but its info and export, and its clients follow it there.`);
}

/** A workspace by its URL, signed in as a board at that URL would be (a dev server's: as `dev`). */
export function moveClient(url: string, identity: Identity, dev: string | undefined): MoveClient {
  const clean = url.replace(/\/(api\/(workspace|inbox)\/?)?$/, "").replace(/\/+$/, "");
  const entry: BoardEntry = { url: clean, name: "Workspace", ...(dev !== undefined && { dev }) };
  return new MoveClient(entry, identity);
}
