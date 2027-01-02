// AppStore: the Durable Object that keeps the cloud's apps (one per DID): bundle records and code, each app's files,
// its feed poll, server secrets, uploads in parts, the App Store feed and the catalog cache.
import { appRunner, keptDid } from "../../identity/did/did-alias";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import type { UpdateEntry } from "../../../../packages/app-bundle/src/swbn/updates";
import { releaseLess } from "../deployment/deploy";
import { People, type AppPerson } from "../../identity/accounts/people";
import { allowNetwork, forgetNetwork, knowsNetwork, unallowedHosts } from "../../runtime/network/server-network";
import { type InstanceTarget } from "../../routing";
import { liveWorkerId, parseLiveWorkerId, purgeAt, trashExpired, type GrantRole, type Role } from "../../../../packages/protocol/src/live-workers";
import { loggedAlarm } from "../../alarm-error";
import { openKey, sealKey, tallySealed, type Sealed, type SealedPlace, type SealedTally } from "../../ai-keys";
import { SecretsError, verifySecrets } from "../deployment/secrets";
import { feedFailure, listedKey, logFeedFailure, readFeeds } from "./bundles";
import { type Env, LIMITS } from "../../platform/config";
import type { KeptClient } from "../../identity/oauth/sign-in";
import { didFetcher } from "../../identity/did/documents";
import { log } from "../../platform/log";
import { AppBuilds } from "./app-builds";

/** How often an app's store reads its feeds while it has LiveWorkers. */
const FEED_POLL_MS = 60_000;

/** Polls a LiveWorker whose check failed is asked again on, for one feed build. */
const FEED_RETRIES = 30;
/** How many of a shared file's people a listing names, its owner among them (filePeopleOf). */
const LISTED_PEOPLE = 20;

/** When a file that couldn't be deleted for good is tried again. */
const PURGE_RETRY_MS = 3600_000;

/** What an OAuth client's row starts with (AppStore #oauthKey). */
const OAUTH_CLIENT = "oauth-client:";

/** The "secrets" row. Rows stored plain before Dec 13 were all sealed that day (none left by a count of every store). */
interface StoredSecrets {
  rev: number;
  iat: number;
  sealed: Sealed;
}

/** What an app's store has of one person (AppStore.about). */
export interface StoreAbout {
  dids: string[];
  files: number;
  owned: { className: string; name: string; people: number; openWeb?: true; size?: number; deleted?: number }[];
  shared: { className: string; name: string }[];
  /** Files they are taking over, or did just now (setComing): each says itself whose it is. */
  coming: { className: string; name: string }[];
  known: boolean;
}

