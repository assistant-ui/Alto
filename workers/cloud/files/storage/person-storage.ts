// How much one person keeps in Alto's cloud, and the most they may: STORAGE.bytes for free, with no limit for the team.
//
// What counts: every file they own, in Trash too, with its attachments, whoever wrote them (a guest or an agent in it
// too). A file others share with them counts for its owner alone. The builds they upload count apart (`builds`), with a
// limit of the same size: a person can't delete those one by one. Those are the versions they publish, and builds of apps
// with a backend, which the shell uploads when they run one the cloud lacks (workers/dashboard/src/apps/install/cloud-bundles.ts ensureUploaded).
//
// Each file is the truth of its own size (its attachments' totals, blobs.ts, and its database as last measured) and
// tells it whole, never as a change, so nothing adds up wrong: a word that was lost is made good by the next one. The
// person's Workspace keeps one row per file and their sum, in one turn, so two uploads at once can't both take the last
// of the room. An attachment is asked for before its bytes go: exact. A database is measured on a wake's first write and
// every 25th after: a little late. A count over every file they have (Workspace.countStorage) puts in the files from
// before this, and takes out rows whose file is gone: once at the start, and every RECOUNT_MS after.
//
// Over the limit nothing is deleted or closed: reading, deleting and downloading work as ever, and a database under
// STORAGE.smallBytes still grows (runtime.ts __altoFull), so small documents can still be edited.
const GB = 1024 ** 3;

export const STORAGE = {
  /** One person's files; and, apart, their builds. */
  bytes: 2 * GB,
  /** A file's database may always grow to this, whatever its owner has used. */
  smallBytes: 1024 * 1024,
  /** More than this added by one person in a day (UTC) is an error line, for whoever runs the cloud. */
  dayBytes: 1 * GB,
  /** The same for someone on the team. */
  teamDayBytes: 5 * GB,
  /** The same for everyone's together, in 24 hours. */
  allDayBytes: 10 * GB,
} as const;

/** How long a count over all of a person's files stands before the next. */
export const RECOUNT_MS = 30 * 86_400_000;

export type StorageKind = "files" | "builds";

/** What a person uses, in bytes, and the most they may (null: no limit). */
export interface StorageUse {
  used: number;
  limit: number | null;
}

/** A file's row: by the DID its data is kept under, as everything of it. */
export const fileKey = (f: { app: string; className: string; name: string }) => `${f.app}\n${f.className}\n${f.name}`;

/** "1.98 GB", "512 MB": closer than blobs.ts gb, since the limit is small. */
export function amount(bytes: number): string {
  if (bytes < GB) return `${Math.round(bytes / 1024 ** 2)} MB`;
  return `${Math.round((bytes / GB) * 100) / 100} GB`;
}

/** What the person themselves reads when nothing more fits, where no app does: a copy they asked Alto for, and their notice. */
export function ownerFull(u: StorageUse): string {
  return `${u.used < (u.limit ?? 0) ? "This doesn't fit in your Alto storage" : "Your Alto storage is full"}: ${amount(u.used)} of ${amount(u.limit ?? 0)} used. Deleting files, and then emptying Trash, makes room.`;
}
/** What a file's app is told, which a guest or an agent may read: never how much its owner keeps, which is of their other files too. */
export const OWNER_FULL = "The Alto storage of this file's owner is full. It takes nothing new until they delete files and empty Trash.";

/**
 * What Alto itself says to whoever's write was refused, whatever the app made of it: `what` was full, the file's owner's
 * storage or the file. `own`: they are its owner.
 */
export const refusedText = (what: "owner" | "file", own: boolean): string =>
  what === "file"
    ? "That wasn't saved: this file is full. Remove something from it first."
    : own
      ? "That wasn't saved: your Alto storage is full. Deleting files, and then emptying Trash, makes room."
      : "That wasn't saved: the Alto storage of this file's owner is full.";

/** The same where the person makes a file or sends a build: an app may do it for them (alto.liveWorkers.create()), and reads the answer. The terms ("Price") say what makes room for each. */
export const YOURS_FULL = "Your Alto storage is full. Deleting files, and then emptying Trash, makes room.";
export const BUILDS_FULL = `This build doesn't fit in the ${amount(STORAGE.bytes)} Alto keeps of the builds you send. Write to contact@assistant-ui.com for more room.`;

interface Kv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): unknown;
  list<T>(options: { prefix: string }): Iterable<[string, T]>;
}
type Row = { bytes: number; at: number };
type Day = { day: number; from: number; told?: true };

/** The rows and sums in a Workspace's storage. Nothing here awaits: each call is one turn. */
export class PersonStorage {
  constructor(private readonly kv: Kv) {}

