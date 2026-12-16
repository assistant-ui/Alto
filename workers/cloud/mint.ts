// Mint (AUI-844): your own app store, a deployments cloud for appOS apps. workers/cloud/mint-core.ts has the rules; this is
// the Durable Object that keeps them, one per store, plus one, "dir", that knows whose store is whose.
//
// A store (v1: one per account, its owner's; teams later, as members of the store) holds its apps. Each app has:
//   - its signing key: Ed25519, made here on the app's first deploy and kept in this object's SQLite, like the
//     platform's own key (KeyStore). No route returns it and nothing logs it; the DID document lists its public half.
//   - its deployments: every build Mint signed for it, each kept by the cloud's AppStore (verified like any upload)
//     and public by hash, so each has a link that opens it in appOS. A full AppStore prunes old builds, never
//     production's (mintBundlesInUse).
//   - production: the deployment its feed lists, and every promotion before it (rollback is promoting an older one).
//   - whether the store offers it: unlist and relist (mint-core.ts).
//
// It also holds keys it didn't make (AUI-854): an existing app's own signing key (did:web:…:apps:calendar), added by
// whoever holds it, so Mint signs that app's .wbn as it is, with no restamp (mintSign). One object per DID ("k:<did>"),
// the key sealed with the cloud's at-rest secret (ai-keys.ts); only its owner and the accounts they share it with sign.
//
// Reached from three doors, all in workers/cloud/worker.ts: a CLI on its device login (/api/cloud/cli/mint/…), the Mint app's
// LiveWorker (env.appos.host.call("mint", …), only for the Mint app), and the public files (/mint/<store>/…: DID
// documents, feeds, the store's catalog), which the dashboard worker passes on.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { signBundle, signHead, webCryptoSigner, innerBundle } from "../dashboard/src/lib/swbn/integrity";
import { bundleObject, bundleUrl } from "../dashboard/src/lib/bundle-url";
import {
  catalogUrl,
  checkSlug,
  checkClaimable,
  DEPLOYMENT_ID,
  didDocument,
  MAX_DEPLOY_BYTES,
  MAX_NOTE,
  MintError,
  mintUrls,
  newDeploymentId,
  openLink,
  promotionKind,
  restamp,
  type Deployment,
  type Promotion,
} from "./mint-core";
import { readMintDid } from "./mint-did";
import { keysKey, openKey, sealKey } from "./ai-keys";
import { BUNDLE_PART_BYTES, MAX_PARTS_BUNDLE_BYTES, signedByDid, verifyDeployRange } from "./deploy";
import { decodeCbor, type CborValue } from "../dashboard/src/lib/swbn/cbor";
import { hex } from "../dashboard/src/lib/swbn/digest";
import { didFetcher, type R2BucketLike } from "./worker";
import { verifyBundle } from "../dashboard/src/lib/swbn/verify";
import { readManifest } from "../dashboard/src/lib/swbn/manifest";
import { partsProof } from "../dashboard/src/lib/swbn/parts";
import { formatKey, fromBase64, toBase64Url, toMultikey } from "../dashboard/src/lib/swbn/keys";
import { allowedKeys, parseDid } from "../dashboard/src/lib/swbn/identity";
import { cleanHandle } from "../dashboard/src/lib/handles";
import { readPayload, SecretsError } from "./secrets";

interface MintEnv {
  /** appOS's shell origins (worker.ts Env): the first is where Mint's public files live, the host its DIDs name, and the page its links open. */
  APPOS_SHELL_ORIGINS: string;
  /** The bucket the cloud's builds are served from (workers/dashboard/src/lib/bundle-url.ts). */
  BUNDLES: { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>; head(key: string): Promise<unknown | null> };
  /** Where a build Mint signs in parts waits while it is checked and signed (mintSignParts), then is deleted. */
  BLOBS?: R2BucketLike;
  /** The cloud's at-rest secret (ai-keys.ts): seals the keys Mint holds for apps it didn't make. */
  APPOS_AI_KEYS_SECRET?: string;
}

/** The AppStore's side, as Mint uses it (workers/cloud/worker.ts). */
interface AppStoreStub {
  put(bytes: Uint8Array, did: string, options?: { frontendOnly?: boolean }): Promise<{ bundleHash: string; version: string; build?: number }>;
}

/** An app as Mint lists it. */
export interface MintApp {
  slug: string;
  name: string;
  description?: string;
  did: string;
  feed: string;
  created: number;
  production: (Deployment & { promoted: number; links: Links }) | null;
  deployments: number;
  /** When it was unlisted (unlist): off the store's catalog, its feed empty. None while it is listed. */
  unlisted?: number;
}

export interface Links {
  /** The signed build, public by hash. */
  bundle: string;
  /** Opens this build in appOS. */
  open: string;
}

const storeName = (slug: string) => `s:${slug}`;

interface AppRow {
  slug: string;
  name: string;
  description: string | null;
  created: number;
  next_build: number;
  unlisted: number | null;
}

/**
 * Errors cross Durable Object RPC as their message only, so the store's methods answer a refusal as { refused } and
 * the callers here throw it again as a MintError, with its code and status.
 */
type Answer<T> = { ok: T } | { refused: { code: string; message: string; status: number } };

async function answer<T>(work: () => T | Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: await work() };
  } catch (e) {
    if (e instanceof MintError) return { refused: { code: e.code, message: e.message, status: e.status } };
    throw e;
  }
}

async function unwrap<T>(a: Promise<Answer<T>>): Promise<T> {
  const r = await a;
  if ("refused" in r) throw new MintError(r.refused.code, r.refused.message, r.refused.status);
  return r.ok;
}

/** Mint's origin: its public files, its DIDs' host and the page its links open. */
export function mintOrigin(env: MintEnv): string {
  return new URL(env.APPOS_SHELL_ORIGINS.split(/\s+/).filter(Boolean)[0]!).origin;
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * One call for `user`: finds their store in "dir" (create-store makes it) and runs `op` there. What the CLI and the
 * Mint app's host call share.
 */
export async function mintCall(exports: any, user: string, op: unknown, input: unknown): Promise<unknown> {
  const dir = exports.MintStore.getByName("dir");
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof op === "string" && op.startsWith("key-")) return heldCall(exports, user, op, i);
  if (op === "create-store") {
    const slug = checkSlug("store", i.store);
    await unwrap(dir.claim(user, slug));
    await unwrap(exports.MintStore.getByName(storeName(slug)).init(slug, user));
    return { store: await unwrap(exports.MintStore.getByName(storeName(slug)).call(user, "store", {})) };
  }
  const slug: string | null = await dir.storeOf(user);
  if (op === "store") return { store: slug ? await unwrap(exports.MintStore.getByName(storeName(slug)).call(user, "store", {})) : null };
  if (!slug) throw new MintError("no-store", "You have no store yet. Make one first: mint store <name>, or open Mint.", 404);
  return unwrap(exports.MintStore.getByName(storeName(slug)).call(user, String(op), input));
}

