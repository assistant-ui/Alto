import type { CloudExports } from "../../platform/rpc";
import { randomId } from "../../b64";
import { typedSegments } from "../../../../packages/protocol/src/address";
import { cleanHandle } from "../../../../packages/protocol/src/handles";
import { fileName } from "../../../../packages/protocol/src/shown-name";
import { parseLiveWorkerId, type LiveWorkerRef } from "../../../../packages/protocol/src/live-workers";
import { keptForm, nameKey, wholeCharacters } from "../../../../packages/protocol/src/file-names";
// A person's file tree on this host: their folders, and the name and
// folder of each file they own. The AppStore of each app stays the truth for which files exist, who holds a
// role in them and what is in Trash; this only places and names them. One Drive per person (owner.ts).
//
// Names work like a filesystem's: unique within a folder by name alone (no extension, no type; case doesn't
// count, and neither does the Unicode form a name is written in: `key`), and files and folders share that namespace,
// since a path names either. A name is kept composed (NFC), whatever form it came in. Making a file never fails on
// its name: it takes the first free one of "Draw", "Draw (2)", "Draw (3)", … Renaming or moving onto a taken
// name is refused (409 name-taken). A file in Trash holds no name; restoring it takes its name back, or the
// next free one, in its folder. A deleted folder is remembered while a file in Trash was in it or below it (gone_folders),
// and comes back with the first of them.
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
  /** Folders deep: what a file's address and the shell's folder paths read (shell-entry.ts, files/app-scope.ts). */
  depth: 64,
};

/**
 * Whoever is on a file still gets there by an address it had before, while no other file has it (ShellEntry #resolvePath);
 * nobody and nothing else does, git at a file open to the web and agents among them (filesToOpenAt). Of files that had the
 * same one, by the last that person may open. What is remembered is each time a file left its address
 * (`was_file`), and each time a folder's path became another, once for all that is in it (`was_folder`). Through such a step
 * a file is found only when it was in that folder at that place as the step was made: so both keep since when a file, and
 * each folder above it, had been where it was (`since`, one for each name of the path).
 *
 * Kept are a file's last departures (`perFile`), and the last of all a person's files (`files`) and folders (`folders`). A
 * name an app gives (alto.setTitle) changes as somebody types: what it leaves is remembered only where the file had stood
 * there for `byApp.stoodMs`, or for `byApp.sharedMs` if somebody else is on it (AppStore hasPeople) and may have the
 * address. Those are counted apart (`auto`), so they put no other one out. The address of a file they handed over
 * (`kept`) stays its own for good, and past these, with any ending too (a link names a file with or without its app's): no
 * other file or folder of theirs comes to be there, or git and agents set up for that file would bring theirs what is meant
 * for it. One that was there before under its own name, "plan.md" beside "plan", keeps that.
 */
const MOVED = { perFile: 5, files: 500, folders: 500, perPath: 10, steps: 200, under: 8, byApp: { perFile: 3, files: 500, stoodMs: 10 * 60_000, sharedMs: 60_000 } };
/** That a file left its address (`was_file`): `path` lowercased. */
export type Departure = { path: string; since: string; at: number; app: string; id: string };

export interface Folder {
  id: string;
  name: string;
  /** ROOT ("") at the top. */
  parent: string;
  /** How its picture looks, by the names in alto-ui/folder. Absent: as a folder nobody changed. */
  color?: string;
  icon?: string;
}
/** A deleted folder. `went`: which deletion it went in, the later the higher. */
type Gone = { id: string; parent: string; name: string; created: number; color: string | null; icon: string | null; went: number };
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

/** A name as a person may give it: one line, no "/", at most 120 characters, in the form names are kept in. Throws DriveError bad-name. */
function cleanName(raw: unknown): string {
  // No half of an emoji, as a title cut at its most can end in: see freeName.
  const name = typeof raw === "string" ? keptForm(wholeCharacters(raw)).replace(/\s+/g, " ").trim() : "";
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
    return cleanName(typeof raw === "string" ? keptForm(raw).replace(/[/\\]/g, "-").slice(0, DRIVE_LIMITS.name) : raw);
  } catch {
    return fallback;
  }
}

/**
 * What a name is unique by in its folder, and read by in an address. A name kept before Dec 29, 2026 may be decomposed
 * (a file from a Mac): it stays as it is until it is renamed, and is the same name as its composed form from then on.
 */
const key = nameKey;
/**
 * How a name in an address is looked for: as it was written first, then by `key`. So an address leads where it led
 * before the two forms were one name, also where a folder got two names from then that differ in their form alone.
 */
const READ_BY = [(name: string) => name.toLowerCase(), key];

