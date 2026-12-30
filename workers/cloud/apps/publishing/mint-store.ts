// Mint (AUI-844): your own app store, a deployments cloud for Alto apps. workers/cloud/apps/publishing/mint-core.ts has the rules; this is
// the Durable Object that keeps them, one per store.
//
// A store is a person's, one each (object "p:<their id>"), and its name is their handle: what they publish is at
// <handle>.alto.town (town.ts, workers/town). It holds their apps, each under the name it was first published with, so
// a new handle changes no app's DID. A store made before Dec 22, 2026 has a name of its own (object "s:<name>"; "dir"
// knows whose it is) and keeps its apps at /mint/<name>/<app>; an app its owner makes now goes to alto.town.
// Each app has:
//   - its signing key: P-384, made here on the app's first deploy and kept in this object's SQLite, like the
//     platform's own key (KeyStore). Legacy Ed25519 apps rotate to P-384 on next deploy and dual-list both keys in
//     their DID document. No route returns a private key and nothing logs it.
//   - its deployments: every build Mint signed for it, each kept by the cloud's AppStore (verified like any upload)
//     and public by hash, so each has a link that opens it in Alto. A full AppStore prunes old builds, never
//     production's (mintBundlesInUse).
//   - production: the deployment its feed lists, and every promotion before it (rollback is promoting an older one).
//   - whether the store offers it: unlist and relist (mint-core.ts).
//   - whether Alto took it down, or its whole store (takedown, for Alto's team alone): then none of its files is there,
//     its DID document neither, so installed copies stop at their next check of it, and nothing new is published.
//
// It also holds keys it didn't make (AUI-854): an existing app's own signing key (did:web:…:apps:calendar), added by
// whoever holds it, so Mint signs that app's .wbn as it is, with no restamp (mintSign). One object per DID ("k:<did>"),
// the key sealed with the cloud's at-rest secret (ai-keys.ts); only its owner and the accounts they share it with sign.
import { appStore, movedTo, storageDid } from "../../identity/did/did-alias";
import { cut } from "../../../../packages/protocol/src/cut";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { FormatError, parseAppHead, signatures, signBundle, webCryptoSigner, innerBundle } from "../../../../packages/app-bundle/src/swbn/integrity";
import { resignedLayout, withSignatures } from "../../../../packages/app-bundle/src/swbn/sections";
import { bootManifestInfo } from "../../../../packages/app-bundle/src/swbn/boot-manifest";
import { HEAD_READ, MAX_HEAD } from "../../../../packages/app-bundle/src/swbn/range";
import { bundleObject, bundleUrl } from "../../../../packages/protocol/src/bundle-url";
import {
  catalogUrl,
  checkSlug,
  appSlug,
  MAX_APPS,
  MAX_DEPLOYS_A_DAY,
  DEPLOYMENT_ID,
  didDocument,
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
import { townDid, townFeed, townPage, type TownFile } from "../../town-did";
import { FROM_MINT, newDid } from "../../../dashboard/app-moves";
import { openKey, sealKey, tallySealed, type Sealed, type SealedPlace, type SealedTally } from "../../ai-keys";
import { BUNDLE_PART_BYTES, MAX_PARTS_BUNDLE_BYTES, signedByDid, unchecked, verifyDeployRange } from "../deployment/deploy";
import { hex } from "../../../../packages/app-bundle/src/swbn/digest";
import { didFetcher, mintOrigin } from "../../identity/did/documents";
import { verifyBundle } from "../../../../packages/app-bundle/src/swbn/verify";
import { partsProof } from "../../../../packages/app-bundle/src/swbn/parts";
import { compressP384, formatKey, fromBase64, parseJwk, toBase64Url, toMultikey, type PublicKey } from "../../../../packages/app-bundle/src/swbn/keys";
import { allowedKeys, movedFromDidDocument, moveStatement, parseDid, readDidDocument, signMoveOp, type MoveOp } from "../../../../packages/app-bundle/src/swbn/identity";
import { readPayload, SecretsError } from "../deployment/secrets";
import { CHANGED_SINCE, withMade, type AdminLook, type AdminMade, type AdminRefusal, type AdminSet } from "../../identity/accounts/admin-changes";
import {
  answer,
  notHeld,
  notOwner,
  str,
  type Answer,
  type Links,
  type MintApp,
  type MintEnv,
  type PublishedApp,
  type ShownApp,
  type SignParts,
  type Signed,
  type SignedParts,
} from "./mint";

interface AppRow {
  slug: string;
  name: string;
  description: string | null;
  created: number;
  next_build: number;
  unlisted: number | null;
  /** When Alto took it down; null while it is up. */
  down: number | null;
  /** The name it was first published under on alto.town, in its DID for good; null for an app of a store from before. */
  town: string | null;
  /** The random number of its first publish (publish); null for one deployed otherwise. */
  once: string | null;
}

/** Why a build Mint signed doesn't go back: its check said no, or couldn't be made now (503), which refuses nothing. */
function keptBack(e: unknown): MintError {
  const { code, message, status, cause } = unchecked(e);
  return status === 503 ? new MintError(code, message, status, { cause }) : new MintError("refused", `Mint signed it, but it wouldn't run: ${message}`, 400);
}

/** Apps whose builds Mint signs under the Alto name of the signed line (sections.ts SIGNED_LINES), before all are. */
const ALTO_LINE = new Set(["did:web:alto-os.com:apps:tictactoe"]);

/** Infers PublicKey from stored raw bytes: 49-byte compressed SEC1 P-384, or 32-byte legacy Ed25519. */
function storedPublicKey(raw: Uint8Array): PublicKey {
  return raw.length === 49 ? { type: "p384", raw } : { type: "ed25519", raw };
}

/** Generates a new P-384 signing keypair (PKCS#8 private + 49-byte compressed SEC1 public). */
async function generateP384Key(): Promise<{ pkcs8: Uint8Array; raw: Uint8Array }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-384" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const raw = compressP384(new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer));
  return { pkcs8, raw };
}

/** Imports a stored PKCS#8 private key matching `raw` (49B P-384 or 32B Ed25519). */
function importMintPrivateKey(pkcs8: Uint8Array | ArrayBuffer, raw: Uint8Array): Promise<CryptoKey> {
  const algo = raw.length === 49 ? ({ name: "ECDSA", namedCurve: "P-384" } as const) : ({ name: "Ed25519" } as const);
  return crypto.subtle.importKey("pkcs8", pkcs8 as BufferSource, algo, false, ["sign"]);
}

/** Signs `data` with an imported P-384 or Ed25519 private key. */
async function signWithMintKey(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  const algo = key.algorithm.name === "ECDSA" ? ({ name: "ECDSA", hash: "SHA-384" } as const) : ({ name: "Ed25519" } as const);
  return new Uint8Array(await crypto.subtle.sign(algo, key, data as BufferSource));
}

// --- Keys Mint holds for apps it didn't make (AUI-854)