/** A deploy for `user` into their store (made on the first deploy, named `store`, when they have none). */
export async function mintDeploy(exports: any, user: string, input: { app: string; bytes: Uint8Array; note?: string; store?: string }): Promise<unknown> {
  const dir = exports.MintStore.getByName("dir");
  let slug: string | null = await dir.storeOf(user);
  if (!slug) {
    if (!input.store) throw new MintError("no-store", "You have no store yet. Name it: mint deploy --store <name>, or make it in Mint.", 404);
    slug = checkSlug("store", input.store);
    await unwrap(dir.claim(user, slug));
    await unwrap(exports.MintStore.getByName(storeName(slug)).init(slug, user));
  }
  return unwrap(exports.MintStore.getByName(storeName(slug)).deploy(user, input.app, input.bytes, input.note));
}

// --- Keys Mint holds for apps it didn't make (AUI-854)

/** A held key, in its DID's object: the private half sealed (ai-keys.ts), bound to the DID. */
interface Held {
  did: string;
  owner: string;
  /** Accounts the owner shared it with: they sign, they don't manage. */
  members: string[];
  sealed: { iv: string; ct: string };
  /** The public half, raw, base64url. */
  publicRaw: string;
  created: number;
}

/** How long a key-create challenge is good for. */
const CHALLENGE_MS = 5 * 60 * 1000;
/** Challenges one account may have open for a DID at once; its oldest go first. Each account's are its own. */
const MAX_CHALLENGES = 5;

const heldName = (did: string) => `k:${did}`;
/** The sealed key's associated data: it opens only as this DID's. */
const heldSeal = (did: string) => `mint-key:${did}`;
/** What a key signs on key-add, to show Mint the DID's document lists it. */
const addChallenge = (did: string, at: number) => `appos-mint-key:${did}:${at}`;
/**
 * What key-create's proof signs: a challenge Mint issued (key-challenge) for this DID and account, once, until `expires`.
 * Signed by a key the DID's document lists now, it shows the account controls the DID.
 */
const createChallenge = (did: string, user: string, nonce: string, expires: number) => ["appos-mint-create", did, user, nonce, String(expires)].join("\n");
const notHeld = (did: string) => new MintError("not-held", `Mint holds no key for ${did} you may sign with.`, 404);

/** How long a signing upload in parts stays open. */
const SIGN_PARTS_MS = 60 * 60 * 1000;

/** The signed file list a build in parts comes with (range.ts buildFileList, CBOR): its map, and the .wbn hash it names. */
function fileList(bytes: Uint8Array): { map: Map<string, CborValue>; wbn: Uint8Array } {
  let map: unknown;
  try {
    map = decodeCbor(bytes);
  } catch {
    map = undefined;
  }
  const wbn = map instanceof Map ? map.get("wbn") : undefined;
  if (!(map instanceof Map) || map.get("v") !== 1 || !(wbn instanceof Uint8Array) || wbn.length !== 64) {
    throw new MintError("bad-list", "Send the build's signed file list (CBOR, range.ts buildFileList) to begin.");
  }
  return { map: map as Map<string, CborValue>, wbn };
}

function heldDid(v: unknown): string {
  const did = typeof v === "string" ? parseDid(v) : undefined;
  if (!did) throw new MintError("bad-did", `Name the app by its DID (did:web:…), not ${JSON.stringify(v)}.`);
  return did.id;
}

/**
 * key-add { did, key } (PKCS#8, base64url), key-challenge { did } then key-create { did, challenge, sig } (the challenge
 * signed by a key the DID lists now, base64url), key-remove { did }, key-share / key-unshare { did, member: "@handle" }. */
async function heldCall(exports: any, user: string, op: string, i: Record<string, unknown>): Promise<unknown> {
  const did = heldDid(i.did);
  const held = exports.MintStore.getByName(heldName(did));
  switch (op) {
    case "key-add": {
      let pkcs8: Uint8Array;
      try {
        pkcs8 = fromBase64(String(i.key ?? ""));
      } catch {
        throw new MintError("bad-key", "Send the private key as PKCS#8, base64url.");
      }
      return unwrap(held.heldAdd(user, did, pkcs8));
    }
    case "key-challenge":
      return unwrap(held.heldChallenge(user, did));
    case "key-create": {
      let sig: Uint8Array;
      try {
        sig = fromBase64(String(i.sig ?? ""));
      } catch {
        sig = new Uint8Array();
      }
      if (typeof i.challenge !== "string" || !sig.length) {
        throw new MintError("no-proof", "Prove you control the app's DID: sign a key-challenge with a key its DID document lists (mint key create <did> --key <file.pem>).", 403);
      }
      return unwrap(held.heldCreate(user, did, i.challenge, sig));
    }
    case "key-remove":
      return unwrap(held.heldRemove(user, did));
    case "key-share":
    case "key-unshare": {
      let handle: string;
      try {
        handle = cleanHandle(i.member);
      } catch {
        throw new MintError("no-person", `Name the person by their handle (@name), not ${JSON.stringify(i.member)}.`, 400);
      }
      const member: string | null = await exports.Directory.getByName("all").userOf(handle);
      if (!member) throw new MintError("no-person", `No one has the handle @${handle}.`, 404);
      return unwrap(held.heldShare(user, did, member, op === "key-share"));
    }
    default:
      throw new MintError("bad-op", `Mint has no ${JSON.stringify(op)}.`, 400);
  }
}

/** What mintSign answers: the signed bundle, its hash, and the App Store upload's proof for it (5 minutes). */
export interface Signed {
  swbn: Uint8Array;
  did: string;
  hash: string;
  /** at=&sig=: partsProof(did, size, hash, at) signed with the app's key, what POST /api/cloud/store/<did> takes. */
  proof: string;
}

