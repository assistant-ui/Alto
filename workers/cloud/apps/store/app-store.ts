// AppStore: the Durable Object that keeps the cloud's apps (one per DID): bundle records and code, each app's files,
// its feed poll, server secrets, uploads in parts, the App Store feed and the catalog cache. Moved out of worker.ts as it was.
import { appRunner, appStore, didBatch, keptDid, storageDid, setAside } from "../../identity/did/did-alias";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import type { Upload } from "../../../dashboard/store-uploads";
import { BUNDLE_MAX_BYTES, type UpdateEntry } from "../../../../packages/app-bundle/src/swbn/updates";
import {
  BUNDLE_PART_BYTES,
  DeployError,
  MAX_PARTS_BUNDLE_BYTES,
  releaseLess,
  releaseOf,
  signedByDid,
  verifyDeploy,
  verifyDeployRange,
  verifyPartsHead,
  type Deployed,
  storedDeployed,
  type DeployResult,
} from "../deployment/deploy";
import { bundleObject } from "../../../dashboard/src/lib/bundle-url";
import { partsProofs, PROOF_MS, removalProof } from "../../../../packages/app-bundle/src/swbn/parts";
import { MAX_HEAD, parseHead } from "../../../../packages/app-bundle/src/swbn/range";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";
import { hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { compareReleases, releaseLabel } from "../../../../packages/app-bundle/src/swbn/release";
import { canOpenCached, checkIdentity, IdentityError, KEYS_RECHECK_MS, PublisherUnavailableError, type VerifiedIdentity } from "../../../../packages/app-bundle/src/swbn/identity";
import { People, type AppPerson } from "../../identity/accounts/people";
import { allowNetwork, forgetNetwork, knowsNetwork, unallowedHosts } from "../../runtime/network/server-network";
import { type InstanceTarget } from "../../routing";
import { liveWorkerId, parseLiveWorkerId, purgeAt, trashExpired, type GrantRole, type Role } from "../../../dashboard/src/lib/live-workers/model";
import { loggedAlarm } from "../../alarm-error";
import { openKey, sealKey, tallySealed, type Sealed, type SealedPlace, type SealedTally } from "../../ai-keys";
import { readRequestCapped } from "../../platform/bodies";
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys";
import { fail, json } from "../../answers";
import { mintBundlesInUse } from "../publishing/mint";
import { SecretsError, verifySecrets } from "../deployment/secrets";
import { STORE_CATALOG } from "../../names";
import { BUNDLE_HTTP, bundleKey, feedFailure, listedKey, logFeedFailure, readFeeds } from "./bundles";
import { type Env, LIMITS } from "../../platform/config";
import { didFetcher } from "../../identity/did/documents";
import { jsonBody } from "../../runtime/requests";
import { log } from "../../platform/log";

/** How long an upload in parts stays open with no part coming (AppStore.beginParts), and at most, from its start. */
const UPLOAD_IDLE_MS = 30 * 60_000;

const UPLOAD_MS = 4 * 60 * 60_000;

/**
 * An open upload in parts: the app and bundle it is for, who opened it (a person, or "" for the publisher into the
 * App Store), R2's upload id, the size it declared, when it began and when its last part came.
 */
interface OpenUpload {
  did: string;
  hash: string;
  by: string;
  upload: string;
  size: number;
  begun: number;
  at: number;
}

/** A full store (LIMITS.bundlesPerApp) prunes down to this many bundles, so it doesn't prune on every new build. */
const BUNDLES_AFTER_PRUNE = 40;

/** The newest builds a store never prunes: pages a few builds behind still find theirs. */
const BUNDLES_KEPT_NEWEST = 10;

/** The App Store uploads an app's feed lists (AppStore.fetch's /put?publish). */
const STORE_FEED_KEPT = 5;

const CATALOG_MAX_AGE = 10 * 60 * 1000;

/** How often an app's store reads its feeds while it has LiveWorkers. */
const FEED_POLL_MS = 60_000;

/** Polls a LiveWorker whose check failed is asked again on, for one feed build. */
const FEED_RETRIES = 30;
/** How many of a shared file's people a listing names, its owner among them (filePeopleOf). */
const LISTED_PEOPLE = 20;

const CHUNK = 1024 * 1024;

/** The uploads in parts one opener may have open at once, of an app. */
const UPLOADS_OPEN = 2;

/** A server floor's key (AppStore server-floors): the keys that signed the build that set it, sorted, as JSON. */
const signersKey = (signers: string[]) => JSON.stringify([...signers].sort());

/** Why a stored build may not run (AppStore keysHold), as its caller answers. */
export type KeysRefusal = { error: string; message: string; status: number };

/** When an open upload ends unfinished. */
const uploadEnds = (u: OpenUpload) => Math.min(u.at + UPLOAD_IDLE_MS, u.begun + UPLOAD_MS);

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
    const uploads = this.#uploads().map(uploadEnds);
    const at = [first === null ? undefined : Math.max(purgeAt(first), purgeFrom), feed, ...uploads].filter((t): t is number => t !== undefined);
    if (at.length === 0) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.min(...at));
  }

  async alarm() {
    await loggedAlarm("AppStore", async () => {
      const now = Date.now();
      const feed = this.ctx.storage.kv.get<number>("feed-next");
      if (feed !== undefined && feed <= now) await this.#pollFeeds(now);
      await this.#endUploads((u) => uploadEnds(u) <= now);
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
      // A guest's draft lives a day, and moves to a new build when it is opened.
      .exec(`SELECT class, name FROM rooms WHERE deleted IS NULL AND owner NOT GLOB 'guest_*'`)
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

  #write(hash: string, kind: string, bytes: Uint8Array) {
    for (let i = 0; i * CHUNK < bytes.length || i === 0; i++) {
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO chunks (hash, kind, idx, data) VALUES (?, ?, ?, ?)`,
        hash,
        kind,
        i,
        bytes.subarray(i * CHUNK, (i + 1) * CHUNK),
      );
    }
  }

  #read(hash: string, kind: string): Uint8Array | undefined {
    const rows = this.ctx.storage.sql
      .exec(`SELECT data FROM chunks WHERE hash = ? AND kind = ? ORDER BY idx`, hash, kind)
      .toArray();
    if (rows.length === 0) return undefined;
    const parts = rows.map((r) => new Uint8Array(r.data as ArrayBuffer));
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  /** The record of a stored bundle (no code), or null. One its publisher took out (remove) isn't there, even while its bytes still go. */
  get(hash: string): Deployed | null {
    if (this.#isRemoved(hash)) return null;
    const row = this.ctx.storage.sql.exec(`SELECT record FROM bundles WHERE hash = ?`, hash).toArray()[0];
    return row ? storedDeployed(JSON.parse(row.record as string) as Deployed) : null;
  }

  /** The stored bundle with the highest release, or null. */
  latest(): Deployed | null {
    let best: Deployed | null = null;
    const removed = new Set(this.ctx.storage.kv.get<string[]>("store-removed"));
    for (const row of this.ctx.storage.sql.exec(`SELECT record FROM bundles`).toArray()) {
      const r = JSON.parse(row.record as string) as Deployed;
      if (!removed.has(r.bundleHash) && (!best || releaseLess(releaseOf(best), releaseOf(r)))) best = r;
    }
    return best && storedDeployed(best);
  }

  /** A stored bundle's backend code and record. */
  code(hash: string): { record: Deployed; code: string } | null {
    const record = this.get(hash);
    const code = record && this.#read(hash, "code");
    return record && code ? { record, code: new TextDecoder().decode(code) } : null;
  }

  /**
   * A stored bundle's alto.server module and record, or why it doesn't run: `retired`, its build is below the highest
   * alto.minimumBuild a stored build declares; `refused`, its DID no longer stands behind it (keysHold). The client
   * names the build it runs, and anyone may store an old signed build while its key is listed, so the publisher's floor
   * and keys are what keep an old server from running with today's secrets.
   */
  async serverCode(hash: string): Promise<{ record: Deployed; code: string } | { retired: number } | { refused: KeysRefusal } | null> {
    const record = this.get(hash);
    const code = record?.server && this.#read(hash, "server");
    if (!record || !code) return null;
    const held = await this.keysHold(hash);
    if ("error" in held) return { refused: held };
    // The highest floor stored (server-floors), kept past the build that set it: a Store removal or a prune deletes
    // builds, and an old one stored again must not run. Only builds whose keys the DID still lists count, as of this
    // build's read just above: a leaked key's build can't retire every server once the publisher drops that key.
    const floor = this.#serverFloor(this.get(hash)?.identity ?? record.identity);
    if (floor && !((record.build ?? 0) >= floor)) return { retired: floor };
    return { record, code: new TextDecoder().decode(code) };
  }

  /** This instance's last read of each stored build's DID (keysHold): when it started, and the read, which calls meanwhile wait for. */
  #keysReads = new Map<string, { at: number; read: Promise<void> }>();

  /**
   * Whether a stored build may still run, by the sandbox's rule for a copy it keeps (identity.ts canOpenCached,
   * sandbox-frame.ts checkKeys): asked before its server runs (serverCode) and before a LiveWorker starts or calls it
   * (AppRunner #keysHold). Its DID is read again once neither the build's last read that listed a signer nor this
   * instance's last read is under KEYS_RECHECK_MS old, and the call waits for it, as does every call meanwhile: unlike a
   * device's open, the caller may be whoever holds the revoked key. A DID that no longer lists a key that signed it
   * refuses the build until a read lists one again. One that can't be read decides nothing (IdentityOffline): the build
   * runs on its last read that listed a signer, as long as canOpenCached allows. Answers until when the answer holds, or
   * the refusal.
   */
  async keysHold(hash: string): Promise<{ until: number } | KeysRefusal> {
    const unknown = { error: "bundle-unknown", message: "Upload this bundle to the cloud first.", status: 409 };
    const stored = this.get(hash);
    if (!stored) return unknown;
    const now = Date.now();
    const fresh = (at: number) => now - at >= 0 && now - at < KEYS_RECHECK_MS;
    if (stored.identity.method !== "key" && !fresh(stored.identity.verifiedAt)) {
      let last = this.#keysReads.get(hash);
      if (!last || !fresh(last.at)) this.#keysReads.set(hash, (last = { at: now, read: this.#readKeys(stored) }));
      await last.read;
    }
    const record = this.get(hash);
    if (!record) return unknown;
    const { identity } = record;
    if (canOpenCached(record.did, identity)) {
      return { until: (identity.method === "key" ? now : Math.max(identity.verifiedAt, this.#keysReads.get(hash)?.at ?? 0)) + KEYS_RECHECK_MS };
    }
    return identity.verifiedAt === 0
      ? { error: "keys-revoked", message: `${record.did} no longer lists the key that signed this build. Update the app to a build its publisher signs now.`, status: 403 }
      : { error: "publisher-unavailable", message: new PublisherUnavailableError(record.did).message, status: 503 };
  }

  /**
   * Reads a stored build's DID for keysHold and keeps what it found in the build's record: the new read when the DID
   * lists a signer; when it lists none, a read time of 0, as the sandbox keeps a confirmed removal (sandbox-frame.ts
   * watchKeys), so a DID that then can't be read doesn't run it again; nothing when it can't be read.
   */
  async #readKeys(record: Deployed): Promise<void> {
    let identity: VerifiedIdentity;
    try {
      identity = await checkIdentity(record.did, record.identity.signers, { fetcher: didFetcher(this.env, this.ctx.exports) });
    } catch (e) {
      if (e instanceof PublisherUnavailableError) return;
      if (!(e instanceof IdentityError)) throw e;
      log("keys-revoked", { app: record.did, hash: record.bundleHash.slice(0, 16), version: record.version, message: e.message });
      identity = { ...record.identity, verifiedAt: 0 };
    }
    const sql = this.ctx.storage.sql;
    const row = sql.exec(`SELECT record FROM bundles WHERE hash = ?`, record.bundleHash).toArray()[0];
    if (row) sql.exec(`UPDATE bundles SET record = ? WHERE hash = ?`, JSON.stringify({ ...JSON.parse(row.record as string), identity }), record.bundleHash);
  }

  /**
   * The kept server floors, by the keys that signed the builds that set them (signersKey). Kept from the first call on;
   * the stored rows are read for theirs then, and the one floor kept before (server-floor) stays as "" when it is higher
   * than theirs (a build deleted since set it, whose keys no one knows): that one counts whatever the DID lists.
   */
  #serverFloors(): Record<string, number> {
    const kv = this.ctx.storage.kv;
    let floors = kv.get<Record<string, number>>("server-floors");
    if (floors) return floors;
    floors = {};
    let fromRows = 0;
    for (const row of this.ctx.storage.sql.exec(`SELECT record FROM bundles`).toArray()) {
      const r = JSON.parse(row.record as string) as Deployed;
      if (typeof r.minimumBuild !== "number") continue;
      const key = signersKey(r.identity.signers);
      floors[key] = Math.max(floors[key] ?? 0, r.minimumBuild);
      fromRows = Math.max(fromRows, r.minimumBuild);
    }
    const before = kv.get<number>("server-floor") ?? 0;
    if (before > fromRows) floors[""] = before;
    kv.put("server-floors", floors);
    return floors;
  }

  /**
   * The server floor for a build whose DID last listed `identity.keys`: the highest alto.minimumBuild of a build signed
   * by a key on that list. A floor set by keys the DID dropped since no longer counts.
   */
  #serverFloor(identity: { keys?: string[]; signers: string[] }): number {
    const listed = new Set(identity.keys ?? identity.signers);
    let floor = 0;
    for (const [key, build] of Object.entries(this.#serverFloors())) {
      if (key === "" || (JSON.parse(key) as string[]).some((k) => listed.has(k))) floor = Math.max(floor, build);
    }
    return floor;
  }

  /** Keeps a build's `minimumBuild` as the server floor of the keys that signed it, when it is higher than the one kept. */
  #raiseServerFloor(record: { minimumBuild?: number; identity: { signers: string[] } }) {
    const { minimumBuild } = record;
    if (typeof minimumBuild !== "number") return;
    const floors = this.#serverFloors();
    const key = signersKey(record.identity.signers);
    if (minimumBuild > (floors[key] ?? 0)) this.ctx.storage.kv.put("server-floors", { ...floors, [key]: minimumBuild });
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
      ({ secrets: values, iat } = await verifySecrets(body, did, { fetcher: didFetcher(this.env, this.ctx.exports) }));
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
   * its definition gives the client id (`name`, "GOOGLE_CLIENT_ID"): { id, secret? }, sealed as the secrets are, bound to
   * this store, the person and the name, with the token URL and authorize origin it was given for. Undefined when none
   * was given.
   */
  async oauthConfig(owner: string, name: string): Promise<{ id: string; secret?: string; token: string; authorize: string } | undefined> {
    const key = this.#oauthKey(owner, name);
    const row = this.ctx.storage.kv.get<Sealed>(key);
    if (!row) return undefined;
    return JSON.parse(await openKey(this.env, key, row, this.#oauthPlace(key))) as { id: string; secret?: string; token: string; authorize: string };
  }

  /** Keeps (or, with null, forgets) the OAuth client `owner` gives this app under `name`. */
  async setOauthConfig(owner: string, name: string, client: { id: string; secret?: string; token: string; authorize: string } | null): Promise<void> {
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

  /**
   * Verifies a signed bundle (sandbox rules, with the DID's keys as they are
   * now) and stores it by its hash (verify.ts bundleHash). Storing changes no
   * instance: each instance decides on its own upgrades (AppRunner).
   */
  async put(bytes: Uint8Array, did: string, { frontendOnly = false, list, by = "" }: { frontendOnly?: boolean; list?: number; by?: string } = {}): Promise<Deployed> {
    const result = await verifyDeploy(bytes, undefined, { fetcher: didFetcher(this.env, this.ctx.exports), frontendOnly });
    return this.#keep(result, did, bytes, list, by);
  }

  /**
   * Stores a verified bundle: into BUNDLES, where it is served, before it is recorded, so a recorded bundle is always
   * there. Kept here: its record and its backend's code. `bundle` is its bytes, or, for one sent in parts, the size of
   * its object staged in BLOBS. With `list` (an App Store upload: when its publisher signed it), one the feed would refuse is refused before anything
   * is kept. `by`: the signed-in person whose upload it is, for their storage.
   */
  async #keep(result: Omit<DeployResult, "bundle">, did: string, bundle: Uint8Array | number, list?: number, by = ""): Promise<Deployed> {
    if (result.record.did !== did) throw new DeployError(`This bundle is ${result.record.did}, not ${did}.`, "wrong-app");
    if (list) this.#listable({ build: result.record.build, hash: result.record.bundleHash });
    const existing = this.get(result.record.bundleHash);
    if (existing) return existing;
    const { bundleHash: hash, build } = result.record;
    this.#notRemoved(hash, build, list);
    if (this.#full()) await this.#makeRoom(did);
    // Another put of the same build may write it too: either copy is this build, signed for this DID.
    if (!this.get(result.record.bundleHash) && !this.#full()) await this.#publish(did, result.record.bundleHash, bundle);
    // The same bundle sent several times at once (LiveWorkers reading one feed): another put may have stored it, or
    // made the room, while this one awaited the verify or the prune. Nothing awaits from here on, so these checks and
    // the insert can't race.
    const stored = this.get(result.record.bundleHash);
    if (stored) return stored;
    try {
      // The app was taken out while this one was on its way.
      this.#notRemoved(hash, build, list);
    } catch (e) {
      await this.env.BUNDLES.delete(bundleObject(did, hash));
      throw e;
    }
    if (this.#full()) throw new DeployError(`The cloud keeps at most ${LIMITS.bundlesPerApp} versions of an app.`, "quota", 507);
    const { record } = result;
    this.#write(record.bundleHash, "code", new TextEncoder().encode(result.code));
    if (result.serverCode !== undefined) this.#write(record.bundleHash, "server", new TextEncoder().encode(result.serverCode));
    this.ctx.storage.sql.exec(
      // The table's version and created columns stay for old rows; the record holds both (version, deployedAt).
      `INSERT INTO bundles (hash, record) VALUES (?, ?)`,
      record.bundleHash,
      JSON.stringify(record),
    );
    if (by) {
      this.ctx.storage.sql.exec(`INSERT OR REPLACE INTO uploaded (hash, user, bytes) VALUES (?, ?, ?)`, record.bundleHash, by, typeof bundle === "number" ? bundle : bundle.length);
      this.#tellUploaded([by]);
    }
    this.#raiseServerFloor(record);
    log("bundle-stored", { app: did, hash: record.bundleHash.slice(0, 16), version: record.version });
    return record;
  }

  /** Whether this build was stored when its publisher took the app out of the App Store (remove). */
  #isRemoved(hash: string): boolean {
    return this.ctx.storage.kv.get<string[]>("store-removed")?.includes(hash) ?? false;
  }

  /**
   * Throws for a build from before its publisher took the app out: one stored then; the publisher's own upload signed
   * before that (`list`: when); anyone else's, no newer than the feed was. A copy somebody has doesn't bring it back.
   */
  #notRemoved(hash: string, build: number | undefined, list: number | undefined): void {
    const kv = this.ctx.storage.kv;
    const before = list !== undefined ? list <= (kv.get<number>("store-removed-at") ?? 0) : build !== undefined && build <= (kv.get<number>("store-floor") ?? 0);
    if (before || this.#isRemoved(hash)) throw new DeployError("The app's publisher took this version out of Alto. Update the app to go on.", "removed", 410);
  }

  /** Tells each uploader's Workspace what their builds here take now (person-storage.ts), best effort: the next one says it anew. */
  #tellUploaded(users: string[]) {
    for (const user of new Set(users)) {
      const bytes = this.ctx.storage.sql.exec(`SELECT coalesce(sum(bytes), 0) AS n FROM uploaded WHERE user = ?`, user).one().n as number;
      this.ctx.waitUntil(this.ctx.exports.Workspace.getByName(user).storageSet(user, "builds", this.ctx.id.toString(), bytes).catch(() => {}));
    }
  }
  /** Forgets a build whose bytes are deleted. */
  #dropBuild(hash: string) {
    const sql = this.ctx.storage.sql;
    for (const t of ["chunks", "bundles"]) sql.exec(`DELETE FROM ${t} WHERE hash = ?`, hash);
    this.#tellUploaded(sql.exec(`DELETE FROM uploaded WHERE hash = ? RETURNING user`, hash).toArray().map((r) => r.user as string));
  }

  /** Puts a verified bundle in BUNDLES: its bytes, or, for one sent in parts, its object in BLOBS as a stream. */
  async #publish(did: string, hash: string, bundle: Uint8Array | number) {
    const bundles = this.env.BUNDLES;
    if (typeof bundle !== "number") {
      await bundles.put(bundleObject(did, hash), bundle, { httpMetadata: BUNDLE_HTTP });
      return;
    }
    const staged = await this.env.BLOBS.get(bundleKey(did, hash));
    if (!staged) throw new DeployError("This cloud lost the bundle's parts: send it again.", "bad-parts", 503);
    await bundles.put(bundleObject(did, hash), staged.body.pipeThrough(new (globalThis as any).FixedLengthStream(staged.size)), { httpMetadata: BUNDLE_HTTP });
  }

  /**
   * A bundle over 32 MB comes in parts, an R2 multipart upload, and is never held whole. This starts one, from the bundle's first bytes: its head, which must be signed by a key the
   * DID lists now. So only the publisher's signature starts an upload, as it is the only credential of a whole one.
   * No `upload` in the answer: the store holds this bundle already.
   *
   * A signed head is public once its build is, so it alone must not open room. Into the App Store, where no sign-in
   * stands behind the upload, the sender proves it holds a key the DID lists now: `proof`, a signature made for this
   * upload in the last PROOF_MS (partsProof), and the build must be above the live one, as the publish itself
   * demands. Anywhere else the upload is `by` a signed-in person. Each opener has room of its own: one upload per
   * bundle (a new one ends the last), UPLOADS_OPEN per app, MAX_PARTS_BUNDLE_BYTES in all, so nobody holds the
   * publisher's. An upload takes only the parts its declared size has, stays open UPLOAD_IDLE_MS past its last part
   * and UPLOAD_MS at most; one that ends unfinished is aborted, which drops its parts (#endUploads).
   */
  async beginParts(head: Uint8Array, size: number, did: string, by: string, proof?: { at: number; signature: Uint8Array }): Promise<{ hash: string; upload?: string; partBytes: number }> {
    const bucket = this.env.BLOBS;
    if (!Number.isSafeInteger(size) || size < head.length) throw new DeployError("Say the bundle's size: ?size=<bytes>.", "bad-request");
    if (size > MAX_PARTS_BUNDLE_BYTES) throw new DeployError(`The bundle is over ${MAX_PARTS_BUNDLE_BYTES >> 30} GB.`, "too-big", 413);
    const now = Date.now();
    if (!by && !(proof && Math.abs(now - proof.at) <= PROOF_MS)) throw new DeployError("Sign the upload with the app's key, now (pnpm app publish does).", "no-proof", 403);
    const checked = await verifyPartsHead(
      { read: async (start, end) => head.subarray(start, end) },
      didFetcher(this.env, this.ctx.exports),
      by ? undefined : { texts: (hash) => partsProofs(did, size, hash, proof!.at), signature: proof!.signature },
    );
    if (checked.did !== did) throw new DeployError(`This bundle is ${checked.did}, not ${did}.`, "wrong-app");
    if (this.get(checked.hash)) return { hash: checked.hash, partBytes: BUNDLE_PART_BYTES };
    this.#notRemoved(checked.hash, checked.build, by ? undefined : proof!.at);
    if (!by) this.#listable(checked);
    const mine = (u: OpenUpload) => u.by === by;
    await this.#endUploads((u) => (mine(u) && u.hash === checked.hash) || uploadEnds(u) <= now);
    // Nothing awaits between this check and the upload's write below but the create, after which it is checked again.
    const room = () => {
      const open = this.#uploads().filter(mine);
      return open.length < UPLOADS_OPEN && open.reduce((n, u) => n + u.size, size) <= MAX_PARTS_BUNDLE_BYTES && !open.some((u) => u.hash === checked.hash);
    };
    const busy = () => new DeployError(`Other uploads of this app are still open. Try again when they finish, or in ${UPLOAD_IDLE_MS / 60_000} minutes.`, "busy", 503);
    if (!room()) throw busy();
    const upload = await bucket.createMultipartUpload(bundleKey(did, checked.hash));
    if (!room()) {
      await upload.abort().catch(() => {});
      throw busy();
    }
    this.ctx.storage.kv.put("uploads", [...this.#uploads(), { did, hash: checked.hash, by, upload: upload.uploadId, size, begun: now, at: now }]);
    await this.#arm();
    return { hash: checked.hash, upload: upload.uploadId, partBytes: BUNDLE_PART_BYTES };
  }

  /** The uploads in parts that are open (beginParts). */
  #uploads(): OpenUpload[] {
    return this.ctx.storage.kv.get<OpenUpload[]>("uploads") ?? [];
  }

  /** Ends the open uploads `which` picks: forgotten first, so no part or finish is taken for them, then aborted in R2, which drops their parts. */
  async #endUploads(which: (u: OpenUpload) => boolean) {
    const open = this.#uploads();
    const gone = open.filter(which);
    if (!gone.length) return;
    this.ctx.storage.kv.put("uploads", open.filter((u) => !gone.includes(u)));
    for (const u of gone) await this.env.BLOBS.resumeMultipartUpload(bundleKey(u.did, u.hash), u.upload).abort().catch(() => {});
  }

  /**
   * Whether part `n` belongs to an open upload: the one begun for this bundle, in time, and within its declared size.
   * A part that does keeps the upload open: it ends UPLOAD_IDLE_MS after its last.
   */
  partOpen(hash: string, upload: string, n: number): boolean {
    const open = this.#uploads();
    const u = open.find((x) => x.hash === hash && x.upload === upload);
    const now = Date.now();
    if (!u || uploadEnds(u) <= now || n < 1 || n > Math.ceil(u.size / BUNDLE_PART_BYTES)) return false;
    u.at = now;
    this.ctx.storage.kv.put("uploads", open);
    return true;
  }

  /** The bundles being checked now (putParts), by hash: one at a time, so a check never reads another upload's object. */
  #checking = new Set<string>();

  /**
   * Ends an upload in parts: R2 puts the parts together, and the object is checked where it lies, by ranges
   * (verifyDeployRange): the head's signatures and the DID's keys, then every file read and checked against the hash
   * the head lists (a big one hashed as a stream). Only then is it recorded, and only a
   * recorded bundle is served; one that fails is deleted. An object is written only here, under #checking and with no
   * record, so a stored bundle is never replaced.
   */
  async putParts(did: string, hash: string, uploadId: string | undefined, etags: string[], { frontendOnly = false, list, proven, by = "" }: { frontendOnly?: boolean; list?: number; proven?: () => Promise<boolean>; by?: string } = {}): Promise<Deployed> {
    const bucket = this.env.BLOBS;
    const key = bundleKey(did, hash);
    const existing = this.get(hash);
    if (existing) {
      if (uploadId) await bucket.resumeMultipartUpload(key, uploadId).abort().catch(() => {});
      // A stored build is listed only by its publisher: any signed build is stored by hash, and public once it is.
      if (list && !(await proven?.())) throw new DeployError("Sign the upload with the app's key, now (pnpm app publish does).", "no-proof", 403);
      return existing;
    }
    // An upload ends where it began, by whoever began it: into the App Store only one the publisher's proof opened
    // (beginParts), never a signed-in person's upload of a build the cloud doesn't list.
    const opened = this.#uploads().find((u) => u.hash === hash && u.upload === uploadId);
    if (!uploadId || !opened || opened.by !== by || !this.partOpen(hash, uploadId, etags.length)) throw new DeployError("That upload isn't open: start it again.", "no-upload", 503);
    if (this.#checking.has(hash)) throw new DeployError("This bundle is being checked already. Try again in a moment.", "busy", 503);
    this.#checking.add(hash);
    // Finishing ends the upload either way: R2 completes it, or it is aborted with its parts.
    this.ctx.storage.kv.put("uploads", this.#uploads().filter((u) => u.upload !== uploadId));
    try {
      let size: number;
      try {
        ({ size } = await bucket.resumeMultipartUpload(key, uploadId).complete(etags.map((etag, i) => ({ partNumber: i + 1, etag }))));
      } catch (e) {
        await bucket.resumeMultipartUpload(key, uploadId).abort().catch(() => {});
        throw new DeployError(`These parts don't make a bundle: ${e instanceof Error ? e.message : String(e)}`, "bad-parts", 503);
      }
      try {
        if (size > MAX_PARTS_BUNDLE_BYTES) throw new DeployError(`The bundle is over ${MAX_PARTS_BUNDLE_BYTES >> 30} GB.`, "too-big", 413);
        const read = async (start: number, end: number) => {
          if (start >= size) return new Uint8Array(0);
          const o = await bucket.get(key, { range: { offset: start, length: Math.min(end, size) - start } });
          return new Uint8Array(await o!.arrayBuffer());
        };
        const result = await verifyDeployRange({ read }, { fetcher: didFetcher(this.env, this.ctx.exports), frontendOnly });
        if (result.record.bundleHash !== hash) throw new DeployError("This is not the bundle the upload was started for.", "verify");
        return await this.#keep(result, did, size, list, by);
      } finally {
        // Copied to BUNDLES once verified, or not recorded (it failed a check, or the same bundle came whole meanwhile):
        // either way nothing reads the staged object again.
        await bucket.delete(key).catch(() => {});
      }
    } finally {
      this.#checking.delete(hash);
    }
  }

  #full(): boolean {
    return (this.ctx.storage.sql.exec(`SELECT count(*) AS n FROM bundles`).one().n as number) >= LIMITS.bundlesPerApp;
  }

  /**
   * The App Store's feed of this store's builds, newest first. With `did`, only the builds signed as it: after a move
   * (did-alias.ts) one store holds builds of both DIDs, and each DID's feed lists its own.
   */
  published(did?: string): Upload[] {
    const feed = this.ctx.storage.kv.get<Upload[]>("store-feed") ?? [];
    return did === undefined ? feed : feed.filter((u) => (this.get(u.hash)?.did ?? did) === did);
  }

  // Only the catalog instance uses these. A cold index asks each listed store once. A publish/removal invalidates
  // just its own row, including a read that was still in flight. A missed invalidation expires on its own.
  #readingHeads = new Map<string, Promise<void>>();

  async catalogHeads(dids: string[]): Promise<Record<string, Upload>> {
    const kv = this.ctx.storage.kv;
    const out: Record<string, Upload> = {};
    await Promise.all(dids.map(async (did) => {
      const key = "head:" + did;
      const cached = kv.get<{ at: number; head?: Upload }>(key);
      if (cached && Date.now() - cached.at < CATALOG_MAX_AGE) {
        if (cached.head) out[did] = cached.head;
        return;
      }
      let read = this.#readingHeads.get(did);
      if (!read) {
        const feed: Promise<Upload[]> = storageDid(this.ctx.exports, did).then((kept) => appStore(this.ctx.exports, kept).published(did));
        read = feed.then((feed) => {
          if (this.#readingHeads.get(did) === read) kv.put(key, { at: Date.now(), head: feed[0] });
        }).finally(() => {
          if (this.#readingHeads.get(did) === read) this.#readingHeads.delete(did);
        });
        this.#readingHeads.set(did, read);
      }
      // If an app is unavailable its Open can use its ordinary feed.
      try { await read; } catch { return; }
      const head = kv.get<{ head?: Upload }>(key)?.head;
      if (head) out[did] = head;
    }));
    return out;
  }

  forgetHead(did: string) {
    this.#readingHeads.delete(did);
    this.ctx.storage.kv.delete("head:" + did);
  }

  #feedChanged(did: string) {
    this.ctx.waitUntil(this.ctx.exports.AppStore.getByName(STORE_CATALOG).forgetHead(did));
  }

  /**
   * Throws unless the feed takes this build: it has one, above the live build's, or it is the live build again (a retry).
   * After a removal, above the last build it listed: installed copies never go down a build.
   */
  #listable({ build, hash }: { build?: number; hash: string }): number {
    if (build === undefined) throw new DeployError("An App Store build needs alto.build in its manifest.", "no-build");
    const head = this.published()[0];
    const live = Math.max(head?.build ?? 0, this.ctx.storage.kv.get<number>("store-floor") ?? 0);
    if (head?.hash !== hash && build <= live) throw new DeployError(`Build ${build} isn't newer than build ${live}, the newest the App Store has listed.`, "not-newer", 409);
    return build;
  }

  /** How many files this store has, the ones in Trash too: what a move would leave behind in it (did-moves.ts). */
  fileCount(): number {
    return Number(this.ctx.storage.sql.exec(`SELECT count(*) AS n FROM rooms`).one().n);
  }

  /** The newest build this store lists for `did`, whole, for the store its app moved to (join). */
  newestListed(did: string): { upload: Upload; record: Deployed; code: Uint8Array; server?: Uint8Array } | null {
    const upload = this.published(did)[0];
    const record = upload && this.get(upload.hash);
    const code = record && this.#read(record.bundleHash, "code");
    return record && code ? { upload, record, code, server: this.#read(record.bundleHash, "server") } : null;
  }

  /**
   * `did` is this app's DID now: takes over the newest build published under it before the move (did-alias.ts
   * storeOf), as it was listed, with its record and its backend's code; its bytes are public under `did` already. Once,
   * and only while this store lists nothing of `did`'s. Not one older than what the app runs here: a device that moved to
   * it would step back, so it waits for the next publish instead. Throws while a full store has no room for it: asked again.
   */
  async join(did: string): Promise<void> {
    const kv = this.ctx.storage.kv;
    if (kv.get(`joined:${did}`)) return;
    const none = () => !this.published(did).length;
    const theirs = none() ? ((await setAside(this.ctx.exports, did).newestListed(did)) as ReturnType<AppStore["newestListed"]>) : null;
    const wanted = () => {
      const here = this.latest();
      return !!theirs && !this.#isRemoved(theirs.record.bundleHash) && none() && !(here && releaseLess(releaseOf(theirs.record), releaseOf(here)));
    };
    if (wanted() && this.#full()) await this.#makeRoom(did);
    // Read again: another join or a publish may have come meanwhile.
    if (kv.get(`joined:${did}`)) return;
    if (theirs && wanted()) {
      if (this.#full()) throw new Error("The store is full, and none of its builds could go.");
      const { upload, record, code, server } = theirs;
      this.#write(record.bundleHash, "code", code);
      if (server) this.#write(record.bundleHash, "server", server);
      this.ctx.storage.sql.exec(`INSERT OR IGNORE INTO bundles (hash, record) VALUES (?, ?)`, record.bundleHash, JSON.stringify(record));
      this.#raiseServerFloor(record);
      kv.put("store-feed", [upload, ...this.published()].slice(0, STORE_FEED_KEPT));
      this.#feedChanged(did);
      log("store-joined", { app: did, build: upload.build, hash: upload.hash.slice(0, 16) });
    }
    kv.put(`joined:${did}`, true);
  }

  /** Puts a stored build at the head of the App Store's feed. */
  #list(record: Deployed, did: string, signedAt: number): Upload {
    this.#notRemoved(record.bundleHash, record.build, signedAt);
    const feed = this.published();
    const upload = { version: record.version, build: this.#listable({ build: record.build, hash: record.bundleHash }), hash: record.bundleHash };
    if (feed[0]?.hash === upload.hash) return feed[0];
    this.ctx.storage.kv.put("store-feed", [upload, ...feed].slice(0, STORE_FEED_KEPT));
    this.#feedChanged(did);
    log("store-published", { app: did, build: upload.build, hash: upload.hash.slice(0, 16) });
    return upload;
  }

  /**
   * Takes the app out of the App Store (DELETE /store/<DID>): its feed, and every build it holds with its bytes. Its
   * publisher asks: a key the DID's document lists now signed removalProof(did, at) as `signature`, within PROOF_MS
   * (signedByDid, as for an upload). So an app is removed before its DID document goes. Refused while the app has files:
   * their LiveWorkers run its builds.
   *
   * What goes is noted before the first await of the deleting, so from then on none of it is there for anyone, an upload
   * on its way included (get, #notRemoved), and one that fails partway is finished by a new one.
   */
  async remove(did: string, at: number, signature: Uint8Array): Promise<{ removed: number } | { error: string; message: string; status: number }> {
    const sql = this.ctx.storage.sql;
    // The DID's keys as its document lists them now, as for an upload; never keys seen on stored builds, which anyone's
    // upload can bring, and no cached list when the document doesn't answer.
    const ok = Math.abs(Date.now() - at) <= PROOF_MS && (await signedByDid(did, removalProof(did, at), signature, didFetcher(this.env, this.ctx.exports)));
    if (!ok) return { error: "no-proof", message: "Sign the removal, now, with a key the app's DID lists.", status: 403 };
    // What a DID that moved here had published before its move is in a store of its own still, its bytes public too.
    const kept = await storageDid(this.ctx.exports, did);
    const aside = (await didBatch(this.ctx.exports).allDids(kept)).filter((d) => d !== kept).map((d) => setAside(this.ctx.exports, d));
    const theirs: string[] = (await Promise.all(aside.map((s): Promise<string[]> => s.buildHashes()))).flat();
    // Nothing awaits from here to the first delete.
    // Each proof removes once: one no later than the last removal's (the same proof, seen and sent again after the app
    // was published anew) is spent.
    const spent = this.ctx.storage.kv.get<number>("store-removed-at") ?? 0;
    if (at <= spent) return { error: "no-proof", message: "This removal's proof was used already: sign a new one.", status: 403 };
    if ((sql.exec(`SELECT count(*) AS n FROM rooms`).one().n as number) > 0) return { error: "in-use", message: "Can't remove this app while any of its files are in the cloud, Trash included.", status: 409 };
    const records = sql.exec(`SELECT record FROM bundles`).toArray().map((r) => JSON.parse(r.record as string) as Deployed);
    this.ctx.storage.kv.put("store-removed-at", at);
    const removed = new Set([...records.map((r) => r.bundleHash), ...theirs]);
    this.ctx.storage.kv.put("store-removed", [...new Set([...(this.ctx.storage.kv.get<string[]>("store-removed") ?? []), ...removed])]);
    const head = this.published()[0];
    if (head?.build !== undefined) this.ctx.storage.kv.put("store-floor", Math.max(head.build, this.ctx.storage.kv.get<number>("store-floor") ?? 0));
    // The builds go, their server floor stays (serverCode): rows stored before it was kept, too.
    for (const r of records) this.#raiseServerFloor(r);
    this.ctx.storage.kv.delete("store-feed");
    this.#feedChanged(did);
    await this.#endUploads(() => true);
    for (const { did: of, bundleHash: hash } of records) {
      await this.env.BUNDLES.delete(bundleObject(of, hash));
      this.#dropBuild(hash);
    }
    let unreachable = 0;
    for (const store of aside) unreachable += (await store.dropBuilds()).files;
    log("store-removed", { app: did, n: removed.size, ...(unreachable ? { unreachable } : {}) });
    return { removed: removed.size };
  }

  /** The builds this store holds. */
  buildHashes(): string[] {
    return this.ctx.storage.sql.exec(`SELECT hash FROM bundles`).toArray().map((r) => r.hash as string);
  }

  /** Deletes the builds of a store set aside by a move (did-alias.ts setAside), with their bytes: its app was removed. `files`: those made there before the move, out of reach since (did-moves.ts), which it doesn't wait for. */
  async dropBuilds(): Promise<{ files: number }> {
    const sql = this.ctx.storage.sql;
    const records = sql.exec(`SELECT record FROM bundles`).toArray().map((r) => JSON.parse(r.record as string) as Deployed);
    for (const { did: of, bundleHash: hash } of records) {
      await this.env.BUNDLES.delete(bundleObject(of, hash));
      this.#dropBuild(hash);
    }
    this.ctx.storage.kv.delete("store-feed");
    return { files: this.fileCount() };
  }

  /**
   * The store is full: deletes the lowest builds no LiveWorker of the app
   * runs or waits to approve (each one, in Trash too, is asked), the App
   * Store's feed doesn't list and that aren't Mint's production (Mint is
   * asked), down to BUNDLES_AFTER_PRUNE, so
   * an app that ships often keeps taking new builds. The newest
   * BUNDLES_KEPT_NEWEST always stay. Nothing is deleted when a LiveWorker
   * or Mint didn't answer, or when another put made the room meanwhile.
   */
  async #makeRoom(did: string): Promise<void> {
    const sql = this.ctx.storage.sql;
    // The build's DID, which after a move is the app's new one: its files are under the DID its data is kept by.
    const kept = await storageDid(this.ctx.exports, did);
    const inUse = new Set<string>();
    const rooms = sql.exec(`SELECT class, name FROM rooms`).toArray();
    try {
      for (let i = 0; i < rooms.length; i += 8) {
        const hashes = await Promise.all(
          rooms.slice(i, i + 8).map((r): Promise<string[]> => {
            const target: InstanceTarget = { kind: "actor", className: r.class as string, name: r.name as string, path: "/" };
            return appRunner(this.ctx.exports, kept, target).platformBundlesInUse();
          }),
        );
        for (const h of hashes.flat()) inUse.add(h);
      }
      // The App Store's feed lists these.
      for (const u of this.published()) inUse.add(u.hash);
      // Mint's production feed and catalog link this one (a Mint app is frontend-only: no LiveWorker runs it).
      for (const h of await mintBundlesInUse(this.ctx.exports, this.env, did)) inUse.add(h);
    } catch (e) {
      log("bundle-prune-error", { app: did, message: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (!this.#full()) return;
    const bundles = sql
      .exec(`SELECT hash, record FROM bundles`)
      .toArray()
      .map((r) => {
        const record = JSON.parse(r.record as string) as Deployed;
        return { hash: r.hash as string, did: record.did, release: releaseOf(record), minimumBuild: record.minimumBuild, identity: record.identity };
      })
      .sort((a, b) => compareReleases(a.release, b.release));
    const old = bundles.slice(0, Math.max(0, bundles.length - BUNDLES_KEPT_NEWEST)).filter((b) => !inUse.has(b.hash));
    const go = old.slice(0, Math.max(0, bundles.length - BUNDLES_AFTER_PRUNE));
    for (const b of go) {
      this.#raiseServerFloor(b);
      // Under the DID it is a build of: a moved app's from before are the old one's.
      await this.env.BUNDLES.delete(bundleObject(b.did, b.hash));
      this.#dropBuild(b.hash);
    }
    if (go.length) log("bundles-pruned", { app: did, n: go.length, builds: go.map((b) => releaseLabel(b.release)) });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const did = url.searchParams.get("did") ?? "";
    // A bundle whole (/put, ?publish for the store), or in parts (/parts: its first bytes start an upload, ?hash ends one); with
    // ?publish, into the App Store's feed too.
    if (request.method === "POST" && (url.pathname === "/put" || url.pathname === "/parts")) {
      const publish = url.searchParams.has("publish");
      const hash = url.searchParams.get("hash");
      const parts = url.pathname === "/parts";
      const body = parts && hash ? undefined : await readRequestCapped(request, parts ? MAX_HEAD : BUNDLE_MAX_BYTES);
      if (body === undefined && !(parts && hash)) return fail("too-big", parts ? "Send only the bundle's first bytes: its head." : "The bundle is over 32 MB: send it in parts.", 413);
      const q = url.searchParams;
      let signature: Uint8Array | undefined;
      try {
        signature = fromBase64(q.get("sig") ?? "");
      } catch {
        /* no proof */
      }
      const at = Number(q.get("at"));
      const proof = signature?.length && Number.isSafeInteger(at) && at > 0 ? { at, signature } : undefined;
      if (publish && !proof) return fail("no-proof", "Sign the upload with the app's key, now (pnpm app publish does).", 403);
      // Into the App Store, the sender holds a key the DID lists now (partsProof over the bundle's size and hash, within PROOF_MS).
      const proven = async (size: number, hash: string) => {
        if (!proof || Math.abs(Date.now() - proof.at) > PROOF_MS) return false;
        for (const text of partsProofs(did, size, hash, proof.at)) {
          if (await signedByDid(did, text, proof.signature, didFetcher(this.env, this.ctx.exports))) return true;
        }
        return false;
      };
      // A bundle sent whole: its build hash (an unsigned one: put refuses it).
      const wholeHash = async (bytes: Uint8Array) => {
        try {
          return hex(parseHead(bytes).list.hash);
        } catch {
          return "";
        }
      };
      try {
        if (parts && !hash) return json(await this.beginParts(body!, Number(q.get("size")), did, publish ? "" : (q.get("by") ?? ""), proof));
        let record: Deployed;
        if (parts) {
          const etags = (await jsonBody(request)) as unknown;
          if (!BUNDLE_HASH.test(hash!) || !Array.isArray(etags) || etags.some((e) => typeof e !== "string")) return fail("bad-request", "Send the parts' etags, in order.", 400);
          record = await this.putParts(did, hash!, q.get("upload") ?? undefined, etags as string[], { frontendOnly: publish, list: publish ? proof!.at : undefined, proven: () => proven(Number(q.get("size")), hash!), by: publish ? "" : (q.get("by") ?? "") });
        } else {
          if (publish && !(await proven(body!.length, await wholeHash(body!)))) return fail("no-proof", "Sign the upload with the app's key, now (pnpm app publish does).", 403);
          record = await this.put(body!, did, { frontendOnly: publish, list: publish ? proof!.at : undefined, by: publish ? "" : (q.get("by") ?? "") });
        }
        if (publish) return json(this.#list(record, did, proof!.at));
        return json({ hash: record.bundleHash, version: record.version, build: record.build });
      } catch (e) {
        if (e instanceof DeployError) return fail(e.code, e.message, e.status);
        // No check said no: something here failed, and the same upload may go through the next time.
        return fail("deploy", e instanceof Error ? e.message : String(e), 503);
      }
    }
    return fail("not-found", "Not found", 404);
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