/** A held key, in its DID's object: the private half sealed (ai-keys.ts), bound to the DID. */
interface HeldKey {
  sealed: Sealed;
  /** The public half, raw, base64url. */
  publicRaw: string;
  created: number;
}
/** An app's keys here. Which of them is the app's now is for its DID document to say: read them with keysOf and #current alone. */
interface Held extends HeldKey {
  did: string;
  /** Empty once its owner's account was deleted and they passed it to nobody (heldLeave). */
  owner: string;
  /** Accounts the owner, or an admin of Alto (admin-changes.ts), shared it with: they sign, they don't manage. */
  members: string[];
  /** The key that takes over (key-rotate), from when the DID document lists it. */
  next?: HeldKey;
  /** The keys before, newest first: kept until the owner removes the app's keys (key-remove). */
  old?: HeldKey[];
}

/** Every key held for the app, newest first. */
const keysOf = (h: Held): HeldKey[] => [...(h.next ? [h.next] : []), { sealed: h.sealed, publicRaw: h.publicRaw, created: h.created }, ...(h.old ?? [])];
/** A held key as a DID document's keys are compared (allowedKeys). */
const formOf = (k: HeldKey) => formatKey(storedPublicKey(fromBase64(k.publicRaw)));

/** How long a key-create challenge is good for. */
const CHALLENGE_MS = 5 * 60 * 1000;
/** Challenges one account may have open for a DID at once; its oldest go first. Each account's are its own. */
const MAX_CHALLENGES = 5;

/** The sealed key's associated data: it opens only as this DID's. */
const heldSeal = (did: string) => `mint-key:${did}`;
/** What a key signs on key-add, to show Mint the DID's document lists it. */
// The challenges keep "appos" from before the Alto rename: keys sign them.
const addChallenge = (did: string, at: number) => `appos-mint-key:${did}:${at}`;
/**
 * What key-create's proof signs: a challenge Mint issued (key-challenge) for this DID and account, once, until `expires`.
 * Signed by a key the DID's document lists now, it shows the account controls the DID.
 */
const createChallenge = (did: string, user: string, nonce: string, expires: number) => ["appos-mint-create", did, user, nonce, String(expires)].join("\n");

/** How long a signing upload in parts stays open. */
const SIGN_PARTS_MS = 60 * 60 * 1000;

