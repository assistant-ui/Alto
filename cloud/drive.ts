// A person's file tree on this host (docs/backend.md, "Files and folders"): their folders, and the name and
// folder of each file they own. The AppStore of each app stays the truth for which files exist, who holds a
// role in them and what is in Trash; this only places and names them. One Drive per person (worker.ts).
//
// Names work like a filesystem's: unique within a folder by name alone (no extension, no type; case doesn't
// count), and files and folders share that namespace, since a path names either. Making a file never fails on
// its name: it takes the first free one of "Draw", "Draw (2)", "Draw (3)", … Renaming or moving onto a taken
// name is refused (409 name-taken). A file in Trash holds no name; restoring it takes its name back, or the
// next free one, in its folder, or at the top when its folder is gone.
//
// Pure over a Durable Object's SQL, so the unit tests run it on node:sqlite.

export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/** The top of the tree. */
export const ROOT = "";

export const DRIVE_LIMITS = {
  folders: 1000,
  name: 120,
};

export interface Folder {
  id: string;
  name: string;
  /** ROOT ("") at the top. */
  parent: string;
}

export interface DriveFile {
  /** The LiveWorker's id ("cloud-Board-<key>"). */
  id: string;
  /** Its app's DID. */
  app: string;
  name: string;
  /** ROOT ("") at the top. */
  folder: string;
  /** Someone gave it this name (a rename); until then the app may name it (appos.setTitle). */
  named?: true;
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

/** A name as a person may give it: one line, no "/", at most 120 characters. Throws DriveError bad-name. */
export function cleanName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!name) throw new DriveError("Give it a name.", "bad-name");
  if (name.length > DRIVE_LIMITS.name) throw new DriveError(`Names are at most ${DRIVE_LIMITS.name} characters.`, "bad-name");
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f\u007f]/.test(name)) throw new DriveError('Names can\'t have "/" or "\\" in them.', "bad-name");
  if (name === "." || name === "..") throw new DriveError(`"${name}" isn't a name.`, "bad-name");
  return name;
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
export function freeName(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(key(base))) return base;
  const stem = base.replace(/ \(\d+\)$/, "") || base;
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const name = stem.slice(0, DRIVE_LIMITS.name - suffix.length).trimEnd() + suffix;
    if (!taken.has(key(name))) return name;
  }
}

const newId = () => {
  const b = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_");
};

/** One existing file the migration names: its app, id, the name to start from and when it was made. */
export interface Unnamed {
  id: string;
  app: string;
  base: string;
  /** Older first keeps the plain name. */
  order: number;
  trashed?: number;
}

export interface Assignment {
  id: string;
  app: string;
  /** The name it would have had without the rule (its base). */
  from: string;
  name: string;
  trashed?: true;
}

