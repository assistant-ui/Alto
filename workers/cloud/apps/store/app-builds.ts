import { appRunner, appStore, didBatch, storageDid, setAside } from "../../identity/did/did-alias";
import type { DurableObjectState } from "cloudflare:workers";
import type { Upload } from "../../../dashboard/store-uploads";
import { BUNDLE_MAX_BYTES } from "../../../../packages/app-bundle/src/swbn/updates";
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
import { bundleObject } from "../../../../packages/protocol/src/bundle-url";
import { partsProofs, PROOF_MS, removalProof } from "../../../../packages/app-bundle/src/swbn/parts";
import { MAX_HEAD, parseHead } from "../../../../packages/app-bundle/src/swbn/range";
import { BUNDLE_HASH } from "../../../../packages/app-bundle/src/swbn/integrity";
import { hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { compareReleases, releaseLabel } from "../../../../packages/app-bundle/src/swbn/release";
import { canOpenCached, checkIdentity, IdentityError, KEYS_RECHECK_MS, PublisherUnavailableError, type VerifiedIdentity } from "../../../../packages/app-bundle/src/swbn/identity";
import { type InstanceTarget } from "../../routing";
import { readRequestCapped } from "../../platform/bodies";
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys";
import { fail, json } from "../../answers";
import { mintBundlesInUse } from "../publishing/mint";
import { FROM_MINT } from "../../../dashboard/app-moves";
import { STORE_CATALOG } from "../../names";
import { BUNDLE_HTTP, bundleKey } from "./bundles";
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

/** Prune from 50 builds down to 40. When more must stay, ask the files again after ten more builds. */
const BUNDLES_AFTER_PRUNE = 40;
const PRUNE_INTERVAL = 10;

/** The newest builds a store never prunes: pages a few builds behind still find theirs. */
const BUNDLES_KEPT_NEWEST = 10;

/** The App Store uploads an app's feed lists (AppStore.fetch's /put?publish). */
const STORE_FEED_KEPT = 5;

const CATALOG_MAX_AGE = 10 * 60 * 1000;

const CHUNK = 1024 * 1024;

/** The uploads in parts one opener may have open at once, of an app. */
const UPLOADS_OPEN = 2;

/** A server floor's key (AppStore server-floors): the keys that signed the build that set it, sorted, as JSON. */
const signersKey = (signers: string[]) => JSON.stringify([...signers].sort());

/** Why a stored build may not run (AppStore keysHold), as its caller answers. */
export type KeysRefusal = { error: string; message: string; status: number };

/** When an open upload ends unfinished. */
const uploadEnds = (u: OpenUpload) => Math.min(u.at + UPLOAD_IDLE_MS, u.begun + UPLOAD_MS);

export class AppBuilds {
  private readonly ctx: DurableObjectState;
  private readonly env: Env;
  readonly #arm: () => Promise<void>;

  constructor(ctx: DurableObjectState, env: Env, arm: () => Promise<void>) {
    this.ctx = ctx;
    this.env = env;
    this.#arm = arm;
  }

  uploadDeadlines() {
    return this.#uploads().map(uploadEnds);
  }

  expireUploads(now: number) {
    return this.#endUploads((u) => uploadEnds(u) <= now);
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
    const removed = this.ctx.storage.kv.get<string[]>("store-removed") ?? [];
    // Builds are positive integers. Pre-build records tie at zero, oldest row first.
    const [row] = this.ctx.storage.sql.exec(
      `SELECT record FROM bundles WHERE hash NOT IN (SELECT value FROM json_each(?))
       ORDER BY coalesce(json_extract(record, '$.build'), 0) DESC, rowid LIMIT 1`,
      JSON.stringify(removed),
    ).toArray();
    return row ? storedDeployed(JSON.parse(row.record as string) as Deployed) : null;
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
   * Whether a stored build may still run, by the sandbox's rule for a copy it keeps (canOpenCached,
   * checkKeys): asked before its server runs (serverCode) and before a LiveWorker starts or calls it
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
   * lists a signer; when it lists none, a read time of 0, as the sandbox keeps a confirmed removal (watchKeys), so a DID that then can't be read doesn't run it again; nothing when it can't be read.
   */
  async #readKeys(record: Deployed): Promise<void> {
    let identity: VerifiedIdentity;
    try {
      identity = await checkIdentity(record.did, record.identity.signers, { fetcher: didFetcher(this.ctx.exports) });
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

  /**
   * Verifies a signed bundle (sandbox rules, with the DID's keys as they are
   * now) and stores it by its hash (bundleHash). Storing changes no
   * instance: each instance decides on its own upgrades (AppRunner).
   */
  async put(bytes: Uint8Array, did: string, { frontendOnly = false, list, by = "" }: { frontendOnly?: boolean; list?: number; by?: string } = {}): Promise<Deployed> {
    const result = await verifyDeploy(bytes, undefined, { fetcher: didFetcher(this.ctx.exports), frontendOnly });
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
    if (this.#pruneDue()) await this.#prune(did);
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
    log("bundle-stored", { app: did, hash: record.bundleHash.slice(0, 16), version: record.version, screens: record.screens?.length });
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

  /** Tells each uploader's Workspace what their builds here take now, best effort: the next one says it anew. */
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
      didFetcher(this.ctx.exports),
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
        const result = await verifyDeployRange({ read }, { fetcher: didFetcher(this.ctx.exports), frontendOnly });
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

  #bundleCount(): number {
    return this.ctx.storage.sql.exec(`SELECT count(*) AS n FROM bundles`).one().n as number;
  }

  #full(): boolean {
    return this.#bundleCount() >= LIMITS.bundlesPerApp;
  }

  #pruneDue(): boolean {
    const at = this.ctx.storage.kv.get<number>("prune-at") ?? BUNDLES_AFTER_PRUNE + PRUNE_INTERVAL;
    return this.#bundleCount() >= Math.min(at, LIMITS.bundlesPerApp);
  }

  // Concurrent uploads share one scan. At the hard limit every attempt checks for newly available room.
  #pruning?: Promise<void>;
  #prune(did: string): Promise<void> {
    return (this.#pruning ??= this.#makeRoom(did)
      .catch((e) => log("bundle-prune-error", { app: did, message: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        this.#pruning = undefined;
        this.ctx.storage.kv.put("prune-at", Math.max(BUNDLES_AFTER_PRUNE, this.#bundleCount()) + PRUNE_INTERVAL);
      }));
  }

  /**
   * The App Store's feed of this store's builds, newest first. With `did`, only the builds signed as it: after a move
   * one store holds builds of both DIDs, and each DID's feed lists its own.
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

  /** How many files this store has, the ones in Trash too: what a move would leave behind in it. */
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
   * `did` is this app's DID now: takes over the newest build published under it before the move (storeOf), as it was listed, with its record and its backend's code; its bytes are public under `did` already. Once,
   * and only while this store lists nothing of `did`'s. Not one older than what the app runs here: a device that moved to
   * it would step back, so it waits for the next publish instead. Throws while a full store has no room for it: asked again.
   */
  async join(did: string): Promise<void> {
    const kv = this.ctx.storage.kv;
    if (kv.get(`joined:${did}`)) return;
    const none = () => !this.published(did).length;
    const theirs = none() ? ((await setAside(this.ctx.exports, did).newestListed(did)) as ReturnType<AppBuilds["newestListed"]>) : null;
    const wanted = () => {
      const here = this.latest();
      return !!theirs && !this.#isRemoved(theirs.record.bundleHash) && none() && !(here && releaseLess(releaseOf(theirs.record), releaseOf(here)));
    };
    if (wanted() && this.#pruneDue()) await this.#prune(did);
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
    const ok = Math.abs(Date.now() - at) <= PROOF_MS && (await signedByDid(did, removalProof(did, at), signature, didFetcher(this.ctx.exports)));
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
    this.ctx.storage.kv.delete("prune-at");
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

  /** Deletes the builds of a store set aside by a move (setAside), with their bytes: its app was removed. `files`: those made there before the move, out of reach since, which it doesn't wait for. */
  async dropBuilds(): Promise<{ files: number }> {
    const sql = this.ctx.storage.sql;
    const records = sql.exec(`SELECT record FROM bundles`).toArray().map((r) => JSON.parse(r.record as string) as Deployed);
    for (const { did: of, bundleHash: hash } of records) {
      await this.env.BUNDLES.delete(bundleObject(of, hash));
      this.#dropBuild(hash);
    }
    this.ctx.storage.kv.delete("store-feed");
    this.ctx.storage.kv.delete("prune-at");
    return { files: this.fileCount() };
  }

  /**
   * Deletes the lowest builds no LiveWorker of the app
   * runs or waits to approve (each one, in Trash too, is asked), the App
   * Store's feed doesn't list and that aren't Mint's production (Mint is
   * asked), down to BUNDLES_AFTER_PRUNE, so
   * an app that ships often keeps taking new builds. The newest
   * BUNDLES_KEPT_NEWEST always stay. Nothing is deleted when a LiveWorker
   * or Mint didn't answer.
   */
  async #makeRoom(did: string): Promise<void> {
    const sql = this.ctx.storage.sql;
    const files = new Set<string>();
    const trash = new Set<string>();
    const mint = new Set<string>();
    const rooms = sql.exec(`SELECT class, name, deleted FROM rooms`).toArray();
    // After a move the files are still under the DID their data is kept by.
    const kept = await storageDid(this.ctx.exports, did);
    for (let i = 0; i < rooms.length; i += 8) {
      const hashes = await Promise.all(
        rooms.slice(i, i + 8).map((r): Promise<string[]> => {
          const target: InstanceTarget = { kind: "actor", className: r.class as string, name: r.name as string, path: "/" };
          return appRunner(this.ctx.exports, kept, target).platformBundlesInUse();
        }),
      );
      hashes.forEach((held, j) => {
        const group = rooms[i + j]!.deleted === null ? files : trash;
        for (const h of held) group.add(h);
      });
    }
    for (const h of await mintBundlesInUse(this.ctx.exports, did)) mint.add(h);
    // The last feed at Alto examples' old address links this one.
    if (kept === FROM_MINT.did) mint.add(FROM_MINT.last.hash);
    // Count each stored build once per source. A build can have several sources.
    const feed = new Set(this.published().map((u) => u.hash));
    const inUse = new Set([...files, ...trash, ...feed, ...mint]);
    const hashes = this.buildHashes();
    const count = (held: Set<string>) => hashes.filter((h) => held.has(h)).length;
    const holds = { app: did, held: count(inUse), files: count(files), trash: count(trash), feed: count(feed), mint: count(mint), limit: LIMITS.bundlesPerApp };
    if (holds.held >= LIMITS.bundlesPerApp * 0.75) {
      log("bundle-capacity-error", { ...holds, message: "At least three quarters of the app's build capacity is held." });
    }
    if (!this.#pruneDue()) return;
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
    log("bundles-pruned", { ...holds, n: go.length, builds: go.map((b) => releaseLabel(b.release)) });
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
          if (await signedByDid(did, text, proof.signature, didFetcher(this.ctx.exports))) return true;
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
}