/** Signs `bytes` (a .wbn, or a .swbn's contents) as the app its manifest names, with the key Mint holds for it. */
export async function mintSign(exports: any, user: string, bytes: Uint8Array): Promise<Signed> {
  if (bytes.length > MAX_DEPLOY_BYTES) throw new MintError("too-big", `A build is capped at ${MAX_DEPLOY_BYTES >> 20} MB.`, 413);
  const wbn = innerBundle(bytes);
  let did: string | undefined;
  try {
    did = readManifest(wbn).did;
  } catch {
    throw new MintError("not-a-bundle", "That isn't a Web Bundle (.wbn) or a signed one (.swbn).");
  }
  if (!did) throw new MintError("no-did", "The bundle's manifest names no app (appos.did): Mint signs as the app its manifest names.");
  if (!parseDid(did)) throw new MintError("bad-did", `The manifest's appos.did isn't a DID: ${JSON.stringify(did)}.`);
  return unwrap(exports.MintStore.getByName(heldName(did)).heldSign(user, did, wbn));
}

/**
 * A build over MAX_DEPLOY_BYTES, signed in parts and never held whole (AUI-854). The author's machine sends the signed
 * file list it built (range.ts buildFileList) and the build's size ("begin"), then the .wbn in parts of partBytes
 * ("part"), then the parts' etags ("end"). Mint puts the parts together in R2, hashes them as a stream against the
 * SHA-512 the list names, signs only the integrity block (signHead), checks it by range reads as the App Store checks
 * a build sent in parts (verifyDeployRange, against the live DID document), deletes the staged build and answers the
 * block: the .swbn is the block and the author's .wbn, put together where the .wbn is.
 */
export type SignParts =
  | { step: "begin"; size: number; list: Uint8Array }
  | { step: "part"; id: string; part: number; bytes: Uint8Array }
  | { step: "end"; id: string; etags: string[] };

export interface SignedHead {
  did: string;
  /** The integrity block, base64url. */
  block: string;
  hash: string;
  proof: string;
}

export async function mintSignParts(exports: any, user: string, did: unknown, step: SignParts): Promise<unknown> {
  const id = heldDid(did);
  return unwrap(exports.MintStore.getByName(heldName(id)).heldParts(user, id, step));
}

/**
 * Signs a server secrets upload's payload (secrets.ts) with the key Mint holds for its app, for whoever may sign its
 * builds: `appos secrets` without --key. Only a fresh payload for that DID (secrets.ts readPayload): the key signs
 * nothing else this way, and Mint sees the values' digest, never a value. It answers only a signature the
 * DID document lists the key for now.
 */
export async function mintSignSecrets(exports: any, user: string, payload: Uint8Array): Promise<{ did: string; sig: string }> {
  let did: unknown;
  try {
    did = JSON.parse(new TextDecoder().decode(payload))?.did;
  } catch {
    did = undefined;
  }
  const id = heldDid(did);
  return unwrap(exports.MintStore.getByName(heldName(id)).heldSignSecrets(user, id, payload));
}

/** A public file (/mint/<store>/…): a DID document, a feed or the catalog, as JSON; null for none. */
export async function mintPublic(exports: any, store: string, app: string | undefined, file: string): Promise<unknown | null> {
  return exports.MintStore.getByName(storeName(store)).publicFile(app ?? null, file);
}

/**
 * The builds of `did` Mint needs the cloud to keep: its app's production, which the feed and the catalog link by hash.
 * None for a DID that isn't a Mint app here. The app's AppStore spares them when it prunes (AppStore.#makeRoom).
 */
export async function mintBundlesInUse(exports: any, env: MintEnv, did: string): Promise<string[]> {
  const mint = readMintDid(did, new URL(mintOrigin(env)).host);
  return mint ? exports.MintStore.getByName(storeName(mint.store)).bundlesInUse(mint.app) : [];
}