/** A name without its ending, if it has one ("plan" of "plan.md"). The "(2)" of a next free name is none: "plan.md (2)" is a name of its own. */
const bare = (name: string) => /^(.+)\.[^.\s]+$/.exec(name)?.[1];

/** The first of "base", "base (2)", "base (3)", … that `taken` (names by `key`) doesn't hold. "Plan (2)" counts on from "Plan". */
function freeName(base: string, taken: { has(name: string): boolean }): string {
  if (!taken.has(key(base))) return base;
  const stem = base.replace(/ \(\d+\)$/, "") || base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    // Never half an emoji: SQLite would store it as U+FFFD, and two such names as one.
    const name = wholeCharacters(stem.slice(0, DRIVE_LIMITS.name - suffix.length)).trimEnd() + suffix;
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
    sql.exec(`CREATE INDEX IF NOT EXISTS files_folder ON files (folder)`);
    const cols = new Set(sql.exec(`SELECT name FROM pragma_table_info('files')`).toArray().map((c) => c.name as string));
    if (!cols.has("draft")) sql.exec(`ALTER TABLE files ADD COLUMN draft INTEGER`);
    const looks = new Set(sql.exec(`SELECT name FROM pragma_table_info('folders')`).toArray().map((c) => c.name as string));
    // Where files were before: MOVED. `since` is when it came to its place here (null: before that was kept).
    for (const table of ["files", "folders"]) {
      if (!sql.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = 'since'`, table).toArray().length) sql.exec(`ALTER TABLE ${table} ADD COLUMN since INTEGER`);
    }
    sql.exec(`CREATE TABLE IF NOT EXISTS was_file (path TEXT NOT NULL, since TEXT, at INTEGER NOT NULL, app TEXT NOT NULL, id TEXT NOT NULL, kept INTEGER)`);
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('was_file') WHERE name = 'auto'`).toArray().length) sql.exec(`ALTER TABLE was_file ADD COLUMN auto INTEGER`);
    sql.exec(`CREATE TABLE IF NOT EXISTS was_folder (path TEXT NOT NULL, since TEXT NOT NULL, at INTEGER NOT NULL, became TEXT NOT NULL)`);
    for (const table of ["was_file", "was_folder"]) sql.exec(`CREATE INDEX IF NOT EXISTS ${table}_path ON ${table} (path)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS last_step (one INTEGER PRIMARY KEY, at INTEGER NOT NULL)`);
    // For an hour on Dec 28, 2026 this was kept without since: a file's own departures still say where it was, a folder's don't.
    if (sql.exec(`SELECT 1 FROM sqlite_master WHERE name = 'moved'`).toArray().length) {
      sql.exec(`INSERT INTO was_file (path, since, at, app, id, kept) SELECT path, NULL, at, app, id, kept FROM moved`);
      sql.exec(`DROP TABLE moved`);
      sql.exec(`DROP TABLE IF EXISTS moved_folders`);
    }
    for (const col of ["color", "icon"]) if (!looks.has(col)) sql.exec(`ALTER TABLE folders ADD COLUMN ${col} TEXT`);
    // An address is remembered as its names were written, lowercased (`path`), and found by its `key` (`path_key`) beside it.
    for (const table of ["was_file", "was_folder"]) {
      if (!sql.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = 'path_key'`, table).toArray().length) sql.exec(`ALTER TABLE ${table} ADD COLUMN path_key TEXT`);
      sql.exec(`CREATE INDEX IF NOT EXISTS ${table}_path_key ON ${table} (path_key)`);
      for (const { path } of sql.exec(`SELECT DISTINCT path FROM ${table} WHERE path_key IS NULL`).toArray() as { path: string }[]) {
        sql.exec(`UPDATE ${table} SET path_key = ? WHERE path = ? AND path_key IS NULL`, key(path), path);
      }
    }
    sql.exec(`CREATE TABLE IF NOT EXISTS gone_folders (id TEXT PRIMARY KEY, parent TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, color TEXT, icon TEXT, went INTEGER NOT NULL)`);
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

  /** Whether this path (by `key`) is the address of a file they handed over: as it is, or but for an ending more. */
  #kept(path: string): "exact" | "ending" | undefined {
    const is = (p: string) => this.sql.exec(`SELECT 1 FROM was_file WHERE kept = 1 AND path_key = ? LIMIT 1`, p).toArray().length > 0;
    if (is(path)) return "exact";
    const at = path.lastIndexOf("/") + 1;
    const name = bare(path.slice(at));
    return name !== undefined && is(path.slice(0, at) + name) ? "ending" : undefined;
  }

  /** What is where a file they handed over was: its path, the file it is (none: a folder), and both in one (`place`). */
  #onKept(): { place: string; path: string[]; exact: boolean; file?: { app: string; id: string } }[] {
    return this.sql.exec(`SELECT DISTINCT path_key AS path FROM was_file WHERE kept = 1`).toArray().flatMap((r) => {
      const names = (r.path as string).split("/");
      const last = names.pop()!;
      let folder: string | undefined = ROOT;
      for (const n of names) {
        folder = this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray().find((x) => key(x.name as string) === n)?.id as string | undefined;
        if (folder === undefined) return [];
      }
      return [
        ...this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray().map((x) => ({ id: x.id as string, name: key(x.name as string), file: undefined })),
        ...this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL AND draft IS NULL`, folder).toArray().map((x) => ({ id: x.id as string, name: key(x.name as string), file: { app: x.app as string, id: x.id as string } })),
      ].flatMap(({ id, name, file }) => (name === last || bare(name) === last ? [{ place: `${[...names, name].join("/")} ${file?.app ?? ""} ${id}`, path: [...names, name], exact: name === last, ...(file ? { file } : {}) }] : []));
    });
  }

  /** A folder's path from the top, its own name last; [] for the top. */
  #folderPath(id: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let at = id; at !== ROOT && !seen.has(at); ) {
      seen.add(at);
      const d = this.#folder(at);
      if (!d) break;
      out.unshift(d.name);
      at = d.parent;
    }
    return out;
  }

  /** The names `who` (a file's app and id, or a folder's id) can't have in a folder, by `key`: those in it (#inFolder), and those whose address is kept (#kept). */
  #taken(folder: string, who: { app?: string; id: string }): { has(name: string): boolean } {
    const here = this.#inFolder(folder, who);
    const at = this.#folderPath(folder).map(key);
    const kept = (name: string) => {
      const kind = this.#kept([...at, name].join("/"));
      // One that had this very address, before that file was handed over, may come back to it.
      return kind === "exact" || (kind === "ending" && !(who.app && this.#had([...at, name], who.id)));
    };
    return { has: (name) => here.has(name) || kept(name) };
  }

  /** Why a file or folder can't have `name` in `folder` (#taken). */
  #nameTaken(folder: string, name: string, where: "here" | "there"): DriveError {
    const kept = !this.#inFolder(folder).has(key(name));
    return new DriveError(kept ? `A file you handed over had the address "${shown(name)}" ${where}, and keeps it. Pick another name.` : `There's already "${shown(name)}" ${where}.`, "name-taken", 409);
  }

  /** The names in a folder, by `key`: its folders and the saved files in it that aren't in Trash, but `except` (app, id or folder id). */
  #inFolder(folder: string, except?: { app?: string; id: string }): Set<string> {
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

  /** A new file: the first free name from `base` at the top (or in `folder`), or an unsaved draft (`draft` true). The same file again keeps its entry. `named`: a person gave it that name. `exact`: that name or none, so a taken one is refused. */
  add(app: string, id: string, base: string, now: number, folder = ROOT, { draft = false, named = false, exact = false }: { draft?: boolean; named?: boolean; exact?: boolean } = {}): DriveFile {
    const had = this.get(app, id);
    if (had) return had;
    // Theirs again: the address it had here is no other file's.
    this.sql.exec(`UPDATE was_file SET kept = NULL WHERE app = ? AND id = ?`, app, id);
    if (draft) {
      this.sql.exec(`INSERT INTO files (app, id, folder, name, named, draft, created) VALUES (?, ?, ?, ?, ?, 1, ?)`, app, id, ROOT, baseName(base), named ? 1 : null, now);
      return this.get(app, id)!;
    }
    if (folder !== ROOT && !this.#folder(folder)) folder = ROOT;
    const taken = this.#taken(folder, { app, id });
    const wanted = baseName(base);
    if (exact && taken.has(key(wanted))) throw this.#nameTaken(folder, wanted, folder === ROOT ? "here" : "there");
    const name = freeName(wanted, taken);
    this.sql.exec(`INSERT INTO files (app, id, folder, name, named, created, since) VALUES (?, ?, ?, ?, ?, ?, ?)`, app, id, folder, name, named ? 1 : null, now, this.#step());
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
    if (this.#taken(folder, { app, id }).has(key(wanted))) {
      throw this.#nameTaken(folder, wanted, folder === ROOT ? "here" : "there");
    }
    this.sql.exec(`UPDATE files SET folder = ?, name = ?, named = 1, draft = NULL, since = ? WHERE app = ? AND id = ?`, folder, wanted, this.#step(), app, id);
    return this.get(app, id)!;
  }

  /**
   * Renames a file. A person's name (`auto` false) is refused on a taken name and sticks; an app's
   * (alto.setTitle, `auto`) takes the next free one, and only while no person named the file, in New or later. `soon` gets an
   * address an app's leaves that is remembered (leftByApp) only if somebody else is on the file (MOVED).
   */
  rename(app: string, id: string, raw: unknown, { auto = false, from, soon }: { auto?: boolean; from?: string; soon?: (left: Departure) => void } = {}): DriveFile {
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
    if (!auto && taken.has(key(wanted))) throw this.#nameTaken(f.folder, wanted, "here");
    const name = auto ? freeName(wanted, taken) : wanted;
    // "Plan" again for "Plan (2)": it stays where it is, since then.
    if (name === f.name) return f;
    // Written another way only (its case, or the form of its letters): its address is the same, so it has left none.
    if (key(name) === key(f.name)) {
      this.sql.exec(`UPDATE files SET name = ?, named = ? WHERE app = ? AND id = ?`, name, auto ? null : 1, app, id);
      return this.get(app, id)!;
    }
    if (!auto) this.#leaves(app, id);
    else {
      const left = this.#departure(app, id);
      const stood = left ? left.at - (JSON.parse(left.since) as number[]).at(-1)! : 0;
      if (stood >= MOVED.byApp.stoodMs) this.leftByApp(left!);
      else if (stood >= MOVED.byApp.sharedMs) soon?.(left!);
    }
    this.sql.exec(`UPDATE files SET name = ?, named = ?, since = ? WHERE app = ? AND id = ?`, name, auto ? null : 1, this.#step(), app, id);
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
    const taken = this.#taken(folder, { app, id });
    const name = f.draft && !f.named ? freeName(f.name, taken) : f.name;
    if (taken.has(key(name))) throw this.#nameTaken(folder, name, "there");
    this.#leaves(app, id);
    this.sql.exec(`UPDATE files SET folder = ?, name = ?, draft = NULL, since = ? WHERE app = ? AND id = ?`, folder, name, this.#step(), app, id);
    return this.get(app, id)!;
  }

  /** Its owner moved it to Trash: its name is free again. */
  trash(app: string, id: string, now: number) {
    this.#leaves(app, id);
    this.sql.exec(`UPDATE files SET trashed = ? WHERE app = ? AND id = ? AND trashed IS NULL`, now, app, id);
  }

  /** Back from Trash: its folder, deleted or not (#comeBack), and its name, or the next free one. Drafts return as drafts. */
  restore(app: string, id: string): DriveFile | undefined {
    const f = this.get(app, id);
    if (!f) return undefined;
    if (f.trashed === undefined) return f;
    if (f.draft) {
      this.sql.exec(`UPDATE files SET trashed = NULL WHERE app = ? AND id = ?`, app, id);
      return this.get(app, id);
    }
    const folder = this.#comeBack(f.folder);
    const name = freeName(f.name, this.#taken(folder, { app, id }));
    this.sql.exec(`UPDATE files SET trashed = NULL, folder = ?, name = ?, since = ? WHERE app = ? AND id = ?`, folder, name, this.#step(), app, id);
    this.#forgetGone();
    return this.get(app, id);
  }

  /** Gone for good. */
  forget(app: string, id: string) {
    this.sql.exec(`DELETE FROM files WHERE app = ? AND id = ?`, app, id);
    this.sql.exec(`DELETE FROM was_file WHERE app = ? AND id = ?`, app, id);
    this.#forgetGone();
  }

  /** Somebody else's now (hand-over.ts): it leaves this tree, and the address it had here is kept for it (MOVED). */
  handOver(app: string, id: string) {
    this.#leaves(app, id, true);
    this.sql.exec(`DELETE FROM files WHERE app = ? AND id = ?`, app, id);
    this.#forgetGone();
  }

  /** The time of a change of place: now, but later than every one before, so that their order is certain (MOVED). */
  #step(): number {
    const last = (this.sql.exec(`SELECT at FROM last_step`).toArray()[0]?.at as number | undefined) ?? 0;
    const at = Math.max(Date.now(), last + 1);
    this.sql.exec(`INSERT OR REPLACE INTO last_step (one, at) VALUES (1, ?)`, at);
    return at;
  }

  /** Since when each folder of a folder's path is where it is, from the top. */
  #folderSince(id: string): number[] {
    const out: number[] = [];
    const seen = new Set<string>();
    for (let at = id; at !== ROOT && !seen.has(at); ) {
      seen.add(at);
      const r = this.sql.exec(`SELECT parent, since FROM folders WHERE id = ?`, at).toArray()[0];
      if (!r) break;
      out.unshift((r.since as number | null) ?? 0);
      at = r.parent as string;
    }
    return out;
  }
  /** The same of a file's path, its own last. */
  #fileSince(app: string, id: string): number[] {
    const r = this.sql.exec(`SELECT folder, since FROM files WHERE app = ? AND id = ?`, app, id).toArray()[0];
    return r ? [...this.#folderSince(r.folder as string), (r.since as number | null) ?? 0] : [];
  }

  /** The address a file is about to leave. A draft has none. */
  #departure(app: string, id: string): Departure | undefined {
    const path = this.pathOf(app, id);
    return path && { path: path.join("/").toLowerCase(), since: JSON.stringify(this.#fileSince(app, id)), at: this.#step(), app, id };
  }
  /** Remembers the address a file is about to leave (MOVED). */
  #leaves(app: string, id: string, kept = false) {
    const left = this.#departure(app, id);
    if (!left) return;
    this.sql.exec(`INSERT INTO was_file (path, path_key, since, at, app, id, kept) VALUES (?, ?, ?, ?, ?, ?, ?)`, left.path, key(left.path), left.since, left.at, app, id, kept ? 1 : null);
    this.#keepLast("kept IS NULL AND auto IS NULL", app, id, MOVED);
  }
  /** Remembers an address the app's own naming left (MOVED), while the file is here. */
  leftByApp({ path, since, at, app, id }: Departure) {
    if (!this.get(app, id)) return;
    this.sql.exec(`INSERT INTO was_file (path, path_key, since, at, app, id, auto) VALUES (?, ?, ?, ?, ?, ?, 1)`, path, key(path), since, at, app, id);
    this.#keepLast("auto = 1", app, id, MOVED.byApp);
  }
  /** Of the departures `which` names, a file's last ones and the last of all stay. */
  #keepLast(which: string, app: string, id: string, { perFile, files }: { perFile: number; files: number }) {
    this.sql.exec(`DELETE FROM was_file WHERE ${which} AND app = ?1 AND id = ?2 AND rowid NOT IN (SELECT rowid FROM was_file WHERE ${which} AND app = ?1 AND id = ?2 ORDER BY at DESC LIMIT ?3)`, app, id, perFile);
    this.sql.exec(`DELETE FROM was_file WHERE ${which} AND rowid NOT IN (SELECT rowid FROM was_file WHERE ${which} ORDER BY at DESC LIMIT ?)`, files);
  }

  /** Remembers that a folder's path became another (MOVED), which it is by now. `since`: as it was before. */
  #folderLeft(id: string, was: string[], since: number[]) {
    const [path, became] = [was, this.#folderPath(id)].map((names) => names.join("/").toLowerCase()) as [string, string];
    if (key(path) === key(became)) return;
    const at = this.#step();
    this.sql.exec(`UPDATE folders SET since = ? WHERE id = ?`, at, id);
    this.sql.exec(`INSERT INTO was_folder (path, path_key, since, at, became) VALUES (?, ?, ?, ?, ?)`, path, key(path), JSON.stringify(since), at, became);
    this.sql.exec(`DELETE FROM was_folder WHERE rowid NOT IN (SELECT rowid FROM was_folder ORDER BY at DESC LIMIT ?)`, MOVED.folders);
  }

  /**
   * The files whose address these names were before (as locate reads them, with nothing under it), the last to have it first:
   * those of that very name, then those without its ending; of each, those whose app's naming left it after the others.
   * Whether one has it now, locate says.
   */
  movedFrom(segments: string[]): { app: string; id: string }[] {
    const names = segments.map(key);
    const last = names.at(-1) ?? "";
    const dot = last.lastIndexOf(".");
    const all = [names, ...(dot > 0 ? [[...names.slice(0, -1), last.slice(0, dot)]] : [])].flatMap((at) => [...this.#hadIt(at), ...this.#hadIt(at, true)]);
    return all.filter((f, i) => all.findIndex((x) => x.app === f.app && x.id === f.id) === i).slice(0, MOVED.perPath);
  }
  #had(names: string[], id: string): boolean {
    return [false, true].some((auto) => this.#hadIt(names, auto).some((f) => f.id === id));
  }
  /** `auto`: those whose app's naming left it, and no others. */
  #hadIt(names: string[], auto = false): { app: string; id: string }[] {
    const out = new Map<string, { app: string; id: string }>();
    let steps = MOVED.steps;
    // `after`: the step that led to this path. `before`: when each of its names has to have been there by, to be what lay in
    // the folder of that step, or that folder itself, and nothing that came later (Infinity: no step led here).
    const walk = (names: string[], after: number, before: number[]) => {
      if (out.size >= MOVED.perPath || steps-- <= 0) return;
      const there = (since: number[] | undefined, n = names.length) => (since ? since.length === n && since.every((s, i) => s < before[i]!) : before.every((b) => b === Infinity));
      const rows = (table: "was_file" | "was_folder", path: string[]) =>
        this.sql.exec(`SELECT * FROM ${table} WHERE path_key = ? AND at > ?`, path.join("/"), after).toArray().map((r) => ({ ...r, at: r.at as number, since: r.since ? (JSON.parse(r.since as string) as number[]) : undefined }) as { at: number; since?: number[]; app: string; id: string; became: string; auto?: number | null });
      const files = rows("was_file", names).filter((r) => !!r.auto === auto && there(r.since));
      const folders = names.slice(1).flatMap((_, i) => rows("was_folder", names.slice(0, i + 1)).filter((r) => there(r.since, i + 1)).map((r) => ({ at: r.at, under: i + 1, became: key(r.became).split("/") })));
      for (const r of [...files, ...folders].sort((a, b) => b.at - a.at)) {
        if ("under" in r) walk([...r.became, ...names.slice(r.under)], r.at, [...r.became.map(() => r.at + 1), ...before.slice(r.under).map((b) => Math.min(b, r.at))]);
        else out.set(`${r.app} ${r.id}`, { app: r.app, id: r.id });
      }
      // Where the steps led it still is.
      const here = after > 0 && !auto ? this.#find(names) : undefined;
      if (here && !here.rest.length && key(here.name) === names.at(-1) && there(this.#fileSince(here.app, here.id))) out.set(`${here.app} ${here.id}`, { app: here.app, id: here.id });
    };
    walk(names, 0, names.map(() => Infinity));
    return [...out.values()];
  }

  mkdir(raw: unknown, parent: string, now: number, look: Look = {}): Folder {
    const base = cleanName(raw);
    const [color, icon] = [cleanLook(look.color), cleanLook(look.icon)];
    this.#needFolder(parent);
    this.#needRoom(parent, 1);
    const n = this.sql.exec(`SELECT count(*) AS n FROM folders`).toArray()[0]!.n as number;
    if (n >= DRIVE_LIMITS.folders) throw new DriveError(`You can have at most ${DRIVE_LIMITS.folders} folders here.`, "too-many", 507);
    const id = newId();
    this.sql.exec(`INSERT INTO folders (id, parent, name, created, color, icon, since) VALUES (?, ?, ?, ?, ?, ?, ?)`, id, parent, freeName(base, this.#taken(parent, { id })), now, color, icon, this.#step());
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
      throw this.#nameTaken(to, name, to === f.parent ? "here" : "there");
    }
    const color = look.color === undefined ? (f.color ?? null) : cleanLook(look.color);
    const icon = look.icon === undefined ? (f.icon ?? null) : cleanLook(look.icon);
    const [was, since] = [this.#folderPath(id), this.#folderSince(id)];
    const put = (name: string, parent: string, color: string | null, icon: string | null) => this.sql.exec(`UPDATE folders SET name = ?, parent = ?, color = ?, icon = ? WHERE id = ?`, name, parent, color, icon, id);
    if (name !== f.name || to !== f.parent) {
      // What is in it may come to lie where a file they handed over was: tried out, and asked of each as it is now.
      const before = new Set(this.#onKept().map((k) => k.place));
      put(name, to, color, icon);
      const come = this.#onKept().filter((k) => !before.has(k.place));
      put(f.name, f.parent, f.color ?? null, f.icon ?? null);
      if (come.some((k) => k.exact || !k.file || !this.#had(k.path, k.file.id))) throw new DriveError("Something in it would get the address of a file you handed over. Rename that first.", "name-taken", 409);
    }
    put(name, to, color, icon);
    this.#folderLeft(id, was, since);
    return this.#folder(id)!;
  }

  /** Deletes a folder, with `all` the folders in it too. Refused while a file is in one (no file goes with a folder), or without `all` a folder. */
  rmdir(id: string, all = false) {
    if (!this.#folder(id)) throw new DriveError("That folder is gone.", "no-folder", 404);
    const going = [id];
    for (const at of going) going.push(...this.sql.exec(`SELECT id FROM folders WHERE parent = ?`, at).toArray().map((r) => r.id as string));
    const files = going.some((at) => this.sql.exec(`SELECT 1 FROM files WHERE folder = ? AND trashed IS NULL AND draft IS NULL LIMIT 1`, at).toArray().length);
    if (files || (!all && going.length > 1)) throw new DriveError("Only an empty folder can be deleted. Move what's in it out first.", "not-empty", 409);
    const went = this.#step();
    for (const at of going) {
      this.sql.exec(`INSERT OR REPLACE INTO gone_folders (id, parent, name, created, color, icon, went) SELECT id, parent, name, created, color, icon, ? FROM folders WHERE id = ?`, went, at);
      this.sql.exec(`DELETE FROM folders WHERE id = ?`, at);
    }
    this.#forgetGone();
    // No more of them than of folders: the first deleted go first, and files of those come back at the top.
    let n = 0;
    const over = this.sql.exec(`SELECT went, count(*) AS n FROM gone_folders GROUP BY went ORDER BY went DESC`).toArray().find((r) => (n += r.n as number) > DRIVE_LIMITS.folders);
    if (!over) return;
    this.sql.exec(`DELETE FROM gone_folders WHERE went <= ?`, over.went);
    this.#forgetGone();
  }

  /** The deleted folders, those in each that went together with it (`inside`), and which have a file in Trash in them or below (`full`). */
  #goneFolders() {
    const gone = new Map((this.sql.exec(`SELECT * FROM gone_folders ORDER BY created`).toArray() as unknown as Gone[]).map((g) => [g.id, g]));
    const inside = new Map<string, Gone[]>();
    for (const g of gone.values()) if (gone.get(g.parent)?.went === g.went) inside.set(g.parent, [...(inside.get(g.parent) ?? []), g]);
    const full = new Set<string>();
    if (gone.size) {
      for (const r of this.sql.exec(`SELECT DISTINCT folder FROM files WHERE folder IN (SELECT id FROM gone_folders) AND trashed IS NOT NULL`).toArray()) {
        for (let g = gone.get(r.folder as string); g && !full.has(g.id); g = gone.get(g.parent)) full.add(g.id);
      }
    }
    return { gone, inside, full };
  }

  /** Forgets the deleted folders that no file in Trash can bring back any more. */
  #forgetGone() {
    const { gone, inside, full } = this.#goneFolders();
    const kept = new Set(full);
    for (const id of kept) for (const g of inside.get(id) ?? []) kept.add(g.id);
    for (const id of gone.keys()) if (!kept.has(id)) this.sql.exec(`DELETE FROM gone_folders WHERE id = ?`, id);
  }

  /**
   * The folder a file in Trash goes back to. A deleted one comes back, with the deleted ones above it: a folder does when
   * something in it does, and one with nothing in it with its parent, if they went together. Each keeps its id, so the next
   * file finds it wherever it is by then; a name taken meanwhile becomes the next free one. The top, where the
   * folder isn't known any more or there is no room for it.
   */
  #comeBack(id: string): string {
    const { gone, inside, full } = this.#goneFolders();
    const back: Gone[] = [];
    for (let g = gone.get(id); g; g = gone.get(g.parent)) back.unshift(g);
    if (!back.length) return this.#folder(id) ? id : ROOT;
    for (const f of back) back.push(...(inside.get(f.id) ?? []).filter((g) => !full.has(g.id)));
    const top = this.#folder(back[0]!.parent) ? back[0]!.parent : ROOT;
    const depth = new Map([[top, this.#depth(top)]]);
    for (const g of back) depth.set(g.id, (depth.get(g.parent) ?? depth.get(top)!) + 1);
    const n = this.sql.exec(`SELECT count(*) AS n FROM folders`).toArray()[0]!.n as number;
    if (n + back.length > DRIVE_LIMITS.folders || Math.max(...depth.values()) > DRIVE_LIMITS.depth) return ROOT;
    for (const g of back) {
      const parent = g === back[0] ? top : g.parent;
      this.sql.exec(`INSERT INTO folders (id, parent, name, created, color, icon, since) VALUES (?, ?, ?, ?, ?, ?, ?)`, g.id, parent, freeName(g.name, this.#taken(parent, { id: g.id })), g.created, g.color, g.icon, this.#step());
      this.sql.exec(`DELETE FROM gone_folders WHERE id = ?`, g.id);
    }
    return id;
  }

  /** A file's path from the top: its folders' names, then its name. Undefined when it isn't here, is a draft, or is in Trash. */
  pathOf(app: string, id: string): string[] | undefined {
    const f = this.get(app, id);
    if (!f || f.trashed !== undefined || f.draft) return undefined;
    return [...this.#folderPath(f.folder), f.name];
  }

  /**
   * The file a URL path reaches, and what is under it: folders' names lead to the first segment that names a file
   * (as it is, or without its extension), and the segments after it are a path inside that file ("…/plan/mcp",
   * "…/plan.git/info/refs"). Files and folders share a folder's names, so there is one answer. Undefined when the
   * path names no file before it ends, or a folder at its end, or one they handed over.
   */
  locate(segments: string[]): { app: string; id: string; name: string; at: number; rest: string[] } | undefined {
    // Under an address that is kept only what has that very name (it was there before) is reached. Every name is asked, also
    // past a folder that is gone: a file called as that folder would else be reached by all that was under it.
    let folder: string | undefined = ROOT;
    for (let i = 0; i < segments.length; i++) {
      const kind = this.#kept(key(segments.slice(0, i + 1).join("/")));
      const name = key(segments[i]!);
      if (kind === "exact" || (kind === "ending" && (folder === undefined || !this.#inFolder(folder).has(name)))) return undefined;
      folder = folder === undefined ? undefined : (this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray().find((x) => key(x.name as string) === name)?.id as string | undefined);
    }
    return this.#find(segments);
  }
  #find(segments: string[]): { app: string; id: string; name: string; at: number; rest: string[] } | undefined {
    let folder = ROOT;
    next: for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const dot = seg.lastIndexOf(".");
      const folders = this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray();
      let here: Record<string, unknown>[] | undefined;
      for (const by of READ_BY) {
        const find = (rows: Record<string, unknown>[], name: string) => rows.find((x) => by(x.name as string) === by(name));
        const sub = find(folders, seg);
        if (sub) {
          folder = sub.id as string;
          continue next;
        }
        here ??= this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL AND draft IS NULL`, folder).toArray();
        const r = find(here, seg) ?? (dot > 0 ? find(here, seg.slice(0, dot)) : undefined);
        if (r) return { app: r.app as string, id: r.id as string, name: r.name as string, at: i, rest: segments.slice(i + 1) };
      }
      return undefined;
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
export async function fileAt(exports: CloudExports, handle: string, segments: string[]): Promise<FileAt | undefined> {
  const owner = await exports.Directory.getByName("all").userOf(handle, true);
  const hit = owner ? await exports.Drive.getByName(owner).locate(segments) : null;
  const ref = hit ? parseLiveWorkerId(hit.id) : undefined;
  return owner && hit && ref ? { owner, hit, ref } : undefined;
}

/**
 * The file an address names, with nothing under it: its URL, its path or its names as somebody typed them
 * (typedSegments). Undefined when it names none. Whoever asks must still be allowed to open it, and to hear its name: the
 * caller checks.
 */
export async function fileAtAddress(exports: CloudExports, address: string): Promise<FileAt | undefined> {
  const at = partsOf(address);
  const found = at && (await fileAt(exports, at.handle, at.names));
  return found?.hit.rest.length ? undefined : found;
}
function partsOf(address: string): { handle: string; names: string[] } | undefined {
  const segments = typedSegments(address);
  if (!segments || segments.length < 2 || segments.length > 66) return undefined;
  try {
    return { handle: cleanHandle(segments[0]), names: segments.slice(1) };
  } catch {
    return undefined;
  }
}

/**
 * The files an address may lead a person to. It is the first of them that they have a role in, which the caller looks up
 * for each: only that chooses, as nobody knows here which they may hear of. A file that is there now under the whole
 * address comes alone (MOVED). Else those that had it before they were renamed, moved or handed over, the last first.
 * `under`: what follows a file's address may be a page of its app, as a program finds it there
 * ("…/TraceHub/t/ada/plans/1f", atAddress), which each says as `page` ("/t/ada/plans/1f"). Then come those that had a
 * longer start of the address than the file there now, the longest first, and that file after them: "…/plan/notes" is where
 * notes was, before it is a page of the file that took the name of its folder. Only for a person who opens it, in Alto or
 * with its command line: an agent's token and git name an address for the file that is there now.
 */
export async function filesToOpenAt(exports: CloudExports, address: string, under: boolean): Promise<{ app: string; id: string; ref: LiveWorkerRef; page?: string }[]> {
  const at = partsOf(address);
  const owner = at ? await exports.Directory.getByName("all").userOf(at.handle, true) : null;
  if (!at || !owner) return [];
  const drive = exports.Drive.getByName(owner);
  const opening = (file: { app: string; id: string }, rest: string[]) => {
    const ref = parseLiveWorkerId(file.id);
    return ref ? [{ app: file.app, id: file.id, ref, ...(rest.length && { page: `/${rest.map(encodeURIComponent).join("/")}` }) }] : [];
  };
  const now = await drive.locate(at.names);
  // The starts longer than the one of the file there now, the longest first.
  const ends = Array.from({ length: Math.min(now?.rest.length ?? at.names.length, under ? 1 + MOVED.under : 1) }, (_, i) => at.names.length - i);
  const were: { app: string; id: string }[][] = await Promise.all(ends.map((end) => drive.movedFrom(at.names.slice(0, end))));
  return [...were.flatMap((files, i) => files.flatMap((file) => opening(file, at.names.slice(ends[i])))), ...(now && (under || !now.rest.length) ? opening(now, now.rest) : [])];
}