export class Tree {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS folders (id TEXT PRIMARY KEY, parent TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS files (app TEXT NOT NULL, id TEXT NOT NULL, folder TEXT NOT NULL, name TEXT NOT NULL, named INTEGER, trashed INTEGER, created INTEGER NOT NULL, PRIMARY KEY (app, id))`,
    );
  }

  list(): { folders: Folder[]; files: DriveFile[] } {
    const folders = this.sql
      .exec(`SELECT id, parent, name FROM folders ORDER BY created`)
      .toArray()
      .map((r) => ({ id: r.id as string, name: r.name as string, parent: r.parent as string }));
    const files = this.sql
      .exec(`SELECT app, id, folder, name, named, trashed FROM files ORDER BY created`)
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
      ...(typeof r.trashed === "number" ? { trashed: r.trashed } : {}),
    };
  }

  get(app: string, id: string): DriveFile | undefined {
    const r = this.sql.exec(`SELECT app, id, folder, name, named, trashed FROM files WHERE app = ? AND id = ?`, app, id).toArray()[0];
    return r && this.#file(r);
  }

  #folder(id: string): Folder | undefined {
    const r = this.sql.exec(`SELECT id, parent, name FROM folders WHERE id = ?`, id).toArray()[0];
    return r && { id: r.id as string, name: r.name as string, parent: r.parent as string };
  }

  /** The names in a folder, lowercased: its folders and the files in it that aren't in Trash, but `except` (app, id or folder id). */
  #taken(folder: string, except?: { app?: string; id: string }): Set<string> {
    const out = new Set<string>();
    for (const r of this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray()) {
      if (!(except && !except.app && except.id === r.id)) out.add(key(r.name as string));
    }
    for (const r of this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL`, folder).toArray()) {
      if (!(except?.app && except.app === r.app && except.id === r.id)) out.add(key(r.name as string));
    }
    return out;
  }

  #needFolder(folder: string) {
    if (folder !== ROOT && !this.#folder(folder)) throw new DriveError("That folder is gone.", "no-folder", 404);
  }

  #needFile(app: string, id: string): DriveFile {
    const f = this.get(app, id);
    if (!f || f.trashed !== undefined) throw new DriveError("That file isn't in your files here.", "no-file", 404);
    return f;
  }

  /** A new file: the first free name from `base` at the top (or in `folder`). The same file again keeps its name. */
  add(app: string, id: string, base: string, now: number, folder = ROOT): DriveFile {
    const had = this.get(app, id);
    if (had) return had;
    if (folder !== ROOT && !this.#folder(folder)) folder = ROOT;
    const name = freeName(baseName(base), this.#taken(folder));
    this.sql.exec(`INSERT INTO files (app, id, folder, name, created) VALUES (?, ?, ?, ?, ?)`, app, id, folder, name, now);
    return this.get(app, id)!;
  }

  /**
   * Renames a file. A person's name (`auto` false) is refused on a taken name and sticks; an app's
   * (appos.setTitle, `auto`) takes the next free one, and only while nobody renamed the file.
   */
  rename(app: string, id: string, raw: unknown, { auto = false }: { auto?: boolean } = {}): DriveFile {
    const f = this.#needFile(app, id);
    if (auto && f.named) return f;
    const wanted = cleanName(raw);
    if (wanted === f.name) {
      if (!auto && !f.named) this.sql.exec(`UPDATE files SET named = 1 WHERE app = ? AND id = ?`, app, id);
      return this.get(app, id)!;
    }
    const taken = this.#taken(f.folder, { app, id });
    if (!auto && taken.has(key(wanted))) throw new DriveError(`There's already "${wanted}" here.`, "name-taken", 409);
    const name = auto ? freeName(wanted, taken) : wanted;
    this.sql.exec(`UPDATE files SET name = ?, named = ? WHERE app = ? AND id = ?`, name, auto ? null : 1, app, id);
    return this.get(app, id)!;
  }

  /** Moves a file into a folder (ROOT: the top). Refused when its name is taken there. */
  move(app: string, id: string, folder: string): DriveFile {
    const f = this.#needFile(app, id);
    this.#needFolder(folder);
    if (f.folder === folder) return f;
    if (this.#taken(folder).has(key(f.name))) throw new DriveError(`There's already "${f.name}" there.`, "name-taken", 409);
    this.sql.exec(`UPDATE files SET folder = ? WHERE app = ? AND id = ?`, folder, app, id);
    return this.get(app, id)!;
  }

  /** Its owner moved it to Trash: its name is free again. */
  trash(app: string, id: string, now: number) {
    this.sql.exec(`UPDATE files SET trashed = ? WHERE app = ? AND id = ? AND trashed IS NULL`, now, app, id);
  }

  /** Back from Trash: its folder (the top when that's gone) and its name, or the next free one. */
  restore(app: string, id: string): DriveFile | undefined {
    const f = this.get(app, id);
    if (!f) return undefined;
    if (f.trashed === undefined) return f;
    const folder = f.folder === ROOT || this.#folder(f.folder) ? f.folder : ROOT;
    const name = freeName(f.name, this.#taken(folder));
    this.sql.exec(`UPDATE files SET trashed = NULL, folder = ?, name = ? WHERE app = ? AND id = ?`, folder, name, app, id);
    return this.get(app, id);
  }

  /** Gone for good. */
  forget(app: string, id: string) {
    this.sql.exec(`DELETE FROM files WHERE app = ? AND id = ?`, app, id);
  }

  mkdir(raw: unknown, parent: string, now: number): Folder {
    const base = cleanName(raw);
    this.#needFolder(parent);
    const n = this.sql.exec(`SELECT count(*) AS n FROM folders`).toArray()[0]!.n as number;
    if (n >= DRIVE_LIMITS.folders) throw new DriveError(`You can have at most ${DRIVE_LIMITS.folders} folders here.`, "too-many", 429);
    const id = newId();
    this.sql.exec(`INSERT INTO folders (id, parent, name, created) VALUES (?, ?, ?, ?)`, id, parent, freeName(base, this.#taken(parent)), now);
    return this.#folder(id)!;
  }

  /** Renames a folder and/or moves it under another (never under itself). Refused on a taken name there. */
  updateFolder(id: string, { name: raw, parent }: { name?: unknown; parent?: string }): Folder {
    const f = this.#folder(id);
    if (!f) throw new DriveError("That folder is gone.", "no-folder", 404);
    const name = raw === undefined ? f.name : cleanName(raw);
    const to = parent ?? f.parent;
    this.#needFolder(to);
    for (let at = to; at !== ROOT; at = this.#folder(at)!.parent) {
      if (at === id) throw new DriveError("A folder can't go inside itself.", "bad-move", 400);
    }
    if ((name !== f.name || to !== f.parent) && this.#taken(to, { id }).has(key(name))) {
      throw new DriveError(`There's already "${name}" ${to === f.parent ? "here" : "there"}.`, "name-taken", 409);
    }
    this.sql.exec(`UPDATE folders SET name = ?, parent = ? WHERE id = ?`, name, to, id);
    return this.#folder(id)!;
  }

  /** Deletes an empty folder. One with files or folders in it is refused: move them out first (no file goes with a folder). */
  rmdir(id: string) {
    if (!this.#folder(id)) throw new DriveError("That folder is gone.", "no-folder", 404);
    const inside =
      (this.sql.exec(`SELECT count(*) AS n FROM folders WHERE parent = ?`, id).toArray()[0]!.n as number) +
      (this.sql.exec(`SELECT count(*) AS n FROM files WHERE folder = ? AND trashed IS NULL`, id).toArray()[0]!.n as number);
    if (inside) throw new DriveError("Only an empty folder can be deleted. Move what's in it out first.", "not-empty", 409);
    // Files in Trash that were in it go back to the top when restored.
    this.sql.exec(`DELETE FROM folders WHERE id = ?`, id);
  }

  /** A file's path from the top: its folders' names, then its name. Undefined when it isn't here or is in Trash. */
  pathOf(app: string, id: string): string[] | undefined {
    const f = this.get(app, id);
    if (!f || f.trashed !== undefined) return undefined;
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
   * The file a path names (folders' names, then the file's; case doesn't count), or undefined. A last segment
   * that names nothing is tried again without its extension: the extension is only for show, so ".../plan" and
   * ".../plan.board" are the same file.
   */
  resolve(segments: string[]): { app: string; id: string } | undefined {
    if (segments.length === 0) return undefined;
    // Compared here, not in SQL: SQLite's lower() only knows ASCII.
    let folder = ROOT;
    for (const name of segments.slice(0, -1)) {
      const r = this.sql.exec(`SELECT id, name FROM folders WHERE parent = ?`, folder).toArray().find((x) => key(x.name as string) === key(name));
      if (!r) return undefined;
      folder = r.id as string;
    }
    const last = segments[segments.length - 1]!;
    const here = this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL`, folder).toArray();
    const find = (name: string) => here.find((x) => key(x.name as string) === key(name));
    const dot = last.lastIndexOf(".");
    const r = find(last) ?? (dot > 0 ? find(last.slice(0, dot)) : undefined);
    return r && { app: r.app as string, id: r.id as string };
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
      const here = this.sql.exec(`SELECT app, id, name FROM files WHERE folder = ? AND trashed IS NULL`, folder).toArray();
      const find = (name: string) => here.find((x) => key(x.name as string) === key(name));
      const dot = seg.lastIndexOf(".");
      const r = find(seg) ?? (dot > 0 ? find(seg.slice(0, dot)) : undefined);
      if (!r) return undefined;
      return { app: r.app as string, id: r.id as string, name: r.name as string, at: i, rest: segments.slice(i + 1) };
    }
    return undefined;
  }

  /**
   * The names the migration gives files this Drive doesn't know yet, at the top: the oldest of each name keeps
   * it, the rest take " (2)", " (3)", … after the names already here. Files in Trash keep their base (Trash
   * holds no names; restoring dedupes). Nothing is written unless `write`.
   */
  migrate(files: Unnamed[], now: number, write: boolean): Assignment[] {
    const taken = this.#taken(ROOT);
    const out: Assignment[] = [];
    const todo = files.filter((f) => !this.get(f.app, f.id)).sort((a, b) => a.order - b.order);
    for (const f of todo) {
      const base = baseName(f.base);
      const name = f.trashed !== undefined ? base : freeName(base, taken);
      if (f.trashed === undefined) taken.add(key(name));
      out.push({ id: f.id, app: f.app, from: base, name, ...(f.trashed !== undefined ? { trashed: true as const } : {}) });
      if (write) {
        this.sql.exec(`INSERT INTO files (app, id, folder, name, trashed, created) VALUES (?, ?, ?, ?, ?, ?)`, f.app, f.id, ROOT, name, f.trashed ?? null, now);
      }
    }
    return out;
  }
}