export class AppStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS bundles (hash TEXT PRIMARY KEY, record TEXT)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS chunks (hash TEXT, kind TEXT, idx INTEGER, data BLOB, PRIMARY KEY (hash, kind, idx))`);
    // Each LiveWorker's owner. The table keeps its old name: it holds stored data.
    sql.exec(`CREATE TABLE IF NOT EXISTS rooms (class TEXT, name TEXT, owner TEXT, PRIMARY KEY (class, name))`);
    // Who else holds a role in each LiveWorker, for alto.liveWorkers.list().
    sql.exec(`CREATE TABLE IF NOT EXISTS grants (class TEXT, name TEXT, user TEXT, role TEXT, PRIMARY KEY (class, name, user))`);
    sql.exec(`CREATE INDEX IF NOT EXISTS grants_user ON grants (user)`);
    // Each user's home file of this app.
    sql.exec(`CREATE TABLE IF NOT EXISTS homes (owner TEXT PRIMARY KEY, class TEXT, name TEXT)`);
    // Who accepted an invite from whom (acceptInvite): what makes a later share between them instant.
    sql.exec(`CREATE TABLE IF NOT EXISTS accepted (owner TEXT, user TEXT, PRIMARY KEY (owner, user))`);
    // Who is about to have a LiveWorker (hand-over.ts), until its row says so or nothing came of it.
    sql.exec(`CREATE TABLE IF NOT EXISTS coming (class TEXT, name TEXT, user TEXT, PRIMARY KEY (class, name))`);
    // Trash: when the owner deleted it (null: not deleted) and the title it had on Home.
    // size: its storage in bytes, as its runner last measured it (the Files app shows it).
    // open_web: 1 while its owner has it open to the web (its runner holds the grant; this is for listing it).
    // updated: when it last changed, to the minute, as its runner saw it (made, then written to; alto.files.list()).
    // storage: the room for blobs its owner gave it past the 1 GB every file has (its runner holds it; for App info).
    // link_until: until when a share link of its owner's works (null: none does), as its runner last said.
    // others_work: in Trash, 1 while somebody but its owner has work in it that only they can see, or may have: null once its runner looked and there is none.
    // Only the missing ones: any other failure of an ALTER (the object's storage full) throws here, not later as "no such column".
    const has = new Set(sql.exec("SELECT name FROM pragma_table_info('rooms')").toArray().map((c) => c.name));
    for (const col of ["deleted INTEGER", "title TEXT", "size INTEGER", "open_web INTEGER", "updated INTEGER", "storage INTEGER", "link_until INTEGER", "others_work INTEGER"]) {
      if (!has.has(col.split(" ")[0]!)) sql.exec(`ALTER TABLE rooms ADD COLUMN ${col}`);
    }
    sql.exec(`CREATE INDEX IF NOT EXISTS rooms_owner ON rooms (owner, deleted)`);
    // Who uploaded each build, signed in, and its size (person-storage.ts): none for one from before Dec 25, 2026, or from a feed.
    sql.exec(`CREATE TABLE IF NOT EXISTS uploaded (hash TEXT PRIMARY KEY, user TEXT NOT NULL, bytes INTEGER NOT NULL)`);
    this.#people = new People(sql, (user) => this.#knew(user));
  }

  // --- Who each person is to this app (people.ts)

  readonly #people: People;
  readonly #builds = new AppBuilds(this.ctx, this.env, () => this.#arm());

  /** Whether anything here is about `user` already: each write below asks for their id first, so only one from before ids is. */
  #knew(user: string): boolean {
    const sql = this.ctx.storage.sql;
    const any = (query: string) => sql.exec(`${query} LIMIT 1`, user).toArray().length > 0;
    return (
      any(`SELECT 1 FROM rooms WHERE owner = ?`) ||
      any(`SELECT 1 FROM grants WHERE user = ?`) ||
      any(`SELECT 1 FROM homes WHERE owner = ?`) ||
      any(`SELECT 1 FROM accepted WHERE ?1 IN (owner, user)`) ||
      knowsNetwork(this.ctx.storage.kv, user)
    );
  }

  /** Each of `users` as this app may know them; those in `known`, people a file of its knew before ids, by their account's. */
  peopleOf(users: string[], known: string[] = []): Record<string, AppPerson> {
    return Object.fromEntries(users.map((u) => [u, this.#people.give(u, known.includes(u))]));
  }

  /** `user` forks a file of another app into this one: the id its data names them by (people.ts adopt). */
  adoptPerson(user: string, id: string): void {
    this.#people.adopt(user, id);
  }

  /** Whose id in this app `id` is, or null. */
  userOf(id: string): string | null {
    return this.#people.userOf(id);
  }

  /** `user` said yes to this app knowing who they are. */
  agree(user: string): void {
    this.#people.agree(user);
  }

  /**
   * Moves an owner's LiveWorker to Trash (its runner said so). No longer their home file: the next open makes a new one.
   * Closed to the web too, as its runner closed it. `mayHold`: others may have work in it that only they can see, which counts as
   * a yes until its runner has looked (setOthersWork).
   */
  async trash(app: string, className: string, name: string, owner: string, title: string | null, now: number, mayHold = false) {
    const sql = this.ctx.storage.sql;
    this.ctx.storage.kv.put("did", app);
    sql.exec(`UPDATE rooms SET deleted = ?, title = ?, others_work = ?, open_web = NULL WHERE class = ? AND name = ? AND owner = ?`, now, title, mayHold ? 1 : null, className, name, owner);
    sql.exec(`DELETE FROM homes WHERE owner = ? AND class = ? AND name = ?`, owner, className, name);
    await this.#arm();
  }

  restore(className: string, name: string) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET deleted = NULL, title = NULL, others_work = NULL WHERE class = ? AND name = ?`, className, name);
  }

  /** Forgets a LiveWorker that is gone for good. */
  forget(className: string, name: string) {
    const sql = this.ctx.storage.sql;
    for (const t of ["rooms", "grants", "homes"]) sql.exec(`DELETE FROM ${t} WHERE class = ? AND name = ?`, className, name);
  }

  /**
   * What a person has here, in Trash too (operator.ts): the files they own, each with how many others are on it, the
   * ones they are on, and whether anything else names them. `dids`: what the app may be called, as this store is known
   * by an id alone there; `files`: how many there are.
   */
  about(user: string): StoreAbout {
    const sql = this.ctx.storage.sql;
    const kv = this.ctx.storage.kv;
    const shared = sql.exec(`SELECT class, name FROM grants WHERE user = ?`, user).toArray().map((r) => ({ className: r.class as string, name: r.name as string }));
    const dids = [kv.get<string>("did"), ...sql.exec(`SELECT DISTINCT json_extract(record, '$.did') AS did FROM bundles`).toArray().map((r) => r.did as string | null)];
    return {
      dids: [...new Set(dids)].filter((d): d is string => !!d),
      files: sql.exec(`SELECT count(*) AS n FROM rooms`).toArray()[0]!.n as number,
      owned: sql.exec(`SELECT class, name, size, deleted, open_web, (SELECT count(*) FROM grants g WHERE g.class = rooms.class AND g.name = rooms.name) AS people FROM rooms WHERE owner = ? ORDER BY rowid`, user).toArray().map((r) => ({
        className: r.class as string,
        name: r.name as string,
        people: r.people as number,
        ...(r.open_web ? { openWeb: true as const } : {}),
        ...(typeof r.size === "number" ? { size: r.size } : {}),
        ...(typeof r.deleted === "number" ? { deleted: r.deleted } : {}),
      })),
      shared,
      coming: sql.exec(`SELECT class, name FROM coming WHERE user = ?`, user).toArray().map((r) => ({ className: r.class as string, name: r.name as string })),
      known: this.#people.has(user) || this.#knew(user) || sql.exec(`SELECT 1 FROM uploaded WHERE user = ? LIMIT 1`, user).toArray().length > 0,
    };
  }

  /** Every file here past row `after`, at most `limit`, with its row (operator.ts pages through them). */
  filesAfter(after: number, limit: number): { row: number; className: string; name: string }[] {
    return this.ctx.storage.sql
      .exec(`SELECT rowid AS n, class, name FROM rooms WHERE rowid > ? ORDER BY rowid LIMIT ?`, after, limit)
      .toArray()
      .map((r) => ({ row: r.n as number, className: r.class as string, name: r.name as string }));
  }

  /**
   * Forgets a person whose account is deleted: which id the app knows them by, their yes to it, and the hosts they
   * allowed. Once their files are gone (forget) and every other file here forgot them: one asks for that id, which
   * would write it down again.
   */
  forgetPerson(user: string) {
    const sql = this.ctx.storage.sql;
    sql.exec(`DELETE FROM homes WHERE owner = ?`, user);
    sql.exec(`DELETE FROM accepted WHERE owner = ? OR user = ?`, user, user);
    sql.exec(`DELETE FROM uploaded WHERE user = ?`, user);
    this.#people.forget(user);
    forgetNetwork(this.ctx.storage.kv, user);
  }

  /** An owner's Trash, newest first, each with who a restore lets back in: how many `people` besides them, and whether a share link still works (`link`). */
  trashOf(owner: string): { id: string; name: string; role: Role; title?: string; deleted: number; people?: number; link?: true; othersWork?: true }[] {
    return this.ctx.storage.sql
      .exec(`SELECT class, name, title, deleted, link_until, others_work, (SELECT count(*) FROM grants g WHERE g.class = rooms.class AND g.name = rooms.name) AS people FROM rooms WHERE owner = ? AND deleted IS NOT NULL ORDER BY deleted DESC`, owner)
      .toArray()
      .map((r) => ({
        id: liveWorkerId({ host: "cloud", name: r.class as string, key: r.name as string }),
        name: r.class as string,
        role: "owner" as const,
        ...(r.title ? { title: r.title as string } : {}),
        deleted: r.deleted as number,
        ...(r.people ? { people: r.people as number } : {}),
        ...(typeof r.link_until === "number" && r.link_until > Date.now() ? { link: true as const } : {}),
        ...(r.others_work ? { othersWork: true as const } : {}),
      }));
  }

  /** A LiveWorker is deleted for good: its name leaves its owner's Drive, then its row goes. While the row stands, it is in Trash, and is finished from there. */
  async #purged(did: string, owner: string, className: string, name: string): Promise<void> {
    await this.ctx.exports.Drive.getByName(owner).forget(did, liveWorkerId({ host: "cloud", name: className, key: name }));
    this.forget(className, name);
  }

  /** The same for one `user` deletes for good again, whose runner has no file any more: false when none of theirs is in Trash by that name. */
  async finishPurge(className: string, name: string, user: string): Promise<boolean> {
    const did = this.ctx.storage.kv.get<string>("did");
    if (!did || !this.ctx.storage.sql.exec(`SELECT 1 FROM rooms WHERE class = ? AND name = ? AND owner = ? AND deleted IS NOT NULL`, className, name, user).toArray().length) return false;
    await this.#purged(did, user, className, name);
    return true;
  }

  /** Deletes for good every LiveWorker in Trash for 30 days at `now`; how many. */
  async purge(now: number): Promise<number> {
    const did = this.ctx.storage.kv.get<string>("did");
    const rows = this.ctx.storage.sql.exec(`SELECT class, name, owner, deleted FROM rooms WHERE deleted IS NOT NULL`).toArray();
    let n = 0;
    let failed = 0;
    for (const r of rows) {
      if (!did || !trashExpired(r.deleted as number, now)) continue;
      const target: InstanceTarget = { kind: "actor", className: r.class as string, name: r.name as string, path: "/" };
      let left: { kept: number | null } | undefined;
      try {
        left = await appRunner(this.ctx.exports, keptDid(did), target).platformPurge(now);
      } catch {
        // One that can't go now (it is being restored, say) keeps no other here: tried again in an hour.
        failed++;
        continue;
      }
      if (left) {
        // Restored, or deleted again, since this list was read or without this index hearing of it: the runner has it
        // right, unless the index heard something newer meanwhile.
        this.ctx.storage.sql.exec(`UPDATE rooms SET deleted = ? WHERE class = ? AND name = ? AND deleted = ?`, left.kept, target.className, target.name, r.deleted);
        continue;
      }
      try {
        await this.#purged(did, r.owner as string, target.className, target.name);
      } catch {
        failed++;
        continue;
      }
      n++;
    }
    if (n) log("trash-purged", { app: did, n });
    if (failed) log("trash-purge-failed", { app: did, n: failed });
    await this.#arm(failed ? Date.now() + PURGE_RETRY_MS : 0);
    return n;
  }

  /** One alarm for two jobs: the next Trash purge (not before `purgeFrom`) and the next feed poll. */
  async #arm(purgeFrom = 0) {
    const first = this.ctx.storage.sql.exec(`SELECT min(deleted) AS at FROM rooms WHERE deleted IS NOT NULL`).one().at as number | null;
    const feed = this.ctx.storage.kv.get<number>("feed-next");
    const uploads = this.#builds.uploadDeadlines();
    const at = [first === null ? undefined : Math.max(purgeAt(first), purgeFrom), feed, ...uploads].filter((t): t is number => t !== undefined);
    if (at.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...at));
  }

  async alarm() {
    await loggedAlarm("AppStore", async () => {
      const now = Date.now();
      const feed = this.ctx.storage.kv.get<number>("feed-next");
      if (feed !== undefined && feed <= now) await this.#pollFeeds(now);
      await this.#builds.expireUploads(now);
      await this.purge(now);
    });
  }

  // --- Following the feeds: a new build reaches every LiveWorker of this app without anyone opening it

  /**
   * A LiveWorker of this app runs a build that trusts `feeds` (its requests say
   * so, at most once a minute): they join the feeds polled here, and the
   * poll starts if it isn't running. Only feeds a running build trusts are
   * read, never one a bundle merely names.
   */
  async watchFeeds(did: string, feeds: string[]) {
    const kv = this.ctx.storage.kv;
    if (!kv.get("did")) kv.put("did", did);
    const known = kv.get<string[]>("feeds") ?? [];
    const next = [...new Set([...feeds, ...known])].slice(0, 8);
    if (next.length !== known.length || next.some((f, i) => f !== known[i])) kv.put("feeds", next);
    if (next.length === 0 || kv.get<number>("feed-next") !== undefined) return;
    kv.put("feed-next", Date.now() + FEED_POLL_MS);
    await this.#arm();
  }

  /**
   * Every FEED_POLL_MS: reads the feeds this app's running builds trust
   * (watchFeeds). When one lists another newest build than it did, up or
   * down, it asks each LiveWorker to check (platformFeedCheck): the LiveWorker
   * reads its own running build's feeds and upgrades by the same rules as a
   * page's newer build, so nothing here decides what runs. A feed that can't
   * be read, or lists nothing, asks nobody and stops no other. A LiveWorker
   * whose check failed is asked again at the next polls, and when a feed that
   * was out meanwhile lists builds again. Never throws.
   */
  async #pollFeeds(now: number) {
    const kv = this.ctx.storage.kv;
    const did = kv.get<string>("did");
    const feeds = kv.get<string[]>("feeds") ?? [];
    const live = this.ctx.storage.sql
      // Trash follows feeds without starting the app. Guests' drafts check on use.
      .exec(`SELECT class, name FROM rooms WHERE owner NOT GLOB 'guest_*'`)
      .toArray()
      .map((r) => ({ className: r.class as string, name: r.name as string }));
    // Nothing to follow: no LiveWorker, or no feed. A LiveWorker's next request starts it again.
    if (!did || feeds.length === 0 || live.length === 0) {
      kv.delete("feed-next");
      return;
    }
    kv.put("feed-next", now + FEED_POLL_MS);
    const said = await readFeeds(this.env, this.ctx.exports, feeds);
    logFeedFailure(kv, did, feedFailure(said));
    // Each feed's newest entry (listedKey). Before Dec 23, 2026: one for all of them, "feed-seen".
    const kept = kv.get<Record<string, string>>("feeds-seen") ?? {};
    const seen: Record<string, string> = {};
    let fresh = false;
    for (const { feed, entries = [] } of said) {
      const was = kept[feed] ?? kv.get<string>("feed-seen");
      const newest = entries.reduce<UpdateEntry | undefined>((a, e) => (a && !releaseLess(a, e) ? a : e), undefined);
      if (!newest) continue;
      seen[feed] = listedKey(newest);
      if (seen[feed] !== was) fresh = true;
    }
    type Ask = { className: string; name: string; tries: number };
    const asks: Ask[] = fresh ? live.map((a) => ({ ...a, tries: 0 })) : (kv.get<Ask[]>("feed-retry") ?? []);
    if (asks.length === 0) return;
    const again: Ask[] = [];
    for (let i = 0; i < asks.length; i += 8) {
      const batch = asks.slice(i, i + 8);
      const results = await Promise.allSettled(
        batch.map((a) =>
          appRunner(this.ctx.exports, keptDid(did), { className: a.className, name: a.name }).platformFeedCheck(),
        ),
      );
      results.forEach((r, j) => {
        if (r.status === "fulfilled") return;
        log("feed-check-error", { app: did, class: batch[j]!.className, message: r.reason instanceof Error ? r.reason.message : String(r.reason) });
        if (batch[j]!.tries + 1 < FEED_RETRIES) again.push({ ...batch[j]!, tries: batch[j]!.tries + 1 });
      });
    }
    kv.put("feeds-seen", seen);
    kv.delete("feed-seen");
    kv.put("feed-retry", again);
  }

  /**
   * A guest's file is `person`'s now (guest.ts), who may go over what they may own by it. With `home`, it is their home file
   * too while they have none. The guest's id here never becomes theirs: a token that names it would open all their files.
   * Answers whether it is their home file.
   */
  claimGuest(className: string, name: string, guest: string, person: string, home: boolean): boolean {
    this.#people.of(person);
    if (this.#ownerOf(className, name) === guest) this.setOwner(className, name, person);
    return home && this.setHome(person, className, name).name === name;
  }

  /** Whose file it is now, as its runner says: they hold no other role in it, and it is nobody else's home file. */
  setOwner(className: string, name: string, owner: string): void {
    this.#people.of(owner);
    const sql = this.ctx.storage.sql;
    sql.exec(`UPDATE rooms SET owner = ? WHERE class = ? AND name = ?`, owner, className, name);
    sql.exec(`DELETE FROM grants WHERE class = ? AND name = ? AND user = ?`, className, name, owner);
    sql.exec(`DELETE FROM homes WHERE class = ? AND name = ? AND owner <> ?`, className, name, owner);
    sql.exec(`DELETE FROM coming WHERE class = ? AND name = ? AND user = ?`, className, name, owner);
  }
  /** `user` is about to have it (null: nobody): noted before it is theirs, so that a deletion of their account in between finds it. */
  setComing(className: string, name: string, user: string | null): void {
    const sql = this.ctx.storage.sql;
    if (user === null) sql.exec(`DELETE FROM coming WHERE class = ? AND name = ?`, className, name);
    else sql.exec(`INSERT OR REPLACE INTO coming (class, name, user) VALUES (?, ?, ?)`, className, name, user);
  }
  #ownerOf(className: string, name: string): string | undefined {
    return this.ctx.storage.sql.exec(`SELECT owner FROM rooms WHERE class = ? AND name = ?`, className, name).toArray()[0]?.owner as string | undefined;
  }

  ownsFile(user: string): boolean {
    return this.ctx.storage.sql.exec(`SELECT 1 FROM rooms WHERE owner = ? LIMIT 1`, user).toArray().length > 0;
  }

  /** How many files of this app they have, but for those in Trash. */
  ownedCount(owner: string): number {
    return this.ctx.storage.sql.exec(`SELECT count(*) AS n FROM rooms WHERE owner = ? AND deleted IS NULL`, owner).one().n as number;
  }

  /** The user's home file of this app, if it has one. */
  homeOf(owner: string): { className: string; name: string } | null {
    const r = this.ctx.storage.sql.exec(`SELECT class, name FROM homes WHERE owner = ?`, owner).toArray()[0];
    return r ? { className: r.class as string, name: r.name as string } : null;
  }

  /** Marks a LiveWorker the user's home file, unless one is already; returns the one that is. */
  setHome(owner: string, className: string, name: string): { className: string; name: string } {
    this.#people.of(owner);
    this.ctx.storage.sql.exec(`INSERT OR IGNORE INTO homes (owner, class, name) VALUES (?, ?, ?)`, owner, className, name);
    return this.homeOf(owner)!;
  }

  /** Records (or with role null, drops) a user's role in a LiveWorker. One that is gone for good (forget) gets none: the call was on its way. */
  setGrant(className: string, name: string, user: string, role: GrantRole | null) {
    const sql = this.ctx.storage.sql;
    if (role !== null && !sql.exec(`SELECT 1 FROM rooms WHERE class = ? AND name = ?`, className, name).toArray().length) return;
    // Out: somebody the app knew before it had ids keeps theirs (people.ts), and somebody it doesn't know is not written down.
    if (role !== null || this.#knew(user)) this.#people.of(user);
    if (role === null) sql.exec(`DELETE FROM grants WHERE class = ? AND name = ? AND user = ?`, className, name, user);
    else sql.exec(`INSERT OR REPLACE INTO grants (class, name, user, role) VALUES (?, ?, ?, ?)`, className, name, user, role);
  }

  /** Whether a LiveWorker is open to the web, as its runner says (App info and the Files app show it). */
  setOpenWeb(className: string, name: string, open: boolean) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET open_web = ? WHERE class = ? AND name = ?`, open ? 1 : null, className, name);
  }

  /** Whether anybody besides its owner is on a LiveWorker: who may open it by an address it had before (drive/tree.ts MOVED). */
  hasPeople(id: string): boolean {
    const ref = parseLiveWorkerId(id);
    return !!ref && this.ctx.storage.sql.exec(`SELECT 1 FROM grants WHERE class = ? AND name = ? LIMIT 1`, ref.name, ref.key).toArray().length > 0;
  }

  /** Whether others than its owner have work in a LiveWorker in Trash that only they can see, as its runner says. */
  setOthersWork(className: string, name: string, others: boolean) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET others_work = ? WHERE class = ? AND name = ?`, others ? 1 : null, className, name);
  }

  /** Until when a share link of a LiveWorker's works (null: none does), as its runner says. Its owner's listing says one is on. */
  setLinkUntil(className: string, name: string, until: number | null) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET link_until = ? WHERE class = ? AND name = ?`, until, className, name);
  }

  /** The room for blobs a LiveWorker's owner gave it, as its runner says (null: the 1 GB every one has). App info lists it. */
  setStorage(className: string, name: string, bytes: number | null) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET storage = ? WHERE class = ? AND name = ?`, bytes, className, name);
  }

  /** A LiveWorker's storage in bytes, as its runner measured it. */
  setSize(className: string, name: string, size: number) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET size = ? WHERE class = ? AND name = ?`, size, className, name);
  }

  /** When a LiveWorker last changed, as its runner saw it (alto.files.list() shows it). */
  setUpdated(className: string, name: string, at: number) {
    this.ctx.storage.sql.exec(`UPDATE rooms SET updated = ? WHERE class = ? AND name = ?`, at, className, name);
  }

  /** `user` accepted an invite of `owner`'s to one of this app's files (AppRunner platformAnswerInvite). Both said yes to the app before that: one it doesn't know was forgotten since (forgetPerson). */
  acceptInvite(owner: string, user: string) {
    if (![owner, user].every((u) => this.#people.has(u) || this.#knew(u))) return;
    this.#people.of(owner);
    this.#people.of(user);
    this.ctx.storage.sql.exec(`INSERT OR IGNORE INTO accepted (owner, user) VALUES (?, ?)`, owner, user);
  }

  /** Whether `user` accepted an invite of `owner`'s here: a link to them, so a share to them needs no invite (#membersCall). */
  acceptedFrom(owner: string, user: string): boolean {
    return this.ctx.storage.sql.exec(`SELECT 1 FROM accepted WHERE owner = ? AND user = ? LIMIT 1`, owner, user).toArray().length > 0;
  }

  /**
   * The LiveWorkers a user owns or holds a role in, newest owned first, with their size once measured and when they
   * last changed (`updated`, once known). `shared`: an owned one has someone else in it. `owner`: whose a granted one
   * is (their Drive names it). `link`: a share link of an owned one works now (only its owner sees its links).
   */
  liveWorkersOf(user: string): { id: string; name: string; role: Role; home?: true; size?: number; openWeb?: true; storage?: number; shared?: true; owner?: string; updated?: number; link?: true }[] {
    const sql = this.ctx.storage.sql;
    const out: ReturnType<AppStore["liveWorkersOf"]> = [];
    const home = this.homeOf(user);
    const size = (r: Record<string, unknown>) => ({
      ...(typeof r.size === "number" ? { size: r.size } : {}),
      ...(r.open_web === 1 ? { openWeb: true as const } : {}),
      ...(typeof r.storage === "number" ? { storage: r.storage } : {}),
      ...(typeof r.updated === "number" ? { updated: r.updated } : {}),
    });
    const owned = sql.exec(
      `SELECT r.class, r.name, r.size, r.open_web, r.storage, r.updated, r.link_until, EXISTS (SELECT 1 FROM grants g WHERE g.class = r.class AND g.name = r.name) AS shared FROM rooms r WHERE r.owner = ? AND r.deleted IS NULL ORDER BY r.rowid DESC`,
      user,
    );
    for (const r of owned.toArray()) {
      const isHome = !!home && home.className === r.class && home.name === r.name;
      out.push({
        id: liveWorkerId({ host: "cloud", name: r.class as string, key: r.name as string }),
        name: r.class as string,
        role: "owner",
        ...(isHome && { home: true as const }),
        ...size(r),
        ...(r.shared ? { shared: true as const } : {}),
        ...(typeof r.link_until === "number" && r.link_until > Date.now() ? { link: true as const } : {}),
      });
    }
    const granted = sql.exec(
      `SELECT g.class, g.name, g.role, r.owner, r.size, r.open_web, r.storage, r.updated FROM grants g JOIN rooms r ON r.class = g.class AND r.name = g.name WHERE g.user = ? AND r.deleted IS NULL ORDER BY g.rowid DESC`,
      user,
    );
    for (const r of granted.toArray()) {
      out.push({ id: liveWorkerId({ host: "cloud", name: r.class as string, key: r.name as string }), name: r.class as string, role: r.role as Role, ...size(r), shared: true, owner: r.owner as string });
    }
    return out;
  }

  fileList(user: string) {
    const latest = this.latest();
    if (!latest) return null;
    return { liveWorkers: this.liveWorkersOf(user), trashed: this.trashOf(user), did: latest.did, hash: latest.bundleHash };
  }

  /** Shared files in listing order, the owner first and grants in the order they were given. */
  filePeopleOf(user: string) {
    const rows = this.ctx.storage.sql.exec(
      `WITH visible AS (
         SELECT class, name, owner, 0 AS other, rowid AS pos FROM rooms WHERE owner = ?1 AND deleted IS NULL
         UNION ALL
         SELECT r.class, r.name, r.owner, 1, g.rowid FROM grants g JOIN rooms r USING (class, name) WHERE g.user = ?1 AND r.deleted IS NULL
       ), members AS (
         SELECT v.*, g.user, g.role, ROW_NUMBER() OVER (PARTITION BY v.other, v.pos ORDER BY g.rowid) AS i,
                COUNT(*) OVER (PARTITION BY v.other, v.pos) AS n
         FROM visible v JOIN grants g USING (class, name)
       )
       SELECT * FROM members WHERE i < ?2 ORDER BY other, pos DESC, i`,
      user, LISTED_PEOPLE,
    );
    const files: { id: string; people: { id: string; role: Role }[]; peopleCount: number }[] = [];
    for (const r of rows.toArray()) {
      if (r.i === 1) files.push({ id: liveWorkerId({ host: "cloud", name: r.class as string, key: r.name as string }), people: [{ id: r.owner as string, role: "owner" }], peopleCount: 1 + (r.n as number) });
      files.at(-1)!.people.push({ id: r.user as string, role: r.role as Role });
    }
    return files;
  }

  /** Whether this file exists at all, in Trash too: roleOf knows no file there. */
  hasFile(className: string, name: string): boolean {
    return this.ctx.storage.sql.exec(`SELECT 1 FROM rooms WHERE class = ? AND name = ?`, className, name).toArray().length > 0;
  }

  /** The role a user holds in a LiveWorker not in Trash, or null. */
  roleOf(className: string, name: string, user: string): Role | null {
    const sql = this.ctx.storage.sql;
    const room = sql.exec(`SELECT owner FROM rooms WHERE class = ? AND name = ? AND deleted IS NULL`, className, name).toArray()[0];
    if (!room) return null;
    if (room.owner === user) return "owner";
    const g = sql.exec(`SELECT role FROM grants WHERE class = ? AND name = ? AND user = ?`, className, name, user).toArray()[0];
    return g ? (g.role as Role) : null;
  }

  /** Roles for just the requested files, in one call to the app's store. */
  rolesOf(ids: string[], user: string): Map<string, Role> {
    const roles = new Map<string, Role>();
    for (const id of ids) {
      const ref = parseLiveWorkerId(id);
      const role = ref && this.roleOf(ref.name, ref.key, user);
      if (role) roles.set(id, role);
    }
    return roles;
  }

  get(hash: string) {
    return this.#builds.get(hash);
  }

  latest() {
    return this.#builds.latest();
  }

  code(hash: string) {
    return this.#builds.code(hash);
  }

  serverCode(hash: string) {
    return this.#builds.serverCode(hash);
  }

  keysHold(hash: string) {
    return this.#builds.keysHold(hash);
  }

  /** The person's shell runs a build with this alto.network: allowed for their server calls from now on (server-network.ts). */
  allowServerNetwork(user: string, network: "public" | string[]): void {
    this.#people.of(user);
    allowNetwork(this.ctx.storage.kv, user, network);
  }

  /** The hosts a build with this alto.network adds to what the person allowed: a direct server call to it is refused (server-network.ts). */
  unallowedServerHosts(user: string, network: "public" | string[]): string[] {
    return unallowedHosts(this.ctx.storage.kv, user, network);
  }

  /**
   * The app server's secrets (workers/cloud/apps/deployment/secrets.ts) and their revision, which names the loaded code. They are
   * AES-GCM sealed with ALTO_AI_KEYS_SECRET (ai-keys.ts), bound to this store.
   */
  async secrets(): Promise<{ rev: number; values: Record<string, string> }> {
    const s = this.ctx.storage.kv.get<StoredSecrets>("secrets");
    return { rev: s?.rev ?? 0, values: await this.#openSecrets(s) };
  }

  /** A stored set's values; none stored: none. Throws when they can't be opened. */
  async #openSecrets(s: StoredSecrets | undefined): Promise<Record<string, string>> {
    return s ? JSON.parse(await openKey(this.env, this.#secretsBound(), s.sealed, this.#secretsPlace)) : {};
  }

  /** One of the app's files has waited about an hour to run its schedules, as the app doesn't start (AppRunner #notStarted). An error line, for all its files once a day; the files' own schedules-not-started lines say why. */
  schedulesWait(app: string): void {
    const kv = this.ctx.storage.kv;
    if (Date.now() - (kv.get<number>("schedules-wait-said") ?? 0) < 86400_000) return;
    kv.put("schedules-wait-said", Date.now());
    log("schedules-wait-error", { app, message: "The app doesn't start, so its files' schedules wait (schedules-not-started)." });
  }

  /** The secrets' revision alone (0: none), for a running LiveWorker to see they changed (AppRunner #facet). */
  secretsRev(): number {
    return this.ctx.storage.kv.get<StoredSecrets>("secrets")?.rev ?? 0;
  }

  /**
   * Replaces every secret with a signed upload (POST /api/cloud/secrets/<did>, workers/cloud/apps/deployment/secrets.ts), sealed.
   * Verified here, as an upload or a removal is: the cloud's stateless entrypoint can't read a DID document on
   * appos.assistant-ui.workers.dev (a Worker can't fetch a workers.dev Worker of its own account, error 1042), so
   * every first-party app's upload was refused there as not signed by a key its DID lists.
   * `removed`: the names it had that the upload doesn't set, for `alto secrets` to say; none when they can't be opened.
   */
  async setSecrets(body: unknown, did: string): Promise<{ rev: number; names: string[]; removed?: string[] } | { error: string; message: string; status: number }> {
    let values: Record<string, string>, iat: number;
    try {
      ({ secrets: values, iat } = await verifySecrets(body, did, { fetcher: didFetcher(this.ctx.exports) }));
    } catch (e) {
      if (!(e instanceof SecretsError)) throw e;
      return { error: "bad-secrets", message: e.message, status: e.status };
    }
    // Sealed before the read below, so nothing comes between the check of iat and the write.
    const sealed = await sealKey(this.env, this.#secretsBound(), JSON.stringify(values));
    const kv = this.ctx.storage.kv;
    const prev = kv.get<StoredSecrets>("secrets");
    if (prev && iat <= prev.iat) return { error: "bad-secrets", message: "A newer upload of these secrets exists.", status: 409 };
    const rev = (prev?.rev ?? 0) + 1;
    kv.put("secrets", { rev, iat, sealed } satisfies StoredSecrets);
    // Ones that no longer open (another sealing key) are replaced all the same.
    const had = await this.#openSecrets(prev).catch(() => undefined);
    return { rev, names: Object.keys(values), ...(had && { removed: Object.keys(had).filter((name) => !Object.hasOwn(values, name)) }) };
  }

  /**
   * The OAuth client `owner` gave this app on this host for host-owned sign-in (oauth/sign-in.ts), under the config name
   * its definition gives the client id (`name`, "GOOGLE_CLIENT_ID"): sealed as the secrets are, bound to
   * this store, the person and the name, with the token URL and authorize origin it was given for. Undefined when none
   * was given.
   */
  async oauthConfig(owner: string, name: string): Promise<KeptClient | undefined> {
    const key = this.#oauthKey(owner, name);
    const row = this.ctx.storage.kv.get<Sealed>(key);
    if (!row) return undefined;
    return JSON.parse(await openKey(this.env, key, row, this.#oauthPlace(key))) as KeptClient;
  }

  /** Keeps (or, with null, forgets) the OAuth client `owner` gives this app under `name`. */
  async setOauthConfig(owner: string, name: string, client: KeptClient | null): Promise<void> {
    const key = this.#oauthKey(owner, name);
    if (!client) {
      this.ctx.storage.kv.delete(key);
      return;
    }
    this.ctx.storage.kv.put(key, await sealKey(this.env, key, JSON.stringify(client)));
  }

  #oauthKey(owner: string, name: string): string {
    return `${OAUTH_CLIENT}${this.ctx.id.toString()}\n${owner}\n${name}`;
  }

  /** What the secrets are bound to: this store (one per DID), so they open nowhere else. */
  #secretsBound(): string {
    return `app-secrets:${this.ctx.id.toString()}`;
  }

  /** Where the secrets are, for sealing them again. */
  #secretsPlace: SealedPlace = {
    read: () => this.ctx.storage.kv.get<StoredSecrets>("secrets")?.sealed,
    write: (sealed) => this.ctx.storage.kv.put("secrets", { ...this.ctx.storage.kv.get<StoredSecrets>("secrets")!, sealed } satisfies StoredSecrets),
  };
  #oauthPlace(key: string): SealedPlace {
    return { read: () => this.ctx.storage.kv.get<Sealed>(key), write: (sealed) => this.ctx.storage.kv.put(key, sealed) };
  }

  /** What is sealed here, by secret; `move`: sealed again first (operator.ts). */
  sealed(move: boolean): Promise<SealedTally> {
    const clients = [...this.ctx.storage.kv.list({ prefix: OAUTH_CLIENT })].map(([key]) => [key, this.#oauthPlace(key)] as const);
    return tallySealed(this.env, [[this.#secretsBound(), this.#secretsPlace], ...clients], move);
  }

  put(bytes: Uint8Array, did: string, options: Parameters<AppBuilds["put"]>[2] = {}) {
    return this.#builds.put(bytes, did, options);
  }

  beginParts(head: Uint8Array, size: number, did: string, by: string, proof?: Parameters<AppBuilds["beginParts"]>[4]) {
    return this.#builds.beginParts(head, size, did, by, proof);
  }

  partOpen(hash: string, upload: string, n: number) {
    return this.#builds.partOpen(hash, upload, n);
  }

  putParts(did: string, hash: string, uploadId: string | undefined, etags: string[], options: Parameters<AppBuilds["putParts"]>[4] = {}) {
    return this.#builds.putParts(did, hash, uploadId, etags, options);
  }

  published(did?: string) {
    return this.#builds.published(did);
  }

  catalogHeads(dids: string[]) {
    return this.#builds.catalogHeads(dids);
  }

  forgetHead(did: string) {
    return this.#builds.forgetHead(did);
  }

  fileCount() {
    return this.#builds.fileCount();
  }

  newestListed(did: string) {
    return this.#builds.newestListed(did);
  }

  join(did: string) {
    return this.#builds.join(did);
  }

  remove(did: string, at: number, signature: Uint8Array) {
    return this.#builds.remove(did, at, signature);
  }

  buildHashes() {
    return this.#builds.buildHashes();
  }

  dropBuilds() {
    return this.#builds.dropBuilds();
  }

  fetch(request: Request) {
    // A store left with only Trash may have stopped polling before Trash followed feeds.
    const kv = this.ctx.storage.kv;
    const did = kv.get<string>("did");
    if (did && kv.get("feed-next") === undefined && this.ctx.storage.sql.exec(`SELECT 1 FROM rooms WHERE deleted IS NOT NULL LIMIT 1`).toArray().length) {
      this.ctx.waitUntil(this.watchFeeds(did, []));
    }
    return this.#builds.fetch(request);
  }

  /** Records a new LiveWorker's owner; false over the per-user quota. */
  claimLiveWorker(className: string, name: string, owner: string, hash: string): boolean {
    // Its build was taken out since it was read. (A caller from before this passes none, for the moments of a deploy.)
    if (hash !== undefined && !this.get(hash)) return false;
    const sql = this.ctx.storage.sql;
    const held = sql.exec(`SELECT owner FROM rooms WHERE class = ? AND name = ?`, className, name).toArray()[0];
    if (held) return held.owner === owner;
    if (this.ownedCount(owner) >= LIMITS.liveWorkersPerUser) return false;
    this.#people.of(owner);
    sql.exec(`INSERT INTO rooms (class, name, owner, updated) VALUES (?, ?, ?, ?)`, className, name, owner, Date.now());
    return true;
  }
}