export class MintStore extends DurableObject<MintEnv> {
  constructor(ctx: DurableObjectState, env: MintEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    // "dir": who owns which store.
    sql.exec(`CREATE TABLE IF NOT EXISTS stores (slug TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`);
    // A store's own.
    sql.exec(`CREATE TABLE IF NOT EXISTS apps (slug TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, created INTEGER NOT NULL, next_build INTEGER NOT NULL)`);
    // When the app was unlisted; null while it is listed. Apps from before are listed.
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('apps') WHERE name = 'unlisted'`).toArray().length) sql.exec(`ALTER TABLE apps ADD COLUMN unlisted INTEGER`);
    sql.exec(`CREATE TABLE IF NOT EXISTS keys (app TEXT PRIMARY KEY, private_pkcs8 BLOB NOT NULL, public_raw BLOB NOT NULL, created INTEGER NOT NULL)`);
    sql.exec(
      `CREATE TABLE IF NOT EXISTS deployments (id TEXT PRIMARY KEY, app TEXT NOT NULL, build INTEGER NOT NULL, version TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL, by TEXT NOT NULL, note TEXT, rollback_of TEXT)`,
    );
    sql.exec(`CREATE INDEX IF NOT EXISTS deployments_app ON deployments (app, build)`);
    // Each build's own name and description, for the catalog to list production's; deployments from before have none.
    const columns = new Set(sql.exec(`SELECT name FROM pragma_table_info('deployments')`).toArray().map((r) => r.name));
    if (!columns.has("name")) sql.exec(`ALTER TABLE deployments ADD COLUMN name TEXT`);
    if (!columns.has("description")) sql.exec(`ALTER TABLE deployments ADD COLUMN description TEXT`);
    sql.exec(`CREATE TABLE IF NOT EXISTS promotions (app TEXT NOT NULL, deployment TEXT NOT NULL, build INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL)`);
    sql.exec(`CREATE INDEX IF NOT EXISTS promotions_app ON promotions (app, at)`);
  }

  // --- "dir"

  storeOf(user: string): string | null {
    const row = this.ctx.storage.sql.exec(`SELECT slug FROM stores WHERE owner = ?`, user).toArray()[0];
    return row ? (row.slug as string) : null;
  }

  /** Gives `user` the store `slug`: one each (v1), and a name nobody has. Their own again is fine. */
  claim(user: string, slug: string): Promise<Answer<void>> {
    return answer(() => this.#claim(user, slug));
  }

  #claim(user: string, slug: string): void {
    const sql = this.ctx.storage.sql;
    const mine = this.storeOf(user);
    if (mine === slug) return;
    if (mine) throw new MintError("has-store", `You have a store already: ${mine}. One each, for now.`, 409);
    checkClaimable(slug);
    if (sql.exec(`SELECT 1 FROM stores WHERE slug = ?`, slug).toArray().length) throw new MintError("taken", `The store name ${slug} is taken.`, 409);
    sql.exec(`INSERT INTO stores (slug, owner, created) VALUES (?, ?, ?)`, slug, user, Date.now());
  }

  // --- a store

  init(slug: string, owner: string): Promise<Answer<void>> {
    return answer(() => this.#init(slug, owner));
  }

  #init(slug: string, owner: string): void {
    const kv = this.ctx.storage.kv;
    const had = kv.get<{ slug: string; owner: string }>("store");
    if (had && (had.slug !== slug || had.owner !== owner)) throw new MintError("taken", `The store name ${slug} is taken.`, 409);
    if (!had) kv.put("store", { slug, owner, created: Date.now() });
  }

  #store(user?: string): { slug: string; owner: string; created: number } {
    const s = this.ctx.storage.kv.get<{ slug: string; owner: string; created: number }>("store");
    if (!s) throw new MintError("no-store", "No such store.", 404);
    // v1: the owner only. Teams: the store's members, with roles, here.
    if (user !== undefined && s.owner !== user) throw new MintError("forbidden", "This store isn't yours.", 403);
    return s;
  }

  call(user: string, op: string, input: unknown): Promise<Answer<unknown>> {
    return answer(() => this.#call(user, op, input));
  }

  async #call(user: string, op: string, input: unknown): Promise<unknown> {
    const store = this.#store(user);
    const i = (input ?? {}) as Record<string, unknown>;
    switch (op) {
      case "store":
        return { slug: store.slug, created: store.created, catalog: catalogUrl(mintOrigin(this.env), store.slug) };
      case "apps":
        return { apps: this.#apps() };
      case "app": {
        const app = this.#app(checkSlug("app", i.app));
        return { app: this.#listed(app), deployments: this.#deployments(app.slug).map((d) => ({ ...d, links: this.#links(app.slug, d.hash) })), promotions: this.#promotions(app.slug) };
      }
      case "promote":
        return this.#promote(user, checkSlug("app", i.app), str(i.deployment) ?? "");
      case "rollback": {
        const app = checkSlug("app", i.app);
        const history = this.#promotions(app);
        // The build production listed before the current one; a rollback's own contents are its original's.
        const current = history[0]?.deployment;
        const before = history.find((p) => p.deployment !== current);
        if (!before) throw new MintError("nothing-before", "Production has had no other build to go back to.", 409);
        const target = this.#deployment(before.deployment)!;
        return this.#promote(user, app, target.id);
      }
      case "unlist":
      case "relist":
        return this.#list(checkSlug("app", i.app), op === "relist");
      default:
        throw new MintError("bad-op", `Mint has no ${JSON.stringify(op)}.`, 400);
    }
  }

  /** Restamps the author's bundle as the app's next build, signs it with the app's key and stores it. */
  deploy(user: string, appSlug: unknown, bytes: Uint8Array, note?: unknown): Promise<Answer<unknown>> {
    return answer(() => this.#deploy(user, appSlug, bytes, note));
  }

  async #deploy(user: string, appSlug: unknown, bytes: Uint8Array, note?: unknown): Promise<unknown> {
    const store = this.#store(user);
    const slug = checkSlug("app", appSlug);
    const text = typeof note === "string" ? note.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE) : "";
    const origin = mintOrigin(this.env);
    const urls = mintUrls(origin, store.slug, slug);
    const sql = this.ctx.storage.sql;
    // The build number is taken before anything awaits, so two deploys at once never share one.
    const now = Date.now();
    const known = this.#appRow(slug);
    const build = known ? known.next_build : 1;
    const stamped = restamp(innerBundle(bytes), { did: urls.did, build, feed: urls.feed });
    if (known) sql.exec(`UPDATE apps SET next_build = ? WHERE slug = ?`, build + 1, slug);
    else sql.exec(`INSERT INTO apps (slug, name, description, created, next_build) VALUES (?, ?, ?, ?, ?)`, slug, stamped.name, stamped.description ?? null, now, build + 1);
    let hash: string;
    try {
      const signed = await signBundle(stamped.wbn, urls.did, [await this.#signer(slug)]);
      hash = (await this.#keep(urls.did, signed)).bundleHash;
    } catch (e) {
      // A refused first deploy leaves no app behind, unless another deploy took a build number since.
      if (!known) sql.exec(`DELETE FROM apps WHERE slug = ? AND next_build = ?`, slug, build + 1);
      throw e;
    }
    // The name and description are the build's only once the build is kept.
    if (known) sql.exec(`UPDATE apps SET name = ?, description = ? WHERE slug = ?`, stamped.name, stamped.description ?? null, slug);
    const d: Deployment = { id: newDeploymentId(), app: slug, build, version: stamped.version, hash, created: now, by: user, ...(text ? { note: text } : {}) };
    this.#insert(d, stamped);
    console.log(JSON.stringify({ src: "appos-cloud", event: "mint-deployed", store: store.slug, app: slug, build }));
    return { deployment: { ...d, links: this.#links(slug, d.hash) }, did: urls.did, ...(stamped.replacedDid ? { replacedDid: stamped.replacedDid } : {}) };
  }

  /** A public file, as JSON; null for none. */
  async publicFile(app: string | null, file: string): Promise<unknown | null> {
    const s = this.ctx.storage.kv.get<{ slug: string }>("store");
    if (!s) return null;
    const origin = mintOrigin(this.env);
    if (file === "catalog.json") {
      const apps = this.#apps().filter((a) => a.production && !a.unlisted);
      return {
        name: s.slug,
        // Production's own name and description, as the bundle it links says: a newer deploy not yet promoted isn't listed.
        apps: apps.map((a) => ({ a, own: this.#listing(a.production!.id) })).map(({ a, own }) => ({
          id: a.did,
          name: own?.name ?? a.name,
          description: (own ? own.description : a.description) ?? "",
          publisher: s.slug,
          feed: a.feed,
          bundle: a.production!.links.bundle,
        })),
      };
    }
    const row = app ? this.#appRow(app) : undefined;
    if (!row) return null;
    const urls = mintUrls(origin, s.slug, row.slug);
    if (file === "did.json") {
      const key = this.ctx.storage.sql.exec(`SELECT public_raw FROM keys WHERE app = ?`, row.slug).toArray()[0];
      return key ? didDocument(urls.did, new Uint8Array(key.public_raw as ArrayBuffer), urls.feed) : null;
    }
    if (file === "updates.json") {
      if (row.unlisted) return { versions: [] };
      const current = this.#promotions(row.slug)[0];
      const d = current && this.#deployment(current.deployment);
      return { versions: d ? [{ version: d.version, build: d.build, src: bundleUrl(urls.did, d.hash), hash: d.hash }] : [] };
    }
    return null;
  }

  /** The hashes of `app`'s builds the cloud must keep (mintBundlesInUse): production's, if it has one. */
  bundlesInUse(app: string): string[] {
    const current = this.#promotions(app)[0];
    const d = current && this.#deployment(current.deployment);
    return d ? [d.hash] : [];
  }

  // --- a held key ("k:<did>")

  heldAdd(user: string, did: string, pkcs8: Uint8Array): Promise<Answer<unknown>> {
    return answer(() => this.#heldAdd(user, did, pkcs8));
  }

  async #heldAdd(user: string, did: string, pkcs8: Uint8Array): Promise<unknown> {
    let key: CryptoKey;
    try {
      key = await crypto.subtle.importKey("pkcs8", pkcs8 as Uint8Array<ArrayBuffer>, { name: "Ed25519" }, true, ["sign"]);
    } catch {
      throw new MintError("bad-key", "That isn't an Ed25519 private key (PKCS#8).");
    }
    const raw = fromBase64(((await crypto.subtle.exportKey("jwk", key)) as JsonWebKey).x ?? "");
    const at = Date.now();
    const challenge = addChallenge(did, at);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(challenge)));
    if (!(await signedByDid(did, challenge, sig, this.#didFetcher()))) {
      throw new MintError("not-listed", `${did}'s DID document doesn't list this key now, or can't be read. Mint holds only a key the app's DID lists.`, 403);
    }
    return this.#hold(user, did, pkcs8, raw, "added");
  }

  /** key-challenge: what key-create's proof signs, for `user` and this DID, good once for CHALLENGE_MS. */
  heldChallenge(user: string, did: string): Promise<Answer<unknown>> {
    return answer(() => {
      const kv = this.ctx.storage.kv;
      const now = Date.now();
      // The account's own: another account asking any number of times never takes the place of one.
      const open = Object.entries(kv.get<Record<string, { user: string; expires: number }>>(`challenges:${user}`) ?? {}).filter(([, c]) => c.expires > now);
      const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
      const expires = now + CHALLENGE_MS;
      kv.put(`challenges:${user}`, Object.fromEntries([...open, [nonce, { user, expires }]].slice(-MAX_CHALLENGES)));
      return { did, challenge: createChallenge(did, user, nonce, expires), expires };
    });
  }

  /**
   * key-create: Mint makes the app's key itself, so no private key ever moves, for an account that proves it controls
   * the DID (a challenge from key-challenge, signed by a key the document lists now). It signs nothing until the
   * document lists it too (mintSign checks the live document), so the answer is what to list there.
   */
  heldCreate(user: string, did: string, challenge: string, sig: Uint8Array): Promise<Answer<unknown>> {
    return answer(async () => {
      const kv = this.ctx.storage.kv;
      const [kind, cDid, cUser, nonce, expires] = challenge.split("\n");
      const open = kv.get<Record<string, { user: string; expires: number }>>(`challenges:${user}`) ?? {};
      const issued = nonce !== undefined && open[nonce]?.user === user ? open[nonce] : undefined;
      // Used once by the account it was issued to, whatever comes of it.
      if (issued) {
        delete open[nonce!];
        kv.put(`challenges:${user}`, open);
      }
      const fresh = !!issued && kind === "appos-mint-create" && cDid === did && cUser === user && issued.user === user && String(issued.expires) === expires && issued.expires > Date.now();
      if (!fresh) throw new MintError("bad-proof", "That challenge isn't one Mint issued you for this DID, or it was used or expired. Ask for a new one (mint key create does).", 403);
      if (!(await signedByDid(did, challenge, sig, this.#didFetcher()))) {
        throw new MintError("bad-proof", `The challenge isn't signed by a key ${did}'s DID document lists now, or the document can't be read.`, 403);
      }
      const mine = kv.get<Held>("held");
      if (mine?.owner === user) throw new MintError("has-key", `You hold a key for ${did} here already (${toMultikey({ type: "ed25519", raw: fromBase64(mine.publicRaw) })}). Remove it first for a new one.`, 409);
      const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
      const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
      const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
      const out = (await this.#hold(user, did, pkcs8, raw, "created")) as { key: string; replaced?: true };
      return { did, key: out.key, created: true, ...(out.replaced ? { replaced: true } : {}) };
    });
  }

  /**
   * Keeps `pkcs8` sealed as the key `user` holds for `did`; the caller has shown it controls the DID (an added key the
   * document lists, or key-create's proof). Another account's key is the app's while the document lists it: one the
   * app rotated out (a leaked key, a collaborator's who left), or one Mint created that was never listed, gives way. A
   * document that can't be read keeps it.
   */
  async #hold(user: string, did: string, pkcs8: Uint8Array, raw: Uint8Array, how: "added" | "created"): Promise<unknown> {
    const kv = this.ctx.storage.kv;
    const at = Date.now();
    const taken = () => new MintError("held", `Mint holds a key for ${did} under another account already, one its DID document still lists; its owner removes it first.`, 409);
    const other = kv.get<Held>("held");
    let rotated = false;
    if (other && other.owner !== user) {
      const now = await allowedKeys(parseDid(did)!, this.#didFetcher());
      if (!now.reached || now.keys.includes(formatKey({ type: "ed25519", raw: fromBase64(other.publicRaw) }))) throw taken();
      rotated = true;
    }
    const sealed = await sealKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), heldSeal(did), toBase64Url(pkcs8));
    // Another add may have landed while this one awaited: only the key just found unlisted gives way.
    const had = kv.get<Held>("held");
    const replacing = !!had && had.owner !== user;
    if (replacing && !(rotated && had.owner === other!.owner && had.publicRaw === other!.publicRaw)) throw taken();
    // The replaced owner's members go with their key.
    kv.put("held", {
      did,
      owner: user,
      members: replacing ? [] : (had?.members ?? []),
      sealed,
      publicRaw: toBase64Url(raw),
      created: how === "created" || replacing ? at : (had?.created ?? at),
    } satisfies Held);
    if (replacing) console.log(JSON.stringify({ src: "appos-cloud", event: "mint-key-replaced", did, reason: "unlisted", how }));
    else console.log(JSON.stringify({ src: "appos-cloud", event: `mint-key-${how}`, did, replaced: !!had }));
    return { did, key: toMultikey({ type: "ed25519", raw }), ...(had ? { replaced: true } : {}) };
  }

  heldRemove(user: string, did: string): Promise<Answer<unknown>> {
    return answer(() => {
      this.#owned(user, did);
      this.ctx.storage.kv.delete("held");
      console.log(JSON.stringify({ src: "appos-cloud", event: "mint-key-removed", did }));
      return { did, removed: true };
    });
  }

  heldShare(user: string, did: string, member: string, add: boolean): Promise<Answer<unknown>> {
    return answer(() => {
      const h = this.#owned(user, did);
      const members = add ? [...new Set([...h.members, member])].filter((m) => m !== h.owner) : h.members.filter((m) => m !== member);
      if (members.length > 50) throw new MintError("too-many", "A key is shared with at most 50 accounts.", 409);
      this.ctx.storage.kv.put("held", { ...h, members } satisfies Held);
      return { did, members: members.length };
    });
  }

  heldSign(user: string, did: string, wbn: Uint8Array): Promise<Answer<Signed>> {
    return answer(() => this.#heldSign(user, did, wbn));
  }

  async #heldSign(user: string, did: string, wbn: Uint8Array): Promise<Signed> {
    const h = this.#held(user, did);
    const pkcs8 = fromBase64(await openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), heldSeal(did), h.sealed));
    const key = await crypto.subtle.importKey("pkcs8", pkcs8 as Uint8Array<ArrayBuffer>, { name: "Ed25519" }, false, ["sign"]);
    const swbn = await signBundle(wbn, did, [webCryptoSigner(key, fromBase64(h.publicRaw))]);
    // The checks appOS and the App Store run, against the DID document as it is now: only a build that would run goes back.
    let hash: string;
    try {
      hash = (await verifyBundle(swbn, { fetcher: this.#didFetcher() })).bundleHash;
    } catch (e) {
      // Its checks throw VerifyError, and the DID's own (identity.ts) a plain Error: either way, nothing goes back.
      throw new MintError("refused", `Mint signed it, but it wouldn't run: ${e instanceof Error ? e.message : String(e)}`, 400);
    }
    const at = Date.now();
    const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(partsProof(did, swbn.length, hash, at))));
    console.log(JSON.stringify({ src: "appos-cloud", event: "mint-signed", did, bytes: swbn.length }));
    return { swbn, did, hash, proof: `at=${at}&sig=${toBase64Url(sig)}` };
  }

  heldParts(user: string, did: string, step: SignParts): Promise<Answer<unknown>> {
    return answer(() => this.#heldParts(user, did, step));
  }

  async #heldParts(user: string, did: string, step: SignParts): Promise<unknown> {
    const h = this.#held(user, did);
    const kv = this.ctx.storage.kv;
    const bucket = this.env.BLOBS;
    if (!bucket) throw new MintError("no-parts", "This cloud can't sign builds in parts.", 501);
    const now = Date.now();
    type Open = { user: string; key: string; upload: string; size: number; list: string; expires: number };
    const uploads = () => kv.get<Record<string, Open>>("sign-parts") ?? {};
    const save = (u: Record<string, Open>) => kv.put("sign-parts", u);
    const opened = (id: string) => {
      const u = uploads()[id];
      if (!u || u.user !== user || u.expires < now) throw new MintError("no-upload", "That signing upload isn't open: start it again.", 404);
      return u;
    };
    if (step.step === "begin") {
      if (!Number.isSafeInteger(step.size) || step.size <= 0 || step.size > MAX_PARTS_BUNDLE_BYTES) throw new MintError("too-big", `A build is at most ${MAX_PARTS_BUNDLE_BYTES >> 30} GB.`, 413);
      const list = fileList(step.list);
      // Ended or forgotten uploads go first: aborted in R2, which drops their parts.
      const all = uploads();
      for (const [id, u] of Object.entries(all)) {
        if (u.expires < now || u.user === user) {
          delete all[id];
          await bucket.resumeMultipartUpload(u.key, u.upload).abort().catch(() => {});
        }
      }
      const id = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
      const key = `mint-sign/${id}`;
      const upload = await bucket.createMultipartUpload(key);
      save({ ...all, [id]: { user, key, upload: upload.uploadId, size: step.size, list: toBase64Url(step.list), expires: now + SIGN_PARTS_MS } });
      return { id, partBytes: BUNDLE_PART_BYTES, parts: Math.ceil(step.size / BUNDLE_PART_BYTES), wbn: hex(list.wbn) };
    }
    if (step.step === "part") {
      const u = opened(step.id);
      const count = Math.ceil(u.size / BUNDLE_PART_BYTES);
      const want = step.part === count ? u.size - (count - 1) * BUNDLE_PART_BYTES : BUNDLE_PART_BYTES;
      if (!Number.isSafeInteger(step.part) || step.part < 1 || step.part > count || step.bytes.length !== want) {
        throw new MintError("bad-part", `Part ${step.part} of ${count} is ${want} bytes.`, 400);
      }
      return { etag: (await bucket.resumeMultipartUpload(u.key, u.upload).uploadPart(step.part, step.bytes)).etag };
    }
    const u = opened(step.id);
    // Ending it ends the upload, whatever comes of it.
    const rest = uploads();
    delete rest[step.id];
    save(rest);
    try {
      let size: number;
      try {
        ({ size } = await bucket.resumeMultipartUpload(u.key, u.upload).complete(step.etags.map((etag, i) => ({ partNumber: i + 1, etag }))));
      } catch (e) {
        await bucket.resumeMultipartUpload(u.key, u.upload).abort().catch(() => {});
        throw new MintError("bad-parts", `These parts don't make the build: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (size !== u.size) throw new MintError("bad-parts", `The parts make ${size} bytes, not the ${u.size} the upload began with.`);
      const listBytes = fromBase64(u.list);
      const list = fileList(listBytes);
      // Every byte, once, as a stream: the build must be the one its list names.
      const digest = new (crypto as any).DigestStream("SHA-512");
      await (await bucket.get(u.key))!.body.pipeTo(digest);
      const wbnHash = new Uint8Array(await digest.digest);
      if (hex(wbnHash) !== hex(list.wbn)) throw new MintError("not-the-list", "The build isn't the one its file list names (its SHA-512 differs).");
      const pkcs8 = fromBase64(await openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), heldSeal(did), h.sealed));
      const key = await crypto.subtle.importKey("pkcs8", pkcs8 as Uint8Array<ArrayBuffer>, { name: "Ed25519" }, false, ["sign"]);
      const block = await signHead(list.map, wbnHash, did, [webCryptoSigner(key, fromBase64(h.publicRaw))]);
      // The App Store's own check of a build sent in parts, on the block and the staged build, by ranges.
      const B = block.length;
      const read = async (start: number, end: number) => {
        const stop = Math.min(end, B + size);
        if (start >= stop) return new Uint8Array(0);
        const out = new Uint8Array(stop - start);
        if (start < B) out.set(block.subarray(start, Math.min(stop, B)));
        if (stop > B) {
          const from = Math.max(start, B);
          const o = await bucket.get(u.key, { range: { offset: from - B, length: stop - from } });
          out.set(new Uint8Array(await o!.arrayBuffer()), from - start);
        }
        return out;
      };
      try {
        await verifyDeployRange({ read }, async () => wbnHash, { fetcher: this.#didFetcher(), frontendOnly: true });
      } catch (e) {
        throw new MintError("refused", `Mint signed it, but it wouldn't run: ${e instanceof Error ? e.message : String(e)}`, 400);
      }
      const at = Date.now();
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(partsProof(did, B + size, hex(wbnHash), at))));
      console.log(JSON.stringify({ src: "appos-cloud", event: "mint-signed", did, bytes: B + size, parts: step.etags.length }));
      return { did, block: toBase64Url(block), hash: hex(wbnHash), proof: `at=${at}&sig=${toBase64Url(sig)}` } satisfies SignedHead;
    } finally {
      await bucket.delete(u.key).catch(() => {});
    }
  }

  heldSignSecrets(user: string, did: string, payload: Uint8Array): Promise<Answer<{ did: string; sig: string }>> {
    return answer(async () => {
      const h = this.#held(user, did);
      let text: string;
      try {
        text = readPayload(payload, did).text;
      } catch (e) {
        if (e instanceof SecretsError) throw new MintError("bad-secrets", e.message, e.status);
        throw e;
      }
      const pkcs8 = fromBase64(await openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), heldSeal(did), h.sealed));
      const key = await crypto.subtle.importKey("pkcs8", pkcs8 as Uint8Array<ArrayBuffer>, { name: "Ed25519" }, false, ["sign"]);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(text)));
      // The check the cloud and hosts run, against the DID document as it is now: only an upload they'd take goes back.
      if (!(await signedByDid(did, text, sig, this.#didFetcher()))) {
        throw new MintError("not-listed", `${did}'s DID document doesn't list the key Mint holds for it now, or can't be read.`, 403);
      }
      console.log(JSON.stringify({ src: "appos-cloud", event: "mint-signed-secrets", did }));
      return { did, sig: toBase64Url(sig) };
    });
  }

  /** The held key, for its owner or a member; not-held for anyone else, so nobody learns which DIDs Mint holds. */
  #held(user: string, did: string): Held {
    const h = this.ctx.storage.kv.get<Held>("held");
    if (!h || h.did !== did || (h.owner !== user && !h.members.includes(user))) throw notHeld(did);
    return h;
  }

  #owned(user: string, did: string): Held {
    const h = this.#held(user, did);
    if (h.owner !== user) throw new MintError("forbidden", `Only the key's owner manages Mint's key for ${did}.`, 403);
    return h;
  }

  #didFetcher() {
    return didFetcher(this.env as never, (this.ctx as unknown as { exports: any }).exports);
  }

  // --- inside

  /** unlist (listed false) and relist: the store's catalog and the app's feed offer it or don't; nothing else changes. */
  #list(slug: string, listed: boolean): unknown {
    const unchanged = listed === !this.#app(slug).unlisted;
    if (!unchanged) {
      this.ctx.storage.sql.exec(`UPDATE apps SET unlisted = ? WHERE slug = ?`, listed ? null : Date.now(), slug);
      console.log(JSON.stringify({ src: "appos-cloud", event: listed ? "mint-relisted" : "mint-unlisted", app: slug }));
    }
    return { app: this.#listed(this.#app(slug)), ...(unchanged ? { unchanged: true } : {}) };
  }

  async #promote(user: string, slug: string, id: string): Promise<unknown> {
    if (!DEPLOYMENT_ID.test(id)) throw new MintError("bad-deployment", "Name the deployment by its id (d_…).", 400);
    const target = this.#deployment(id);
    if (!target || target.app !== slug) throw new MintError("no-deployment", `${slug} has no deployment ${id}.`, 404);
    const history = this.#promotions(slug);
    const kind = promotionKind(target, history);
    let promoted = target;
    // A build the cloud pruned (AppStore.#makeRoom) can't go live: the feed would link a bundle that isn't there.
    if (kind === "as-is" && !(await this.env.BUNDLES.head(bundleObject(mintUrls(mintOrigin(this.env), this.#store().slug, slug).did, target.hash)))) {
      throw new MintError("gone", `The cloud no longer keeps build ${target.build}, so Mint can't promote it. Deploy it again, then promote the new deployment.`, 410);
    }
    if (kind === "restamp") promoted = await this.#restampAs(user, target);
    // Another promotion went live while this one was checked or signed: putting it under that one would take production
    // backwards. The build stays a deployment, to promote on purpose.
    if (kind !== "current" && this.#promotions(slug)[0]?.deployment !== history[0]?.deployment) {
      throw new MintError("production-moved", `Production of ${slug} changed while this promotion was prepared; nothing was promoted. Look at production again, then promote deployment ${promoted.id} if it should still go live.`, 409);
    }
    if (kind !== "current") {
      this.ctx.storage.sql.exec(`INSERT INTO promotions (app, deployment, build, at, by) VALUES (?, ?, ?, ?, ?)`, slug, promoted.id, promoted.build, Date.now(), user);
      console.log(JSON.stringify({ src: "appos-cloud", event: "mint-promoted", app: slug, build: promoted.build, rollback: kind === "restamp" }));
    }
    return { production: { ...promoted, links: this.#links(slug, promoted.hash) }, ...(kind === "restamp" ? { rollbackOf: target.id } : {}), ...(kind === "current" ? { unchanged: true } : {}) };
  }

  /** An older deployment's contents as a new, higher build: what a rollback promotes. */
  async #restampAs(user: string, target: Deployment): Promise<Deployment> {
    const s = this.#store();
    const origin = mintOrigin(this.env);
    const urls = mintUrls(origin, s.slug, target.app);
    const row = this.#appRow(target.app)!;
    const build = row.next_build;
    this.ctx.storage.sql.exec(`UPDATE apps SET next_build = ? WHERE slug = ?`, build + 1, target.app);
    const kept = await this.env.BUNDLES.get(bundleObject(urls.did, target.hash));
    if (!kept) throw new MintError("gone", `The cloud no longer keeps build ${target.build}, so Mint can't go back to it.`, 410);
    const old = innerBundle(new Uint8Array(await kept.arrayBuffer()));
    const stamped = restamp(old, { did: urls.did, build, feed: urls.feed });
    const signed = await signBundle(stamped.wbn, urls.did, [await this.#signer(target.app)]);
    const record = await this.#keep(urls.did, signed);
    const d: Deployment = { id: newDeploymentId(), app: target.app, build, version: target.version, hash: record.bundleHash, created: Date.now(), by: user, rollbackOf: target.rollbackOf ?? target.id };
    if (target.note) d.note = target.note;
    this.#insert(d, stamped);
    return d;
  }

  /** Has the cloud's AppStore verify the signed build (the sandbox's own checks, against our DID document) and keep it. */
  async #keep(did: string, signed: Uint8Array) {
    try {
      // Kept whether or not it has a backend: Mint's builds are served by hash from here.
      return await this.#appStore(did).put(signed, did, { frontendOnly: true });
    } catch (e) {
      throw new MintError("refused", `The cloud refused the build: ${e instanceof Error ? e.message : String(e)}`, 400);
    }
  }

  #appStore(did: string): AppStoreStub {
    return (this.ctx as unknown as { exports: any }).exports.AppStore.getByName(did);
  }

  /** The app's signer: its key, made on first use. */
  async #signer(slug: string) {
    const sql = this.ctx.storage.sql;
    let row = sql.exec(`SELECT private_pkcs8, public_raw FROM keys WHERE app = ?`, slug).toArray()[0];
    if (!row) {
      const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
      const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
      const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
      // Another deploy may have made it while this one awaited: the first one stays.
      sql.exec(`INSERT OR IGNORE INTO keys (app, private_pkcs8, public_raw, created) VALUES (?, ?, ?, ?)`, slug, pkcs8, raw, Date.now());
      row = sql.exec(`SELECT private_pkcs8, public_raw FROM keys WHERE app = ?`, slug).one();
    }
    const privateKey = await crypto.subtle.importKey("pkcs8", row.private_pkcs8 as ArrayBuffer, { name: "Ed25519" }, false, ["sign"]);
    return webCryptoSigner(privateKey, new Uint8Array(row.public_raw as ArrayBuffer));
  }

  /** `listing`: the build's own name and description, from its manifest. */
  #insert(d: Deployment, listing: { name: string; description?: string }) {
    this.ctx.storage.sql.exec(
      `INSERT INTO deployments (id, app, build, version, hash, created, by, note, rollback_of, name, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.id,
      d.app,
      d.build,
      d.version,
      d.hash,
      d.created,
      d.by,
      d.note ?? null,
      d.rollbackOf ?? null,
      listing.name,
      listing.description ?? null,
    );
  }

  /** The name and description production's build carries; undefined for a deployment from before Mint kept them. */
  #listing(id: string): { name: string; description?: string } | undefined {
    const r = this.ctx.storage.sql.exec(`SELECT name, description FROM deployments WHERE id = ?`, id).toArray()[0];
    return typeof r?.name === "string" ? { name: r.name, ...(typeof r.description === "string" ? { description: r.description } : {}) } : undefined;
  }

  #links(app: string, hash: string): Links {
    const origin = mintOrigin(this.env);
    const bundle = bundleUrl(mintUrls(origin, this.#store().slug, app).did, hash);
    return { bundle, open: openLink(origin, bundle) };
  }

  #appRow(slug: string): AppRow | undefined {
    return this.ctx.storage.sql.exec(`SELECT slug, name, description, created, next_build, unlisted FROM apps WHERE slug = ?`, slug).toArray()[0] as never;
  }

  #app(slug: string) {
    const row = this.#appRow(slug);
    if (!row) throw new MintError("no-app", `Your store has no app ${slug}. Deploy it first: mint deploy --app ${slug}.`, 404);
    return row;
  }

  #listed(row: AppRow): MintApp {
    const origin = mintOrigin(this.env);
    const urls = mintUrls(origin, this.#store().slug, row.slug);
    const current = this.#promotions(row.slug)[0];
    const d = current && this.#deployment(current.deployment);
    const n = this.ctx.storage.sql.exec(`SELECT count(*) AS n FROM deployments WHERE app = ?`, row.slug).one().n as number;
    return {
      slug: row.slug,
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      did: urls.did,
      feed: urls.feed,
      created: row.created,
      production: d ? { ...d, promoted: current.at, links: this.#links(row.slug, d.hash) } : null,
      deployments: n,
      ...(row.unlisted ? { unlisted: row.unlisted } : {}),
    };
  }

  #apps(): MintApp[] {
    return this.ctx.storage.sql
      .exec(`SELECT slug, name, description, created, next_build, unlisted FROM apps ORDER BY slug`)
      .toArray()
      .map((r) => this.#listed(r as never));
  }

  #deployment(id: string): Deployment | undefined {
    const r = this.ctx.storage.sql.exec(`SELECT * FROM deployments WHERE id = ?`, id).toArray()[0];
    return r ? toDeployment(r) : undefined;
  }

  /** Newest first: the newest 100, and production's after them when it is older. */
  #deployments(app: string): Deployment[] {
    const rows = this.ctx.storage.sql.exec(`SELECT * FROM deployments WHERE app = ? ORDER BY build DESC LIMIT 100`, app).toArray().map(toDeployment);
    const current = this.#promotions(app)[0]?.deployment;
    const production = current && !rows.some((d) => d.id === current) ? this.#deployment(current) : undefined;
    return production ? [...rows, production] : rows;
  }

  /** Newest first. */
  #promotions(app: string): Promotion[] {
    return this.ctx.storage.sql
      .exec(`SELECT deployment, build, at, by FROM promotions WHERE app = ? ORDER BY at DESC, rowid DESC LIMIT 100`, app)
      .toArray()
      .map((r) => ({ deployment: r.deployment as string, build: r.build as number, at: r.at as number, by: r.by as string }));
  }
}

function toDeployment(r: Record<string, unknown>): Deployment {
  return {
    id: r.id as string,
    app: r.app as string,
    build: r.build as number,
    version: r.version as string,
    hash: r.hash as string,
    created: r.created as number,
    by: r.by as string,
    ...(r.note ? { note: r.note as string } : {}),
    ...(r.rollback_of ? { rollbackOf: r.rollback_of as string } : {}),
  };
}
