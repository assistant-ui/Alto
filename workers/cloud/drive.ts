import { randomId } from "./b64";
import { typedSegments } from "../dashboard/src/lib/address";
import { cleanHandle } from "../dashboard/src/lib/handles";
import { fileName } from "../dashboard/src/lib/shown-name";
import { parseLiveWorkerId, type LiveWorkerRef } from "../dashboard/src/lib/live-workers/model";
// A person's file tree on this host: their folders, and the name and
// folder of each file they own. The AppStore of each app stays the truth for which files exist, who holds a
// role in them and what is in Trash; this only places and names them. One Drive per person (worker.ts).
//
// Names work like a filesystem's: unique within a folder by name alone (no extension, no type; case doesn't
// count), and files and folders share that namespace, since a path names either. Making a file never fails on
// its name: it takes the first free one of "Draw", "Draw (2)", "Draw (3)", … Renaming or moving onto a taken
// name is refused (409 name-taken). A file in Trash holds no name; restoring it takes its name back, or the
// next free one, in its folder, or at the top when its folder is gone.
//
// Pure over a Durable Object's SQL.

export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/** The top of the tree. */
export const ROOT = "";

const DRIVE_LIMITS = {
  folders: 1000,
  name: 120,
  /** Folders deep: what a file's address and the shell's folder paths read (shell-entry.ts, app-files.ts). */
  depth: 64,
};

export interface Folder {
  id: string;
  name: string;
  /** ROOT ("") at the top. */
  parent: string;
  /** How its picture looks, by the names in alto-ui/folder. Absent: as a folder nobody changed. */
  color?: string;
  icon?: string;
}
/** A look to give a folder: "" takes it off, and what isn't there stays as it is. */
type Look = { color?: unknown; icon?: unknown };

export interface DriveFile {
  /** The LiveWorker's id ("cloud-Board-<key>"). */
  id: string;
  /** Its app's DID. */
  app: string;
  name: string;
  /** ROOT ("") at the top. */
  folder: string;
  /** Someone gave it this name (a rename); until then the app may name it (alto.setTitle). */
  named?: true;
  /** Unsaved draft: exists on this host, but not placed in Drive yet (no folder slot, no path, can't share until saved). */
  draft?: true;
  /** In Trash since then (ms). */
  trashed?: number;
}

export class DriveError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** A name in a refusal's words, as Alto shows it. */
const shown = (name: string) => fileName(name) ?? "Untitled";

/** A name as a person may give it: one line, no "/", at most 120 characters. Throws DriveError bad-name. */
function cleanName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!name) throw new DriveError("Give it a name.", "bad-name");
  if (name.length > DRIVE_LIMITS.name) throw new DriveError(`Names are at most ${DRIVE_LIMITS.name} characters.`, "bad-name");
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f\u007f]/.test(name)) throw new DriveError('Names can\'t have "/" or "\\" in them.', "bad-name");
  if (name === "." || name === "..") throw new DriveError(`"${name}" isn't a name.`, "bad-name");
  return name;
}

/** A look's name, or null for none. Which there are is alto-ui/folder's to say: one it doesn't know is drawn as none. */
function cleanLook(raw: unknown): string | null {
  if (raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(raw)) throw new DriveError("That isn't a color or an icon a folder can have.", "bad-look");
  return raw;
}

/** A name to start from that may not be clean (an app's name, a title): cleaned, or the fallback. */
export function baseName(raw: unknown, fallback = "Untitled"): string {
  try {
    return cleanName(typeof raw === "string" ? raw.replace(/[/\\]/g, "-").slice(0, DRIVE_LIMITS.name) : raw);
  } catch {
    return fallback;
  }
}

const key = (name: string) => name.toLowerCase();

/** The first of "base", "base (2)", "base (3)", … that `taken` (lowercased names) doesn't hold. "Plan (2)" counts on from "Plan". */
function freeName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(key(base))) return base;
  const stem = base.replace(/ \(\d+\)$/, "") || base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    let cut = stem.slice(0, DRIVE_LIMITS.name - suffix.length);
    // Never half an emoji: SQLite would store it as U+FFFD, and two such names as one.
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    const name = cut.trimEnd() + suffix;
    if (!taken.has(key(name))) return name;
  }
}

