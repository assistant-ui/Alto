// A copy of assistant-ui/board packages/cli/src/workspace-move.ts at 46e5a595c0d3a053e316c5e72028081c5f8698a0: change it there, then pnpm -C packages/cli sync:board.
/**
 * A workspace moved whole to another host (AUI-1092; apps/board/src/actor/workspace-move.ts is the workspace's side):
 *
 *   board workspace export <dir> [--from <url>]     every table's rows and every file's bytes into <dir>, each table
 *                                                   counted and hashed as read, and the workspace's own counts and
 *                                                   hashes before and after (a workspace written to meanwhile says
 *                                                   which tables changed: `drift`)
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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
/** A table's hash as the workspace makes it (workspace-move.ts hashRows): its rows a JSON line each, in rowid order. */
const hashLines = (lines: readonly string[]) => sha256(lines.join("\n"));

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

/** Every table's rows and every file into `dir`. */
export async function exportWorkspace(client: MoveClient, dir: string, say: (line: string) => void): Promise<Written> {
  if (existsSync(join(dir, "meta.json"))) throw new Usage(`${dir} holds an export already: give an empty folder.`);
  mkdirSync(join(dir, "tables"), { recursive: true });
  mkdirSync(join(dir, "files"), { recursive: true });
  const start = await client.meta();
  const tables: TableMeta[] = [];
  for (const t of start.tables) {
    const lines: string[] = [];
    let columns = t.columns;
    for (let after = 0; ; ) {
      const page = await client.page(t.name, after);
      columns = page.columns;
      for (const r of page.rows) lines.push(JSON.stringify(r));
      if (page.next === undefined) break;
      after = page.next;
    }
    writeFileSync(tableFile(dir, t.name), lines.join("\n"));
    tables.push({ name: t.name, ...(t.sql && { sql: t.sql }), columns, rows: lines.length, hash: hashLines(lines) });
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
  // A table read while it changed: what was written matches neither the count and hash before nor after.
  const drift = tables.filter((w) => [start, end].some((m) => { const x = m.tables.find((t) => t.name === w.name); return !x || x.rows !== w.rows || x.hash !== w.hash; })).map((w) => w.name);
  const written: Written = { kind: "workspace-export", version: start.version, from: client.entry.url, exportedAt: new Date().toISOString(), head: end.head, tables, files, ...(listed.missing?.length && { missing: listed.missing }), ...(drift.length && { drift }) };
  writeFileSync(join(dir, "meta.json"), JSON.stringify(written, null, 2));
  say(`Exported ${client.entry.url} into ${dir}: ${tables.length} tables, ${tables.reduce((n, t) => n + t.rows, 0)} rows, ${files.length} files (${files.reduce((n, f) => n + f.size, 0)} bytes), lane at ${end.head}.`);
  for (const t of tables) say(`  ${pad(t.name, 28)} ${pad(String(t.rows), 7)} ${short(t.hash)}${drift.includes(t.name) ? "  changed while it was read" : ""}`);
  if (listed.missing?.length) say(`  ${listed.missing.length} file(s) named but not on the host (removed meanwhile): ${listed.missing.join(", ")}`);
  if (drift.length) say(`The workspace was written to while it was read (${drift.join(", ")}): for a move, mark it moved first (it then takes no writes) and export again.`);
  return written;
}

/** `dir` into the empty workspace `client`; it checks itself, then both are compared again from here. */
export async function importWorkspace(client: MoveClient, dir: string, say: (line: string) => void): Promise<boolean> {
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as Written;
  if (meta.kind !== "workspace-export") throw new Usage(`${dir} isn't a workspace export (${cmd("workspace")} export makes one).`);
  await client.importStep({ begin: true });
  for (const t of meta.tables) {
    const text = readFileSync(tableFile(dir, t.name), "utf8");
    const lines = text ? text.split("\n") : [];
    if (lines.length !== t.rows || hashLines(lines) !== t.hash) throw new Error(`${dir}/tables/${t.name}.jsonl isn't what was exported (its count or hash differs).`);
    let batch: string[] = [];
    let bytes = 0;
    const send = async () => {
      if (!batch.length && t.rows) return;
      await client.importStep({ table: t.name, ...(t.sql && { sql: t.sql }), columns: t.columns, rows: batch.map((l) => JSON.parse(l) as Cell[]) });
      batch = [];
      bytes = 0;
    };
    for (const line of lines) {
      if (bytes + line.length > BATCH_BYTES && batch.length) await send();
      batch.push(line);
      bytes += line.length;
    }
    await send();
  }
  for (const f of meta.files) {
    const bytes = new Uint8Array(readFileSync(blobFile(dir, f.blob)));
    if (bytes.byteLength !== f.size || (f.sha256 && sha256(bytes) !== f.sha256)) throw new Error(`${dir}/files/${f.blob} isn't what was exported.`);
    for (let at = 0; at < bytes.byteLength || at === 0; at += PART_BYTES) {
      await client.importPart(f.blob, at, f.type, bytes.subarray(at, at + PART_BYTES));
      if (!bytes.byteLength) break;
    }
  }
  try {
    await client.importStep({ finish: { tables: meta.tables, files: meta.files } });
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
async function compareWith(want: Pick<Written, "tables" | "files" | "head">, client: MoveClient, say: (line: string) => void, label = "export"): Promise<boolean> {
  const got = await client.meta();
  const files = (await client.files(true)).files;
  let same = true;
  say(`${pad("table", 28)} ${pad(label, 22)} ${pad("here", 22)}`);
  for (const t of want.tables) {
    const g = got.tables.find((x) => x.name === t.name);
    const ok = !!g && g.rows === t.rows && g.hash === t.hash;
    same &&= ok;
    say(`${pad(t.name, 28)} ${pad(`${t.rows} ${short(t.hash)}`, 22)} ${pad(g ? `${g.rows} ${short(g.hash)}` : "none", 22)} ${ok ? "same" : "DIFFERENT"}`);
  }
  for (const g of got.tables) if (!want.tables.some((t) => t.name === g.name) && g.rows) (same = false), say(`${pad(g.name, 28)} ${pad("none", 22)} ${g.rows} ${short(g.hash)}  DIFFERENT`);
  const fileSame = want.files.length === files.length && want.files.every((f) => files.some((g) => g.blob === f.blob && g.size === f.size && g.sha256 === f.sha256));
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
  const files = (await a.files(true)).files;
  say(`${a.entry.url} against ${b.entry.url}:`);
  return compareWith({ tables: meta.tables, files, head: meta.head }, b, say, "first");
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