export class MintStore extends DurableObject<MintEnv> {
  constructor(ctx: DurableObjectState, env: MintEnv) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    // "dir": who owns which store from before alto.town. None is made any more.
    sql.exec(`CREATE TABLE IF NOT EXISTS stores (slug TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)`);
    // A store's own.
    sql.exec(`CREATE TABLE IF NOT EXISTS apps (slug TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, created INTEGER NOT NULL, next_build INTEGER NOT NULL)`);
    // When the app was unlisted; null while it is listed. Apps from before are listed.
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('apps') WHERE name = 'unlisted'`).toArray().length) sql.exec(`ALTER TABLE apps ADD COLUMN unlisted INTEGER`);
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('apps') WHERE name = 'town'`).toArray().length) sql.exec(`ALTER TABLE apps ADD COLUMN town TEXT`);
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('apps') WHERE name = 'down'`).toArray().length) sql.exec(`ALTER TABLE apps ADD COLUMN down INTEGER`);
    if (!sql.exec(`SELECT 1 FROM pragma_table_info('apps') WHERE name = 'once'`).toArray().length) {
      sql.exec(`ALTER TABLE apps ADD COLUMN once TEXT`);
      // It was kept here for some hours of Dec 24, 2026.
      ctx.storage.kv.delete("firsts");
    }
    // Until Dec 25, 2026: the did:key of the app on its person's device.
    if (sql.exec(`SELECT 1 FROM pragma_table_info('apps') WHERE name = 'source'`).toArray().length) sql.exec(`ALTER TABLE apps DROP COLUMN source`);
    sql.exec(`CREATE TABLE IF NOT EXISTS keys (app TEXT PRIMARY KEY, private_pkcs8 BLOB NOT NULL, public_raw BLOB NOT NULL, created INTEGER NOT NULL)`);
    // P-384 rotation columns for apps originally created with an Ed25519 key (dual-listed in did.json so older builds keep verifying).
    const keyCols = new Set(sql.exec(`SELECT name FROM pragma_table_info('keys')`).toArray().map((r) => r.name));
    if (!keyCols.has("p384_pkcs8")) sql.exec(`ALTER TABLE keys ADD COLUMN p384_pkcs8 BLOB`);
    if (!keyCols.has("p384_raw")) sql.exec(`ALTER TABLE keys ADD COLUMN p384_raw BLOB`);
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

  // --- a store

  /** Makes this object `owner`'s store, once. */
  init(owner: string): void {
    const kv = this.ctx.storage.kv;
    if (!kv.get("store")) kv.put("store", { slug: "", owner, created: Date.now() });
  }

  /** The names on alto.town that its apps have in their DIDs, offered or not. */
  namesWithApps(): string[] {
    return [...new Set(this.#appRows().flatMap((r) => (r.town ? [r.town] : [])))];
  }

  /** When the store was made; null when it wasn't. */
  madeAt(): number | null {
    return this.ctx.storage.kv.get<{ created: number }>("store")?.created ?? null;
  }

  has(app: string): boolean {
    return !!this.#appRow(app);
  }

  slugs(): string[] {
    return this.#appRows().map((row) => row.slug);
  }

  /** Takes `app`, or with null the whole store, off everything it serves, or puts it back. */
  takedown(app: string | null, down: boolean): Promise<Answer<void>> {
    return answer(() => {
      if (app === null) this.ctx.storage.kv.put("down", down ? Date.now() : 0);
      else this.ctx.storage.sql.exec(`UPDATE apps SET down = ? WHERE slug = ?`, down ? Date.now() : null, this.#app(app).slug);
    });
  }

  #isDown(row?: AppRow): boolean {
    return !!this.ctx.storage.kv.get<number>("down") || !!row?.down;
  }

  #refuseDown(row?: AppRow): void {
    if (this.#isDown(row)) throw new MintError("taken-down", `Alto took down ${row?.down ? this.#words(row).name : "what you publish"}, so nothing new is published there. Write to contact@assistant-ui.com if that is a mistake.`, 403);
  }

  /** Refuses a deploy a person can't make now, whatever its build: of the app `slug`, which with `there` must be one already, or of a new one. */
  mayDeploy(slug?: string, there = false): Promise<Answer<void>> {
    return answer(() => void this.#mayDeploy(slug === undefined ? undefined : there ? this.#app(slug) : this.#appRow(checkSlug("app", slug))));
  }

  /** The times of the last day's deploys, for the next to add its own. */
  #mayDeploy(row: AppRow | undefined): number[] {
    this.#refuseDown(row);
    if (!row && this.#appRows().length >= MAX_APPS) throw new MintError("too-many", `One person has at most ${MAX_APPS} apps here.`, 409);
    const day = (this.ctx.storage.kv.get<number[]>("deploys") ?? []).filter((at) => at > Date.now() - 24 * 3600_000);
    if (day.length >= MAX_DEPLOYS_A_DAY) throw new MintError("too-many", `That is ${MAX_DEPLOYS_A_DAY} builds in a day, the most Alto takes. Try again tomorrow.`, 409);
    return day;
  }

  /**
   * Signs `bytes` as the next build of `app` (or of a new one, named after `title` but none of `taken`) and offers it. A
   * first publish may come twice, its answer lost (a browser sends it again by itself): `once` says it is the same. It is
   * on the app's own row for as long as that is there: a dialog opened before the app was published sends it however much
   * later. Where the row goes (a first build refused), nothing is left that could name another app.
   */
  publish(user: string, town: string, title: string, app: string | { once: string }, bytes: Uint8Array, taken: string[]): Promise<Answer<string>> {
    return answer(async () => {
      const once = typeof app === "string" ? null : app.once;
      const before = once === null ? app : this.ctx.storage.sql.exec(`SELECT slug FROM apps WHERE once = ?`, once).toArray()[0]?.slug;
      const slug = (before as string | undefined) ?? appSlug(title, (s) => taken.includes(s) || !!this.#appRow(s));
      // Its row is there, with `once`, before anything awaits (#deploy): two calls at once never make two apps of one.
      const { deployment } = await this.#deploy(user, slug, bytes, undefined, town, once);
      await this.#promote(user, slug, deployment.id);
      this.#list(slug, true);
      return slug;
    });
  }

  /** The name in the DID of the app `slug`. */
  townOf(slug: string): string {
    return this.#app(slug).town!;
  }

  /** The apps of this store as their person's shell shows them; `name`: theirs now. */
  published(name: string): PublishedApp[] {
    return this.#appRows().map((row) => ({
      slug: row.slug,
      did: this.#urls(row).did,
      name: this.#words(row).name,
      ...(row.once ? { once: row.once } : {}),
      ...(this.#isDown(row) ? { down: true as const } : this.#promotions(row.slug).length && !row.unlisted ? { page: townPage(name, row.slug) } : {}),
    }));
  }

  #store(user?: string): { slug: string; owner: string; created: number } {
    const s = this.ctx.storage.kv.get<{ slug: string; owner: string; created: number }>("store");
    if (!s) throw new MintError("no-store", "No such store.", 404);
    // The owner only, for now. Teams: the store's members, with roles, here.
    if (user !== undefined && s.owner !== user) throw new MintError("forbidden", "This store isn't yours.", 403);
    return s;
  }

  call(user: string, op: "apps", input: unknown): Promise<Answer<{ apps: MintApp[] }>>;
  call(user: string, op: string, input: unknown): Promise<Answer<unknown>>;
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
        return { apps: this.#appRows().map((r) => this.#listed(r)) };
      case "app": {
        const app = this.#listed(this.#app(checkSlug("app", i.app)));
        return { app, deployments: this.#deployments(app.slug).map((d) => ({ ...d, links: this.#links(d.hash, app) })), promotions: this.#promotions(app.slug) };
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
  deploy(user: string, app: unknown, bytes: Uint8Array, note?: unknown, town?: string): Promise<Answer<unknown>> {
    return answer(() => this.#deploy(user, app, bytes, note, town));
  }

  /** `town`: the person's name, which a new app of theirs is under for good. `once`: a new app's first publish (publish). */
  async #deploy(user: string, app: unknown, bytes: Uint8Array, note?: unknown, town: string | null = null, once: string | null = null) {
    this.#store(user);
    const slug = checkSlug("app", app);
    const text = typeof note === "string" ? cut(note.replace(/\s+/g, " ").trim(), MAX_NOTE) : "";
    const sql = this.ctx.storage.sql;
    // The build number is taken before anything awaits, so two deploys at once never share one.
    const now = Date.now();
    const known = this.#appRow(slug);
    if (town) this.ctx.storage.kv.put("deploys", [...this.#mayDeploy(known), now]);
    else this.#refuseDown(known);
    const urls = this.#urls(known ?? { slug, town });
    const build = known ? known.next_build : 1;
    const stamped = restamp(innerBundle(bytes), { did: urls.did, build, feed: urls.feed });
    if (known) sql.exec(`UPDATE apps SET next_build = ? WHERE slug = ?`, build + 1, slug);
    else sql.exec(`INSERT INTO apps (slug, name, description, created, next_build, town, once) VALUES (?, ?, ?, ?, ?, ?, ?)`, slug, stamped.name, stamped.description ?? null, now, build + 1, town, once);
    let hash: string;
    try {
      const signed = await signBundle(stamped.wbn, urls.did, [await this.#signer(slug)]);
      hash = (await this.#keep(urls.did, signed, user)).bundleHash;
    } catch (e) {
      // A refused first deploy leaves no app behind, unless another deploy took a build number since.
      if (!known) sql.exec(`DELETE FROM apps WHERE slug = ? AND next_build = ?`, slug, build + 1);
      throw e;
    }
    // The name and description are the build's only once the build is kept.
    if (known) sql.exec(`UPDATE apps SET name = ?, description = ? WHERE slug = ?`, stamped.name, stamped.description ?? null, slug);
    const d: Deployment = { id: newDeploymentId(), app: slug, build, version: stamped.version, hash, created: now, by: user, ...(text ? { note: text } : {}) };
    this.#insert(d, stamped);
    console.log(JSON.stringify({ src: "alto-cloud", event: "mint-deployed", did: urls.did, build }));
    return { deployment: { ...d, links: this.#links(d.hash, this.#urls(this.#app(slug))) }, did: urls.did, ...(stamped.replacedDid ? { replacedDid: stamped.replacedDid } : {}) };
  }

  /** A public file, as JSON; null for none. */
  async publicFile(app: string | null, file: string): Promise<unknown | null> {
    const s = this.ctx.storage.kv.get<{ slug: string }>("store");
    if (!s) return null;
    if (file === "catalog.json") {
      if (this.#isDown()) return null;
      const apps = this.#appRows().map((r) => this.#listed(r)).filter((a) => a.shown);
      return {
        name: s.slug,
        apps: apps.map((a) => ({
          id: a.did,
          name: a.shown!.name,
          description: a.shown!.description ?? "",
          publisher: s.slug,
          feed: a.feed,
          bundle: a.production!.links.bundle,
        })),
      };
    }
    const row = app ? this.#appRow(app) : undefined;
    return row ? this.#file(row, file) : null;
  }

  /** The apps this person's store offers on alto.town, or `app` alone when it is one of them. */
  shown(app: string | null): ShownApp[] {
    const rows = app ? [this.#appRow(app)].filter((r) => r !== undefined) : this.#appRows();
    return rows.flatMap((row) => (row.town && this.#shown(row)) || []);
  }

  /** `row` as anyone sees it, in production's own words: a newer deploy not yet promoted isn't there. Undefined while it isn't offered. */
  #shown(row: AppRow): ShownApp | undefined {
    const current = !row.unlisted && !this.#isDown(row) ? this.#promotions(row.slug)[0] : undefined;
    const d = current && this.#deployment(current.deployment);
    if (!d) return undefined;
    return { slug: row.slug, did: this.#urls(row).did, ...this.#words(row), version: d.version, updated: current.at };
  }

  /** What an app is called, everywhere: production's own words, offered now or not; the newest deploy's while it was never in production. */
  #words(row: AppRow): { name: string; description?: string } {
    const current = this.#promotions(row.slug)[0];
    const { name, description } = (current && this.#listing(current.deployment)) ?? row;
    return { name, ...(description ? { description } : {}) };
  }

  /** `app`'s file on <name>.alto.town (town.ts townFile), null for none: only under the name in its DID. */
  townFile(name: string, app: string, file: TownFile, own: boolean): unknown | null {
    const row = this.#appRow(app);
    if (!row || row.town !== name || (!own && !this.#promotions(app).length)) return null;
    return this.#file(row, file);
  }

  #file(row: AppRow, file: string): unknown | null {
    if (this.#isDown(row)) return null;
    const urls = this.#urls(row);
    if (file === "did.json") {
      const key = this.ctx.storage.sql.exec(`SELECT public_raw, p384_raw FROM keys WHERE app = ?`, row.slug).toArray()[0];
      if (!key) return null;
      const primary = storedPublicKey(new Uint8Array(key.public_raw as ArrayBuffer));
      const keys: PublicKey[] = key.p384_raw
        ? [{ type: "p384", raw: new Uint8Array(key.p384_raw as ArrayBuffer) }, primary]
        : [primary];
      return didDocument(urls.did, keys, urls.feed, FROM_MINT.did === urls.did && FROM_MINT.proof ? { to: newDid(FROM_MINT.app), proof: FROM_MINT.proof } : undefined);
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

  /** The proof that an app of this old store moves to `to`, whose document names it, for its owner. */
  signMove(user: string, slug: string, to: string): Promise<Answer<{ did: string; to: string; proof: string }>> {
    return answer(async () => {
      this.#store(user);
      const { did } = this.#urls(this.#app(slug));
      await this.#takes(to, did);
      const k = this.ctx.storage.sql.exec(`SELECT private_pkcs8, public_raw, p384_pkcs8, p384_raw FROM keys WHERE app = ?`, slug).one();
      const key = await importMintPrivateKey((k.p384_pkcs8 ?? k.private_pkcs8) as ArrayBuffer, new Uint8Array((k.p384_raw ?? k.public_raw) as ArrayBuffer));
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-move-signed", did, to }));
      return { did, to, proof: toBase64Url(await signWithMintKey(key, moveStatement(did, to))) };
    });
  }

  // --- a held key ("k:<did>")

  heldAdd(user: string, did: string, pkcs8: Uint8Array): Promise<Answer<unknown>> {
    return answer(() => this.#heldAdd(user, did, pkcs8));
  }

  async #heldAdd(user: string, did: string, pkcs8: Uint8Array): Promise<unknown> {
    let key: CryptoKey | undefined;
    for (const algo of [{ name: "ECDSA", namedCurve: "P-384" } as const, { name: "Ed25519" } as const]) {
      try {
        key = await crypto.subtle.importKey("pkcs8", pkcs8 as Uint8Array<ArrayBuffer>, algo, true, ["sign"]);
        break;
      } catch {
        // Try next supported algorithm.
      }
    }
    if (!key) throw new MintError("bad-key", "That isn't a P-384 or Ed25519 private key (PKCS#8).");
    const pub = parseJwk(await crypto.subtle.exportKey("jwk", key));
    if (!pub) throw new MintError("bad-key", "That isn't a P-384 or Ed25519 private key (PKCS#8).");
    const at = Date.now();
    const challenge = addChallenge(did, at);
    const sig = await signWithMintKey(key, new TextEncoder().encode(challenge));
    if (!(await signedByDid(did, challenge, sig, this.#didFetcher()))) {
      throw new MintError("not-listed", `${did}'s DID document doesn't list this key now, or can't be read. Mint holds only a key the app's DID lists.`, 403);
    }
    return this.#hold(user, did, pkcs8, pub.raw, "added");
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
   * document lists it too (mintSign checks the live document), so the answer is what to list there. A DID whose
   * document isn't there yet (a new app) needs no proof: there is no key to prove with, and a key Mint holds for it
   * signs nothing until its publisher lists that key.
   */
  heldCreate(user: string, did: string, challenge?: string, sig?: Uint8Array): Promise<Answer<unknown>> {
    return answer(async () => {
      const kv = this.ctx.storage.kv;
      if (challenge === undefined || !sig?.length) {
        const now = await readDidDocument(did, this.#didFetcher());
        if (!now.reached || now.doc !== undefined) {
          throw new MintError("no-proof", "Prove you control the app's DID: sign a key-challenge with a key its DID document lists (mint key create <did> --key <file.pem>).", 403);
        }
        return this.#create(user, did, false);
      }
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
      return this.#create(user, did, true);
    });
  }

  /**
   * key-rotate: a new P-384 key beside the one Mint holds, for its owner. Nothing changes until the DID document lists
   * it; from then on it is the app's key (#current). The old one stays: builds it signed run for as long as the document
   * lists it. Asked again before the document lists the new key, it answers the same one.
   */
  heldRotate(user: string, did: string): Promise<Answer<unknown>> {
    return answer(async () => {
      const said = ({ publicRaw }: HeldKey) => ({ did, key: toMultikey(storedPublicKey(fromBase64(publicRaw))) });
      const before = this.#owned(user, did);
      const inUse = !!before.next && (await this.#current(before)).publicRaw === before.next.publicRaw;
      if (before.next && !inUse) return said(before.next);
      const { pkcs8, raw } = await generateP384Key();
      const sealed = await sealKey(this.env, heldSeal(did), toBase64Url(pkcs8));
      // Read again: another call may have made one, or changed whose key it is, while this one awaited.
      const h = this.#owned(user, did);
      if (h.next?.publicRaw !== before.next?.publicRaw) return said(h.next ?? h);
      const next = { sealed, publicRaw: toBase64Url(raw), created: Date.now() };
      const [current, ...old] = keysOf(h);
      this.ctx.storage.kv.put("held", { ...h, ...current!, next, ...(old.length ? { old } : {}) } satisfies Held);
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-key-rotated", did }));
      return said(next);
    });
  }

  /**
   * The app's key now: the newest one held that its DID document lists, as read live. With none listed, the one it had
   * before any rotation under way: what is signed is checked against the document anyway. Throws when the document
   * can't be read: then nobody knows which key is the app's. `listed`: throws with none listed too, for what no
   * document is checked against afterwards (a move).
   */
  async #current(h: Held, listed = false): Promise<HeldKey> {
    const keys = keysOf(h);
    if (keys.length === 1 && !listed) return keys[0]!;
    const found = await allowedKeys(parseDid(h.did)!, this.#didFetcher());
    if (!found.reached) throw new MintError("unread", `Mint couldn't read ${h.did}'s DID document, so it can't tell which of the app's keys is in use. Try again.`, 503, { cause: found.why });
    const current = keys.find((k) => found.keys.includes(formOf(k)));
    if (!current && listed) throw new MintError("not-listed", `${h.did}'s DID document lists none of the keys Mint holds for it now.`, 403);
    return current ?? keys[h.next ? 1 : 0]!;
  }

  /** Where one of the app's keys is, by its public half: a rotation may move it from one place to another meanwhile. */
  #keyPlace(publicRaw: string): SealedPlace {
    const kv = this.ctx.storage.kv;
    return {
      read: () => {
        const h = kv.get<Held>("held");
        return h && keysOf(h).find((k) => k.publicRaw === publicRaw)?.sealed;
      },
      write: (sealed) => {
        const put = <K extends HeldKey>(k: K): K => (k.publicRaw === publicRaw ? { ...k, sealed } : k);
        const h = put(kv.get<Held>("held")!);
        kv.put("held", { ...h, ...(h.next ? { next: put(h.next) } : {}), ...(h.old ? { old: h.old.map(put) } : {}) } satisfies Held);
      },
    };
  }

  /** What is sealed here, by secret: every key held for the app, those before and after a rotation too; `move`: sealed again first (operator.ts). */
  sealed(move: boolean): Promise<SealedTally> {
    const h = this.ctx.storage.kv.get<Held>("held");
    return tallySealed(this.env, h ? keysOf(h).map((k) => [heldSeal(h.did), this.#keyPlace(k.publicRaw)] as const) : [], move);
  }

  /** #current, opened, for signing. */
  async #heldKey(h: Held, listed = false): Promise<{ key: CryptoKey; raw: Uint8Array }> {
    const k = await this.#current(h, listed);
    const raw = fromBase64(k.publicRaw);
    const pkcs8 = fromBase64(await openKey(this.env, heldSeal(h.did), k.sealed, this.#keyPlace(k.publicRaw)));
    return { key: await importMintPrivateKey(pkcs8, raw), raw };
  }

  /** A new key Mint makes for `did`; `proved` when the caller proved control of the DID (else it replaces no one's). */
  async #create(user: string, did: string, proved: boolean): Promise<unknown> {
    const mine = this.ctx.storage.kv.get<Held>("held");
    if (mine?.owner === user) throw new MintError("has-key", `You hold a key for ${did} here already (${toMultikey(storedPublicKey(fromBase64((await this.#current(mine)).publicRaw)))}). Remove it first for a new one.`, 409);
    const { pkcs8, raw } = await generateP384Key();
    const out = (await this.#hold(user, did, pkcs8, raw, "created", proved)) as { key: string; replaced?: true };
    return { did, key: out.key, created: true, ...(out.replaced ? { replaced: true } : {}) };
  }

  /**
   * Keeps `pkcs8` sealed as the key `user` holds for `did`; the caller has shown it controls the DID (an added key the
   * document lists, or key-create's proof). Another account's keys are the app's while the document lists any of them: one the
   * app rotated out (a leaked key, a collaborator's who left), or one Mint created that was never listed, gives way. A
   * document that can't be read keeps it. That rule rests on the caller's proof of control: a caller with none
   * (`proved` false: key-create for a DID with no document yet) never replaces another account's key, or anyone signed
   * in could take a new app's key before its document lands.
   */
  async #hold(user: string, did: string, pkcs8: Uint8Array, raw: Uint8Array, how: "added" | "created", proved = true): Promise<unknown> {
    const kv = this.ctx.storage.kv;
    const at = Date.now();
    const taken = () => new MintError("held", `Mint holds a key for ${did} under another account already, one its DID document still lists; its owner removes it first.`, 409);
    const other = kv.get<Held>("held");
    let rotated = false;
    if (other && other.owner !== user && !proved) {
      throw new MintError("held", `Mint holds a key for ${did} under another account already. Pick another name, or prove control of the DID with a key its document lists.`, 409);
    }
    if (other && other.owner !== user) {
      const now = await allowedKeys(parseDid(did)!, this.#didFetcher());
      if (!now.reached || keysOf(other).some((k) => now.keys.includes(formOf(k)))) throw taken();
      rotated = true;
    }
    const sealed = await sealKey(this.env, heldSeal(did), toBase64Url(pkcs8));
    // Another add may have landed while this one awaited: only the keys just found unlisted give way.
    const had = kv.get<Held>("held");
    const replacing = !!had && had.owner !== user;
    if (replacing && !(rotated && had.owner === other!.owner && keysOf(had).every((k) => keysOf(other!).some((o) => o.publicRaw === k.publicRaw)))) throw taken();
    // The owner's own keys from before stay beside the new one.
    const publicRaw = toBase64Url(raw);
    const old = had && !replacing ? keysOf(had).filter((k) => k.publicRaw !== publicRaw) : [];
    // The replaced owner's members go with their key.
    kv.put("held", {
      did,
      owner: user,
      members: replacing ? [] : (had?.members ?? []),
      sealed,
      publicRaw,
      created: how === "created" || replacing ? at : (had?.created ?? at),
      ...(old.length ? { old } : {}),
    } satisfies Held);
    if (replacing) console.log(JSON.stringify({ src: "alto-cloud", event: "mint-key-replaced", did, reason: "unlisted", how }));
    else console.log(JSON.stringify({ src: "alto-cloud", event: `mint-key-${how}`, did, replaced: !!had }));
    return { did, key: toMultikey(storedPublicKey(raw)), ...(had ? { replaced: true } : {}) };
  }

  /**
   * key-carry's first half, in the old DID's object: its owner's key (PKCS#8, base64url) for `to`, when `to`'s live
   * document names this DID in AltoMovedFrom. The new DID's object then adds it as it adds any key (heldAdd).
   */
  heldCarry(user: string, did: string, to: string): Promise<Answer<{ key: string }>> {
    return answer(async () => {
      const h = await this.#movingTo(user, did, to);
      const k = await this.#current(h);
      const pkcs8 = await openKey(this.env, heldSeal(did), k.sealed, this.#keyPlace(k.publicRaw));
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-key-carried", did, to }));
      return { key: pkcs8 };
    });
  }

  /**
   * key-sign-move: the proof of `did`'s move to `to` (identity.ts moveStatement), for its key's owner, base64url; and,
   * for a did:key, the same move as an op signed now (identity.ts MoveOp), what a did:key moves by.
   */
  heldSignMove(user: string, did: string, to: string): Promise<Answer<{ did: string; to: string; proof: string; op?: MoveOp }>> {
    return answer(async () => {
      const h = await this.#movingTo(user, did, to);
      const { key } = await this.#heldKey(h, true);
      const sig = await signWithMintKey(key, moveStatement(did, to));
      const op = parseDid(did)?.method === "key" ? await signMoveOp(did, to, (data) => signWithMintKey(key, data)) : undefined;
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-move-signed", did, to }));
      return { did, to, proof: toBase64Url(sig), ...(op ? { op } : {}) };
    });
  }

  /** What `user` owns for `did`, when `to`'s live document names `did` as moved from: Mint helps only a move `to` takes. */
  async #movingTo(user: string, did: string, to: string): Promise<Held> {
    const h = this.#owned(user, did);
    await this.#takes(to, did);
    return h;
  }

  /** Throws unless `to`'s live document names `did` as moved from. */
  async #takes(to: string, did: string): Promise<void> {
    const next = await readDidDocument(to, this.#didFetcher());
    if (next.doc === undefined || !movedFromDidDocument(next.doc, to).includes(did)) {
      throw new MintError("not-moved", `${to}'s DID document doesn't name ${did} as moved from (AltoMovedFrom or alsoKnownAs), or can't be read.`, 403);
    }
  }

  heldRemove(user: string, did: string): Promise<Answer<unknown>> {
    return answer(() => {
      this.#owned(user, did);
      this.ctx.storage.kv.delete("held");
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-key-removed", did }));
      return { did, removed: true };
    });
  }

  /** The key held here, if `user` owns it or signs with it, and who else signs with it. */
  heldOf(user: string): { did: string; owner: boolean; members: string[] } | null {
    const h = this.ctx.storage.kv.get<Held>("held");
    if (!h || (h.owner !== user && !h.members.includes(user))) return null;
    const members = h.members.filter((m) => m !== user);
    // The last one on a key without an owner has it like one: it goes with them (heldLeave).
    return { did: h.did, owner: h.owner === user || (!h.owner && !members.length), members };
  }

  /**
   * `user`'s account is deleted (operator.ts). A key they own passes to `to`, one of those they shared it with, whom they
   * named. Without a name it has no owner from then on: those people go on signing the app's builds, and nobody shares,
   * moves or removes the key, which was the owner's alone to do. One nobody else signs with is deleted: nobody can publish
   * as them, and copies people have keep running.
   */
  heldLeave(user: string, to?: string): "passed" | "kept" | "deleted" | "left" | null {
    const kv = this.ctx.storage.kv;
    kv.delete(`challenges:${user}`);
    const h = kv.get<Held>("held");
    if (!h || (h.owner !== user && !h.members.includes(user))) return null;
    const members = h.members.filter((m) => m !== user);
    const did = !members.length && (h.owner === user || !h.owner) ? "deleted" : h.owner !== user ? "left" : to && members.includes(to) ? "passed" : "kept";
    if (did === "deleted") kv.delete("held");
    else kv.put("held", { ...h, owner: did === "left" ? h.owner : did === "passed" ? to! : "", members: did === "passed" ? members.filter((m) => m !== to) : members } satisfies Held);
    console.log(JSON.stringify({ src: "alto-cloud", event: "mint-key-owner-left", did: h.did, key: did }));
    return did;
  }

  /** Refuses whoever heldShare would, for a caller that asks before it looks the person up. */
  heldOwned(user: string, did: string): Promise<Answer<true>> {
    return answer(() => (this.#owned(user, did), true as const));
  }

  heldShare(user: string, did: string, member: string, add: boolean): Promise<Answer<unknown>> {
    return answer(() => {
      const r = this.#shareHeld(this.#owned(user, did), member, add);
      if ("refused" in r) throw new MintError(r.refused.code, r.refused.message, r.refused.status);
      return { did, members: r.members };
    });
  }

  /** Whose key this is and whether `person` signs with it, for an admin of Alto (admin-changes.ts). */
  heldAdminLook(person: string): AdminLook {
    const h = this.ctx.storage.kv.get<Held>("held");
    // One without an owner (heldLeave) is nobody's to share: there is nobody to tell.
    if (!h?.owner) return { refused: { code: "not-held", message: h ? "That app's key has no owner any more, so it can't be shared." : "Mint holds no key for that app.", status: 404 } };
    return { ok: { owner: h.owner, role: h.members.includes(person) ? "signer" : null } };
  }

  /** Shares it with `person`, or takes them off, as an admin confirmed it, and keeps the change's id in the same write. */
  heldAdminSet({ id, person, role, owner, was, until }: AdminSet): { ok: true } | { refused: AdminRefusal } {
    const now = this.heldAdminLook(person);
    if ("refused" in now) return now;
    if (Date.now() > until || now.ok.owner !== owner || now.ok.role !== was || person === owner) return { refused: CHANGED_SINCE };
    const r = this.#shareHeld(this.ctx.storage.kv.get<Held>("held")!, person, role !== null);
    if ("refused" in r) return r;
    this.ctx.storage.kv.put("admin-made", withMade(this.ctx.storage.kv.get<AdminMade>("admin-made"), id, Date.now()));
    return { ok: true };
  }
  /** Whether an admin's change was made here (admin-changes.ts), also when the key is gone since. */
  heldAdminMade(id: string): boolean {
    return id in (this.ctx.storage.kv.get<AdminMade>("admin-made") ?? {});
  }

  #shareHeld(h: Held, member: string, add: boolean): { ok: true; members: number } | { refused: AdminRefusal } {
    const members = add ? [...new Set([...h.members, member])].filter((m) => m !== h.owner) : h.members.filter((m) => m !== member);
    if (members.length > 50) return { refused: { code: "too-many", message: "A key is shared with at most 50 accounts.", status: 409 } };
    this.ctx.storage.kv.put("held", { ...h, members } satisfies Held);
    return { ok: true, members: members.length };
  }

  heldSign(user: string, did: string, wbn: Uint8Array): Promise<Answer<Signed>> {
    return answer(() => this.#heldSign(user, did, wbn));
  }

  async #heldSign(user: string, did: string, wbn: Uint8Array): Promise<Signed> {
    const h = this.#held(user, did);
    const { key, raw } = await this.#heldKey(h);
    const signer = webCryptoSigner(key, raw);
    let bundle = await signBundle(wbn, did, [signer]);
    if (ALTO_LINE.has(did)) bundle = withSignatures(bundle, await signatures(parseAppHead(bundle).buildHash, [signer], "alto-bundle-integrity\n"));
    // The checks Alto and the App Store run, against the DID document as it is now: only a build that would run goes back.
    let hash: string;
    try {
      hash = (await verifyBundle(bundle, { fetcher: this.#didFetcher() })).bundleHash;
    } catch (e) {
      // Its checks throw VerifyError, and the DID's own (identity.ts) a plain Error: either way, nothing goes back.
      throw keptBack(e);
    }
    const at = Date.now();
    const sig = await signWithMintKey(key, new TextEncoder().encode(partsProof(did, bundle.length, hash, at)));
    console.log(JSON.stringify({ src: "alto-cloud", event: "mint-signed", did, bytes: bundle.length }));
    return { bundle, did, hash, proof: `at=${at}&sig=${toBase64Url(sig)}` };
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
    type Open = { user: string; key: string; upload: string; size: number; expires: number };
    const uploads = () => kv.get<Record<string, Open>>("sign-parts") ?? {};
    const save = (u: Record<string, Open>) => kv.put("sign-parts", u);
    const opened = (id: string) => {
      const u = uploads()[id];
      if (!u || u.user !== user || u.expires < now) throw new MintError("no-upload", "That signing upload isn't open: start it again.", 404);
      return u;
    };
    if (step.step === "begin") {
      if (!Number.isSafeInteger(step.size) || step.size <= 0 || step.size > MAX_PARTS_BUNDLE_BYTES) throw new MintError("too-big", `A build is at most ${MAX_PARTS_BUNDLE_BYTES >> 30} GB.`, 413);
      // Ended or forgotten uploads go first: aborted in R2, which drops their parts.
      const gone = Object.entries(uploads()).filter(([, u]) => u.expires < now || u.user === user);
      for (const [, u] of gone) await bucket.resumeMultipartUpload(u.key, u.upload).abort().catch(() => {});
      const id = toBase64Url(crypto.getRandomValues(new Uint8Array(16)));
      const key = `mint-sign/${id}`;
      const upload = await bucket.createMultipartUpload(key);
      // Read again: another account's may have begun, or ended, while this one waited.
      const all = uploads();
      for (const [old] of gone) delete all[old];
      save({ ...all, [id]: { user, key, upload: upload.uploadId, size: step.size, expires: now + SIGN_PARTS_MS } });
      return { id, partBytes: BUNDLE_PART_BYTES, parts: Math.ceil(step.size / BUNDLE_PART_BYTES) };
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
        throw new MintError("bad-parts", `Mint couldn't put the parts together (${e instanceof Error ? e.message : String(e)}). Try again.`, 503, { cause: e });
      }
      if (size !== u.size) throw new MintError("bad-parts", `The parts make ${size} bytes, not the ${u.size} the upload began with.`);
      const staged = async (start: number, end: number) => {
        const stop = Math.min(end, size);
        if (start >= stop) return new Uint8Array(0);
        try {
          const o = await bucket.get(u.key, { range: { offset: start, length: stop - start } });
          return new Uint8Array(await o!.arrayBuffer());
        } catch (cause) {
          throw new MintError("unread", "Mint couldn't read the build back to sign it. Try again.", 503, { cause });
        }
      };
      // The unsigned head: the section table, its hashes, the primary page and the manifest that names the app.
      let headBytes = await staged(0, HEAD_READ);
      let app;
      for (;;) {
        try {
          app = parseAppHead(headBytes);
          break;
        } catch (e) {
          const need = e instanceof FormatError && e.truncated ? Math.min(Math.max(headBytes.length * 4, e.need ?? 0), MAX_HEAD) : 0;
          if (need <= headBytes.length || headBytes.length >= size) throw new MintError("not-a-bundle", "Send the build as an unsigned Alto bundle (alto pack writes one).");
          headBytes = await staged(0, need);
        }
      }
      if (app.signatures.length) throw new MintError("not-a-bundle", "Send the build unsigned: Mint signs it.");
      const named = bootManifestInfo(app.manifest).did;
      if (named !== did) throw new MintError("no-did", `The bundle's manifest names ${named ?? "no app"} (alto.did), not ${did}: Mint signs as the app its manifest names.`);
      const { key, raw } = await this.#heldKey(h);
      const [pair] = await signatures(app.buildHash, [webCryptoSigner(key, raw)]);
      let layout: ReturnType<typeof resignedLayout>;
      try {
        layout = resignedLayout(headBytes, size, [pair!]);
      } catch (e) {
        throw new MintError("not-a-bundle", e instanceof Error ? e.message : String(e));
      }
      // The signed build, as the author's machine will put it together: the new head, the staged responses, its length.
      const L = layout.head.length;
      const body = layout.to - layout.from;
      const read = async (start: number, end: number) => {
        const stop = Math.min(end, layout.size);
        if (start >= stop) return new Uint8Array(0);
        const out = new Uint8Array(stop - start);
        if (start < L) out.set(layout.head.subarray(start, Math.min(stop, L)));
        const from = Math.max(start, L);
        const to = Math.min(stop, L + body);
        if (to > from) out.set(await staged(layout.from + from - L, layout.from + to - L), from - start);
        if (stop > L + body) out.set(layout.trailer.subarray(Math.max(start, L + body) - L - body, stop - L - body), Math.max(start, L + body) - start);
        return out;
      };
      // The App Store's own check of a build sent in parts, by ranges.
      try {
        await verifyDeployRange({ read }, { fetcher: this.#didFetcher(), frontendOnly: true });
      } catch (e) {
        throw keptBack(e);
      }
      const hash = hex(app.buildHash);
      const at = Date.now();
      const sig = await signWithMintKey(key, new TextEncoder().encode(partsProof(did, layout.size, hash, at)));
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-signed", did, bytes: layout.size, parts: step.etags.length }));
      return { did, signature: [pair![0], toBase64Url(pair![1])], hash, proof: `at=${at}&sig=${toBase64Url(sig)}` } satisfies SignedParts;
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
      const { key } = await this.#heldKey(h);
      const sig = await signWithMintKey(key, new TextEncoder().encode(text));
      // The check the cloud and hosts run, against the DID document as it is now: only an upload they'd take goes back.
      if (!(await signedByDid(did, text, sig, this.#didFetcher()))) {
        throw new MintError("not-listed", `${did}'s DID document doesn't list the key Mint holds for it now, or can't be read.`, 403);
      }
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-signed-secrets", did }));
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
    if (h.owner !== user) throw notOwner(did);
    return h;
  }

  #didFetcher() {
    return didFetcher(this.env, this.ctx.exports);
  }

  // --- inside

  /** unlist (listed false) and relist: the store's catalog and the app's feed offer it or don't; nothing else changes. */
  #list(slug: string, listed: boolean): unknown {
    if (listed) this.#refuseDown(this.#app(slug));
    const unchanged = listed === !this.#app(slug).unlisted;
    if (!unchanged) {
      this.ctx.storage.sql.exec(`UPDATE apps SET unlisted = ? WHERE slug = ?`, listed ? null : Date.now(), slug);
      console.log(JSON.stringify({ src: "alto-cloud", event: listed ? "mint-relisted" : "mint-unlisted", app: slug }));
    }
    return { app: this.#listed(this.#app(slug)), ...(unchanged ? { unchanged: true } : {}) };
  }

  async #promote(user: string, slug: string, id: string): Promise<unknown> {
    if (!DEPLOYMENT_ID.test(id)) throw new MintError("bad-deployment", "Name the deployment by its id (d_…).", 400);
    const target = this.#deployment(id);
    if (!target || target.app !== slug) throw new MintError("no-deployment", `${slug} has no deployment ${id}.`, 404);
    this.#refuseDown(this.#app(slug));
    const history = this.#promotions(slug);
    const kind = promotionKind(target, history);
    let promoted = target;
    // A build the cloud pruned (AppBuilds.#makeRoom) can't go live: the feed would link a bundle that isn't there.
    if (kind === "as-is" && !(await this.env.BUNDLES.head(bundleObject(this.#urls(this.#app(slug)).did, target.hash)))) {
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
      console.log(JSON.stringify({ src: "alto-cloud", event: "mint-promoted", app: slug, build: promoted.build, rollback: kind === "restamp" }));
    }
    const app = this.#app(slug);
    return { production: { ...promoted, links: this.#links(promoted.hash, this.#urls(app)) }, ...(app.unlisted ? { unlisted: app.unlisted } : {}), ...(kind === "restamp" ? { rollbackOf: target.id } : {}), ...(kind === "current" ? { unchanged: true } : {}) };
  }

  /** An older deployment's contents as a new, higher build: what a rollback promotes. */
  async #restampAs(user: string, target: Deployment): Promise<Deployment> {
    const row = this.#appRow(target.app)!;
    const urls = this.#urls(row);
    const build = row.next_build;
    this.ctx.storage.sql.exec(`UPDATE apps SET next_build = ? WHERE slug = ?`, build + 1, target.app);
    const kept = await this.env.BUNDLES.get(bundleObject(urls.did, target.hash));
    if (!kept) throw new MintError("gone", `The cloud no longer keeps build ${target.build}, so Mint can't go back to it.`, 410);
    const old = innerBundle(new Uint8Array(await kept.arrayBuffer()));
    const stamped = restamp(old, { did: urls.did, build, feed: urls.feed });
    const signed = await signBundle(stamped.wbn, urls.did, [await this.#signer(target.app)]);
    const record = await this.#keep(urls.did, signed, user);
    const d: Deployment = { id: newDeploymentId(), app: target.app, build, version: target.version, hash: record.bundleHash, created: Date.now(), by: user, rollbackOf: target.rollbackOf ?? target.id };
    if (target.note) d.note = target.note;
    this.#insert(d, stamped);
    return d;
  }

  /** Has the cloud's AppStore verify the signed build (the sandbox's own checks, against our DID document) and keep it. */
  async #keep(did: string, signed: Uint8Array, by: string) {
    try {
      // Kept whether or not it has a backend: Mint's builds are served by hash from here.
      // An app that moved to another DID builds there now; one that moved here keeps its store under the old DID.
      const to = await movedTo(this.ctx.exports, did);
      if (to) throw new Error(`This app moved to ${to}.`);
      return await (await this.#appStore(did)).put(signed, did, { frontendOnly: true, by });
    } catch (e) {
      throw new MintError("refused", `The cloud refused the build: ${e instanceof Error ? e.message : String(e)}`, 400);
    }
  }

  async #appStore(did: string) {
    const exports = this.ctx.exports;
    return appStore(exports, await storageDid(exports, did));
  }

  /** The app's signer: P-384 key, made on first use (or rotated alongside a legacy Ed25519 key on next deploy). */
  async #signer(slug: string) {
    const sql = this.ctx.storage.sql;
    let row = sql.exec(`SELECT private_pkcs8, public_raw, p384_pkcs8, p384_raw FROM keys WHERE app = ?`, slug).toArray()[0];
    if (!row) {
      const { pkcs8, raw } = await generateP384Key();
      // Another deploy may have made it while this one awaited: the first one stays.
      sql.exec(`INSERT OR IGNORE INTO keys (app, private_pkcs8, public_raw, created) VALUES (?, ?, ?, ?)`, slug, pkcs8, raw, Date.now());
      row = sql.exec(`SELECT private_pkcs8, public_raw, p384_pkcs8, p384_raw FROM keys WHERE app = ?`, slug).one();
    }
    const existingRaw = new Uint8Array(row.public_raw as ArrayBuffer);
    if (existingRaw.length === 49) {
      const privateKey = await importMintPrivateKey(row.private_pkcs8 as ArrayBuffer, existingRaw);
      return webCryptoSigner(privateKey, existingRaw);
    }
    // Legacy Ed25519 app: generate a P-384 key alongside it so did.json lists both and new builds sign with P-384.
    if (!row.p384_raw) {
      const { pkcs8, raw } = await generateP384Key();
      sql.exec(`UPDATE keys SET p384_pkcs8 = ?, p384_raw = ? WHERE app = ? AND p384_raw IS NULL`, pkcs8, raw, slug);
      row = sql.exec(`SELECT p384_pkcs8, p384_raw FROM keys WHERE app = ?`, slug).one();
    }
    const p384Raw = new Uint8Array(row.p384_raw as ArrayBuffer);
    const privateKey = await importMintPrivateKey(row.p384_pkcs8 as ArrayBuffer, p384Raw);
    return webCryptoSigner(privateKey, p384Raw);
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

  #links(hash: string, { did }: Pick<MintApp, "did">): Links {
    const bundle = bundleUrl(did, hash);
    return { bundle, open: openLink(mintOrigin(this.env), bundle) };
  }

  /** Where an app lives: on alto.town under the name it was published with, or in its store from before. */
  #urls(row: Pick<AppRow, "slug" | "town">): { did: string; feed: string } {
    return row.town ? { did: townDid(row.town, row.slug), feed: townFeed(row.town, row.slug) } : mintUrls(mintOrigin(this.env), this.#store().slug, row.slug);
  }

  #appRow(slug: string): AppRow | undefined {
    return this.ctx.storage.sql.exec(`SELECT slug, name, description, created, next_build, unlisted, town, down, once FROM apps WHERE slug = ?`, slug).toArray()[0] as never;
  }

  #app(slug: string) {
    const row = this.#appRow(slug);
    if (!row) throw new MintError("no-app", `Your store has no app ${slug}. Deploy it first: mint deploy --app ${slug}.`, 404);
    return row;
  }

  #listed(row: AppRow): MintApp {
    const urls = this.#urls(row);
    const current = this.#promotions(row.slug)[0];
    const d = current && this.#deployment(current.deployment);
    const n = this.ctx.storage.sql.exec(`SELECT count(*) AS n FROM deployments WHERE app = ?`, row.slug).one().n as number;
    const shown = this.#shown(row);
    return {
      slug: row.slug,
      ...this.#words(row),
      did: urls.did,
      feed: urls.feed,
      created: row.created,
      production: d ? { ...d, promoted: current.at, links: this.#links(d.hash, urls) } : null,
      deployments: n,
      ...(row.unlisted ? { unlisted: row.unlisted } : {}),
      ...(this.#isDown(row) ? { down: true as const } : {}),
      ...(shown ? { shown } : {}),
    };
  }

  #appRows(): AppRow[] {
    return this.ctx.storage.sql.exec(`SELECT slug, name, description, created, next_build, unlisted, town, down, once FROM apps ORDER BY slug`).toArray() as never;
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