const newId = () => randomId(9);

export class Tree {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, parent TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS files (app TEXT NOT NULL, id TEXT NOT NULL, folder TEXT NOT NULL, name TEXT NOT NULL, named INTEGER, draft INTEGER, trashed INTEGER, created INTEGER NOT NULL, PRIMARY KEY (app, id))`,
    );
    const cols = new Set(sql.exec(`SELECT name FROM pragma_table_info('files')`).toArray().map((c) => c.name as string));
    if (!cols.has("draft")) sql.exec(`ALTER TABLE files ADD COLUMN draft INTEGER`);
    const looks = new Set(sql.exec(`SELECT name FROM pragma_table_info('folders')`).toArray().map((c) => c.name as string));
    for (const col of ["color", "icon"]) if (!looks.has(col)) sql.exec(`ALTER TABLE folders ADD COLUMN ${col} TEXT`);
  }

  list(): { folders: Folder[]; files: DriveFile[] } {
    const folders = this.sql
      .exec(`SELECT id, parent, name, color, icon FROM folders ORDER BY created`)
      .toArray()
      .map((r) => this.#placed(r));
    const files = this.sql
      .exec(`SELECT app, id, folder, name, named, draft, trashed FROM files ORDER BY created`)
      .toArray()
      .map((r) => this.#file(r));
    return { folders, files };
  }

  #file(r: Record<string, unknown>): DriveFile {
    return {
      id: r.id as string,
      app: r.app as string,
      name: r.name as string,
      folder: r.folder as string,
      ...(r.named ? { named: true as const } : {}),
      ...(r.draft ? { draft: true as const } : {}),
      ...(typeof r.trashed === "number" ? { trashed: r.trashed } : {}),
    };
  }

  get(app: string, id: string): DriveFile | undefined {
    const r = this.sql.exec(`SELECT app, id, folder, name, named, draft, trashed FROM files WHERE app = ? AND id = ?`, app, id).toArray()[0];
    return r && this.#file(r);
  }

  /** When a file was made here (ms). */
  made(app: string, id: string): number | null {
    return (this.sql.exec(`SELECT created FROM files WHERE app = ? AND id = ?`, app, id).toArray()[0]?.created as number | undefined) ?? null;
  }

  #folder(id: string): Folder | undefined {
    const r = this.sql.exec(`SELECT id, parent, name, color, icon FROM folders WHERE id = ?`, id).toArray()[0];
    return r && this.#placed(r);
  }

  #placed(r: Record<string, unknown>): Folder {
    return { id: r.id as string, name: r.name as string, parent: r.parent as string, ...(r.color ? { color: r.color as string } : {}), ...(r.icon ? { icon: r.icon as string } : {}) };
  }

  /** The names in a folder, lowercased: its folders and the saved files in it that aren't in Trash, but `except` (app, id or folder id). */
  #taken(folder: string, except?: { app?: string; id: string }): Set<string> {
    const out = new Set<string>();
    for (const r of this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray()) {
      if (!(except && !except.app && except.id === r.id)) out.add(key(r.name as string));
    }
    for (const r of this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL AND draft IS NULL`, folder).toArray()) {
      if (!(except?.app && except.app === r.app && except.id === r.id)) out.add(key(r.name as string));
    }
    return out;
  }

  /** How many folders deep `folder` is (ROOT 0, a folder at the top 1). */
  #depth(folder: string): number {
    let n = 0;
    for (let at = folder; at !== ROOT && n <= DRIVE_LIMITS.depth; n++) at = this.#folder(at)?.parent ?? ROOT;
    return n;
  }

  /** How many folders deep the tree under `id` goes, `id` counted (1 for a folder with none in it). */
  #height(id: string): number {
    let n = 0;
    for (let level = [id]; level.length && n <= DRIVE_LIMITS.depth; n++) {
      level = level.flatMap((p) => this.sql.exec(`SELECT id FROM folders WHERE parent = ?`, p).toArray().map((r) => r.id as string));
    }
    return n;
  }

  #needRoom(parent: string, height: number) {
    if (this.#depth(parent) + height > DRIVE_LIMITS.depth) throw new DriveError(`Folders go at most ${DRIVE_LIMITS.depth} deep.`, "too-deep", 400);
  }

  #needFolder(folder: string) {
    if (folder !== ROOT && !this.#folder(folder)) throw new DriveError("That folder is gone.", "no-folder", 404);
  }

  /** The file, in the person's files; with `from`, only while it is still called that (what they were shown). */
  #needFile(app: string, id: string, from?: string): DriveFile {
    const f = this.get(app, id);
    if (!f || f.trashed !== undefined) throw new DriveError("That file isn't in your files here.", "no-file", 404);
    if (from !== undefined && f.name !== from) throw new DriveError(`That file is called ${shown(f.name)} now. Nothing was done.`, "changed", 409);
    return f;
  }

  /** A new file: the first free name from `base` at the top (or in `folder`), or an unsaved draft (`draft` true). The same file again keeps its entry. */
  add(app: string, id: string, base: string, now: number, folder = ROOT, { draft = false }: { draft?: boolean } = {}): DriveFile {
    const had = this.get(app, id);
    if (had) return had;
    if (draft) {
      this.sql.exec(`INSERT INTO files (app, id, folder, name, draft, created) VALUES (?, ?, ?, ?, 1, ?)`, app, id, ROOT, baseName(base), now);
      return this.get(app, id)!;
    }
    if (folder !== ROOT && !this.#folder(folder)) folder = ROOT;
    const name = freeName(baseName(base), this.#taken(folder));
    this.sql.exec(`INSERT INTO files (app, id, folder, name, created) VALUES (?, ?, ?, ?, ?)`, app, id, folder, name, now);
    return this.get(app, id)!;
  }

  /**
   * Places a draft into `folder` under `raw`, and it is a draft no more. Refused on a taken name, and on a file saved
   * already, which stays where it is under its name (rename and move change those).
   */
  save(app: string, id: string, raw: unknown, folder: string): DriveFile {
    const f = this.#needFile(app, id);
    if (!f.draft) throw new DriveError(`This file is saved already, as "${shown(f.name)}".`, "saved", 409);
    this.#needFolder(folder);
    const wanted = cleanName(raw);
    if (this.#taken(folder).has(key(wanted))) {
      throw new DriveError(`There's already "${shown(wanted)}" ${folder === ROOT ? "here" : "there"}.`, "name-taken", 409);
    }
    this.sql.exec(`UPDATE files SET folder = ?, name = ?, named = 1, draft = NULL WHERE app = ? AND id = ?`, folder, wanted, app, id);
    return this.get(app, id)!;
  }

  /**
   * Renames a file. A person's name (`auto` false) is refused on a taken name and sticks; an app's
   * (alto.setTitle, `auto`) takes the next free one, and only while nobody renamed the file.
   */
  rename(app: string, id: string, raw: unknown, { auto = false, from }: { auto?: boolean; from?: string } = {}): DriveFile {
    const f = this.#needFile(app, id, from);
    if (auto && f.named) return f;
    const wanted = cleanName(raw);
    if (f.draft) {
      this.sql.exec(`UPDATE files SET name = ?, named = ? WHERE app = ? AND id = ?`, wanted, auto ? null : 1, app, id);
      return this.get(app, id)!;
    }
    if (wanted === f.name) {
      if (!auto && !f.named) this.sql.exec(`UPDATE files SET named = 1 WHERE app = ? AND id = ?`, app, id);
      return this.get(app, id)!;
    }
    const taken = this.#taken(f.folder, { app, id });
    if (!auto && taken.has(key(wanted))) throw new DriveError(`There's already "${shown(wanted)}" here.`, "name-taken", 409);
    const name = auto ? freeName(wanted, taken) : wanted;
    this.sql.exec(`UPDATE files SET name = ?, named = ? WHERE app = ? AND id = ?`, name, auto ? null : 1, app, id);
    return this.get(app, id)!;
  }

  /**
   * Moves a file into a folder (ROOT: the top). Refused when its name is taken there. A draft is saved there, under the
   * next free name while nobody named it ("Untitled (2)").
   */
  move(app: string, id: string, folder: string, from?: string): DriveFile {
    const f = this.#needFile(app, id, from);
    this.#needFolder(folder);
    if (f.folder === folder && !f.draft) return f;
    const taken = this.#taken(folder);
    const name = f.draft && !f.named ? freeName(f.name, taken) : f.name;
    if (taken.has(key(name))) throw new DriveError(`There's already "${shown(f.name)}" there.`, "name-taken", 409);
    this.sql.exec(`UPDATE files SET folder = ?, name = ?, draft = NULL WHERE app = ? AND id = ?`, folder, name, app, id);
    return this.get(app, id)!;
  }

  /** Its owner moved it to Trash: its name is free again. */
  trash(app: string, id: string, now: number) {
    this.sql.exec(`UPDATE files SET trashed = ? WHERE app = ? AND id = ? AND trashed IS NULL`, now, app, id);
  }

  /** Back from Trash: its folder (the top when that's gone) and its name, or the next free one. Drafts return as drafts. */
  restore(app: string, id: string): DriveFile | undefined {
    const f = this.get(app, id);
    if (!f) return undefined;
    if (f.trashed === undefined) return f;
    if (f.draft) {
      this.sql.exec(`UPDATE files SET trashed = NULL WHERE app = ? AND id = ?`, app, id);
      return this.get(app, id);
    }
    const folder = f.folder === ROOT || this.#folder(f.folder) ? f.folder : ROOT;
    const name = freeName(f.name, this.#taken(folder));
    this.sql.exec(`UPDATE files SET trashed = NULL, folder = ?, name = ? WHERE app = ? AND id = ?`, folder, name, app, id);
    return this.get(app, id);
  }

  /** Gone for good. */
  forget(app: string, id: string) {
    this.sql.exec(`DELETE FROM files WHERE app = ? AND id = ?`, app, id);
  }

  mkdir(raw: unknown, parent: string, now: number, look: Look = {}): Folder {
    const base = cleanName(raw);
    const [color, icon] = [cleanLook(look.color), cleanLook(look.icon)];
    this.#needFolder(parent);
    this.#needRoom(parent, 1);
    const n = this.sql.exec(`SELECT count(*) AS n FROM folders`).toArray()[0]!.n as number;
    if (n >= DRIVE_LIMITS.folders) throw new DriveError(`You can have at most ${DRIVE_LIMITS.folders} folders here.`, "too-many", 507);
    const id = newId();
    this.sql.exec(`INSERT INTO folders (id, parent, name, created, color, icon) VALUES (?, ?, ?, ?, ?, ?)`, id, parent, freeName(base, this.#taken(parent)), now, color, icon);
    return this.#folder(id)!;
  }

  /** Renames a folder, changes how it looks and/or moves it under another (never under itself). Refused on a taken name there. */
  updateFolder(id: string, { name: raw, parent, ...look }: { name?: unknown; parent?: string } & Look): Folder {
    const f = this.#folder(id);
    if (!f) throw new DriveError("That folder is gone.", "no-folder", 404);
    const name = raw === undefined ? f.name : cleanName(raw);
    const to = parent ?? f.parent;
    this.#needFolder(to);
    for (let at = to; at !== ROOT; at = this.#folder(at)!.parent) {
      if (at === id) throw new DriveError("A folder can't go inside itself.", "bad-move", 400);
    }
    if (to !== f.parent) this.#needRoom(to, this.#height(id));
    if ((name !== f.name || to !== f.parent) && this.#taken(to, { id }).has(key(name))) {
      throw new DriveError(`There's already "${shown(name)}" ${to === f.parent ? "here" : "there"}.`, "name-taken", 409);
    }
    const color = look.color === undefined ? (f.color ?? null) : cleanLook(look.color);
    const icon = look.icon === undefined ? (f.icon ?? null) : cleanLook(look.icon);
    this.sql.exec(`UPDATE folders SET name = ?, parent = ?, color = ?, icon = ? WHERE id = ?`, name, to, color, icon, id);
    return this.#folder(id)!;
  }

  /** Deletes an empty folder. One with files or folders in it is refused: move them out first (no file goes with a folder). */
  rmdir(id: string) {
    if (!this.#folder(id)) throw new DriveError("That folder is gone.", "no-folder", 404);
    const inside =
      (this.sql.exec(`SELECT count(*) AS n FROM folders WHERE parent = ?`, id).toArray()[0]!.n as number) +
      (this.sql.exec(`SELECT count(*) AS n FROM files WHERE folder = ? AND trashed IS NULL AND draft IS NULL`, id).toArray()[0]!.n as number);
    if (inside) throw new DriveError("Only an empty folder can be deleted. Move what's in it out first.", "not-empty", 409);
    // Files in Trash that were in it go back to the top when restored.
    this.sql.exec(`DELETE FROM folders WHERE id = ?`, id);
  }

  /** A file's path from the top: its folders' names, then its name. Undefined when it isn't here, is a draft, or is in Trash. */
  pathOf(app: string, id: string): string[] | undefined {
    const f = this.get(app, id);
    if (!f || f.trashed !== undefined || f.draft) return undefined;
    const out = [f.name];
    const seen = new Set<string>();
    for (let at = f.folder; at !== ROOT && !seen.has(at); ) {
      seen.add(at);
      const d = this.#folder(at);
      if (!d) break;
      out.unshift(d.name);
      at = d.parent;
    }
    return out;
  }

  /**
   * The file a URL path reaches, and what is under it: folders' names lead to the first segment that names a file
   * (as it is, or without its extension), and the segments after it are a path inside that file ("…/plan/mcp",
   * "…/plan.git/info/refs"). Files and folders share a folder's names, so there is one answer. Undefined when the
   * path names no file before it ends, or a folder at its end.
   */
  locate(segments: string[]): { app: string; id: string; name: string; at: number; rest: string[] } | undefined {
    let folder = ROOT;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const sub = this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray().find((x) => key(x.name as string) === key(seg));
      if (sub) {
        folder = sub.id as string;
        continue;
      }
      const here = this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL AND draft IS NULL`, folder).toArray();
      const find = (name: string) => here.find((x) => key(x.name as string) === key(name));
      const dot = seg.lastIndexOf(".");
      const r = find(seg) ?? (dot > 0 ? find(seg.slice(0, dot)) : undefined);
      if (!r) return undefined;
      return { app: r.app as string, id: r.id as string, name: r.name as string, at: i, rest: segments.slice(i + 1) };
    }
    return undefined;
  }
}

/** What a file's address reaches (Tree.locate), with its owner and its LiveWorker. */
export interface FileAt {
  owner: string;
  hit: { app: string; id: string; name: string; at: number; rest: string[] };
  ref: LiveWorkerRef;
}

/**
 * The file `segments` reach in the Drive of the person `handle` names, and what is under it: undefined when no one
 * has the handle, no file is there, or it names no LiveWorker. `exports`: the Worker's ctx.exports.
 */
export async function fileAt(exports: any, handle: string, segments: string[]): Promise<FileAt | undefined> {
  const owner: string | null = await exports.Directory.getByName("all").userOf(handle, true);
  const hit: FileAt["hit"] | null = owner ? await exports.Drive.getByName(owner).locate(segments) : null;
  const ref = hit ? parseLiveWorkerId(hit.id) : undefined;
  return owner && hit && ref ? { owner, hit, ref } : undefined;
}

/**
 * The file an address names, with nothing under it: its URL, its path or its names as somebody typed them
 * (typedSegments). Undefined when it names none. Whoever asks must still be allowed to open it, and to hear its name: the
 * caller checks.
 */
export async function fileAtAddress(exports: any, address: string): Promise<FileAt | undefined> {
  const segments = typedSegments(address);
  if (!segments || segments.length < 2 || segments.length > 66) return undefined;
  let handle: string;
  try {
    handle = cleanHandle(segments[0]);
  } catch {
    return undefined;
  }
  const at = await fileAt(exports, handle, segments.slice(1));
  return at?.hit.rest.length ? undefined : at;
}