  total(kind: StorageKind): number {
    return this.kv.get<number>(`stored-total:${kind}`) ?? 0;
  }
  has(kind: StorageKind, key: string): number {
    return this.kv.get<Row>(`stored:${kind}:${key}`)?.bytes ?? 0;
  }
  /** Writes what `key` holds now. `known`: it held that already, and only the count didn't know: nothing was added today. */
  set(kind: StorageKind, key: string, bytes: number, now: number, known = false): void {
    const was = this.has(kind, key);
    this.#day(now);
    if (bytes > 0) this.kv.put(`stored:${kind}:${key}`, { bytes, at: now } satisfies Row);
    else this.kv.delete(`stored:${kind}:${key}`);
    if (bytes === was) return;
    this.kv.put(`stored-total:${kind}`, Math.max(0, this.total(kind) + bytes - was));
    if (known) this.kv.put("stored-day", { ...this.#day(now), from: this.#day(now).from + bytes - was });
  }
  #all(): number {
    return this.total("files") + this.total("builds");
  }
  #day(now: number): Day {
    const day = Math.floor(now / 86_400_000);
    const had = this.kv.get<Day>("stored-day");
    if (had?.day === day) return had;
    const next = { day, from: this.#all() };
    this.kv.put("stored-day", next);
    return next;
  }
  /** What was added today, once, when it is more than `most`; else undefined. */
  grewPast(most: number, now: number): number | undefined {
    const d = this.#day(now);
    const grew = this.#all() - d.from;
    if (d.told || grew <= most) return undefined;
    this.kv.put("stored-day", { ...d, told: true } satisfies Day);
    return grew;
  }
  /** The apps with a file's row. */
  apps(): string[] {
    return [...new Set([...this.kv.list<Row>({ prefix: "stored:files:" })].map(([k]) => k.slice("stored:files:".length).split("\n")[0]!))];
  }
  /** Drops `app`'s rows whose file isn't among `kept`, but for one written since `since`: it may be newer than that list. */
  keepOnly(app: string, kept: ReadonlySet<string>, since: number, now: number): void {
    for (const [k, row] of this.kv.list<Row>({ prefix: `stored:files:${app}\n` })) {
      const key = k.slice("stored:files:".length);
      if (row.at < since && !kept.has(key)) this.set("files", key, 0, now, true);
    }
  }
  /** The sums, made again from the rows. */
  sum(): void {
    for (const kind of ["files", "builds"] as const) {
      this.kv.put(`stored-total:${kind}`, [...this.kv.list<Row>({ prefix: `stored:${kind}:` })].reduce((n, [, r]) => n + r.bytes, 0));
    }
  }
}

/** Everyone's use, for the hourly line and its alarm: a row per person in the Directory, as their Workspace told it. */
export class AllStorage {
  constructor(private readonly sql: { exec(query: string, ...params: unknown[]): { toArray(): Record<string, unknown>[] } }, private readonly kv: Kv) {
    sql.exec(`CREATE TABLE IF NOT EXISTS stored (user TEXT PRIMARY KEY, files INTEGER NOT NULL, builds INTEGER NOT NULL, team INTEGER NOT NULL)`);
  }
  note(user: string, files: number, builds: number, team: boolean): void {
    // Someone's first: what they had before anyone counted isn't growth.
    if (!this.sql.exec(`SELECT 1 FROM stored WHERE user = ?`, user).toArray().length) this.kv.put("stored-before", (this.kv.get<number>("stored-before") ?? 0) + files + builds);
    this.sql.exec(`INSERT INTO stored (user, files, builds, team) VALUES (?, ?, ?, ?) ON CONFLICT (user) DO UPDATE SET files = excluded.files, builds = excluded.builds, team = excluded.team`, user, files, builds, team ? 1 : 0);
  }
  forget(user: string): void {
    this.sql.exec(`DELETE FROM stored WHERE user = ?`, user);
  }
  /** People nobody counted yet. */
  uncounted(limit: number): string[] {
    return this.sql.exec(`SELECT user FROM handles WHERE user NOT IN (SELECT user FROM stored) ORDER BY user LIMIT ?`, limit).toArray().map((r) => r.user as string);
  }
  /** This hour's numbers. `grew`: in the last 24 hours, or since the first of them; `fast`: that is over STORAGE.allDayBytes, said once in 24 hours. */
  hour(now: number): { people: number; files: number; builds: number; most: number; over: number; grew: number; fast: boolean } {
    const r = this.sql.exec(`SELECT count(*) AS people, coalesce(sum(files), 0) AS files, coalesce(sum(builds), 0) AS builds, coalesce(max(files) FILTER (WHERE team = 0), 0) AS most, count(*) FILTER (WHERE team = 0 AND files >= ?) AS over FROM stored`, STORAGE.bytes).toArray()[0]! as Record<"people" | "files" | "builds" | "most" | "over", number>;
    const all = r.files + r.builds - (this.kv.get<number>("stored-before") ?? 0);
    const hours = (this.kv.get<{ at: number; all: number }[]>("stored-hours") ?? []).filter((h) => h.at > now - 24.5 * 3600_000);
    const grew = hours.length ? all - Math.min(...hours.map((h) => h.all)) : 0;
    this.kv.put("stored-hours", [...hours, { at: now, all }]);
    const fast = grew > STORAGE.allDayBytes && now - (this.kv.get<number>("stored-fast") ?? 0) > 86_400_000;
    if (fast) this.kv.put("stored-fast", now);
    return { ...r, grew, fast };
  }
}
