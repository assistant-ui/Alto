// The Alto Recovery Log (AUI-1063): a public, append-only log of first-party apps' moves to another DID. Its format,
// what an entry proves and what its key can do are on its own page (recovery-log-page.ts), served with it at
// https://alto-os.com/api/cloud/recovery-log. tlog.ts has the tree, the proofs and the signed heads.
//
// One kind of entry, a succession: `from`'s app is now `to`'s, as a host found it (pending), committed it or cancelled
// it. The log sets each entry's `time`, which the host counts its 72 hours from (did-moves.ts), and `published`, when
// it was really written. Usually they are the same; SET_TIMES (move-times.ts) holds the earlier times the log sets.
//
// What makes an entry count is checked twice, here before it is written and by the host before it uses it
// (countedFrom), and the host reads both documents itself besides:
//   - both DIDs are Alto's own, for the same app (firstPartyMove);
//   - `from`'s document points at `to` with its key's proof, and `to`'s names `from` back (checkMove);
//   - it is in the log under a head signed by the key the host pins (RECOVERY_LOG_VKEY), and that head extends the last
//     one the host saw, so the log can't take back or rewrite what it showed this host.
//
// The log's key is Ed25519, made here on first use and kept in this object sealed with the cloud's at-rest secret, as
// Mint keeps the keys it holds. No route returns it, nothing logs it, and it signs only this log's heads. To rotate it:
// a new object with a new key and a new origin (RECOVERY_LOG_ORIGIN), and the hosts' pin changed with it.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { checkMove, keysFromDidDocument, parseDid, readDidDocument, verifyMoveProof } from "../../../../packages/app-bundle/src/swbn/identity";
import { fromBase64, toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys";
import { openKey, sealKey, tallySealed, type Sealed, type SealedPlace, type SealedTally } from "../../ai-keys";
import { b64 } from "../../b64";
import { consistencyProof, inclusionProof, leafHash, openCheckpoint, rootOf, signCheckpoint, unb64, verifyConsistency, verifyInclusion, vkeyOf, type Hash } from "./tlog";
import { SET_TIMES } from "../did/move-times";
import { didFetcher } from "../did/documents";
import { log } from "../../platform/log";
import type { Env } from "../../platform/config";

/** The log's name: its checkpoints' origin and its key's name. */
export const RECOVERY_LOG_ORIGIN = "alto-os.com/recovery-log";

/**
 * The log's verifier key, which this host pins (GET /api/cloud/recovery-log/key says it).
 */
export const RECOVERY_LOG_VKEY = "alto-os.com/recovery-log+2163efd8+ARU5is92SPjQjlwuqi2NLVyj9kpvySMeeLQ0rsqk4Sv/";

const FROM = /^did:web:appos\.assistant-ui\.workers\.dev:apps:([a-z0-9][a-z0-9-]{0,62})$/;
const TO = /^did:web:alto-os\.com:apps:([a-z0-9][a-z0-9-]{0,62})$/;

/** The app both DIDs name, when both are on Alto's own domains: the only moves this log takes. */
export function firstPartyMove(from: string, to: string): string | undefined {
  const app = parseDid(from) && FROM.exec(from)?.[1];
  return app && parseDid(to) && TO.exec(to)?.[1] === app ? app : undefined;
}

type State = "pending" | "committed" | "cancelled";

/** An entry, as its leaf spells it (JSON, version 1). The leaf's bytes are what the tree holds: never re-spell one. */
interface Entry {
  v: 1;
  type: "succession";
  state: State;
  from: string;
  to: string;
  /**
   * Ms since 1970, the host's: when it first saw the documents point at each other, this time round. An entry counts for
   * that stretch of pointing alone, so none counts for a move that was cancelled and started again.
   */
  seen: number;
  /** Ms since 1970, set by the log: when the move was found (a host counts from it), committed or cancelled. */
  time: number;
  /** Ms since 1970: when the log wrote the entry. */
  published: number;
  /** Pending: `from`'s key's signature over the move (identity.ts moveStatement), and that key as its document listed it. */
  proof?: string;
  key?: string;
}

/** An entry with everything a host needs to check it. */
export interface LoggedEntry {
  leaf: string;
  index: number;
  checkpoint: string;
  inclusion: string[];
  /** From the head the host knew to this checkpoint's. */
  consistency: string[];
}

const SEAL = "recovery-log-key";
/** The log's key as it is kept: the private half sealed (ai-keys.ts). */
interface Kept {
  pub: string;
  sealed: Sealed;
}

export class RecoveryLog extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS entries (idx INTEGER PRIMARY KEY, from_did TEXT NOT NULL, leaf TEXT NOT NULL)`);
  }

  /** The leaves, in order: the first `size` of them. */
  entries(size = Number.MAX_SAFE_INTEGER): string[] {
    return this.ctx.storage.sql.exec(`SELECT leaf FROM entries WHERE idx < ? ORDER BY idx`, size).toArray().map((r) => String(r.leaf));
  }

  /** The verifier key, for hosts to pin. */
  async vkey(): Promise<string> {
    return vkeyOf(RECOVERY_LOG_ORIGIN, (await this.#key()).pub);
  }

  /** The signed head of the log now. */
  async checkpoint(): Promise<string> {
    return this.#sign(await this.#leaves());
  }

  /** The inclusion proof of the entry at `index` in the tree of `size`, base64; undefined when there is no such tree or entry. */
  async inclusion(index: number, size: number): Promise<string[] | undefined> {
    const leaves = await this.#leaves(size);
    return leaves.length === size && index < size ? (await inclusionProof(index, leaves)).map(b64) : undefined;
  }

  /** The consistency proof from the tree of `first` to that of `second`, base64; undefined when there are no such trees. */
  async consistency(first: number, second: number): Promise<string[] | undefined> {
    const leaves = await this.#leaves(second);
    return leaves.length === second && first <= second ? (await consistencyProof(first, leaves)).map(b64) : undefined;
  }

  /**
   * The standing pending entry of `from`'s move to `to` that the host first saw at `seen`, written now unless there is one,
   * with its proofs for a host that last saw the tree of `known`. Throws for a move this log doesn't take.
   */
  async pending(from: string, to: string, seen: number, known: number): Promise<LoggedEntry> {
    const app = firstPartyMove(from, to);
    if (!app) throw new Error("This log takes only first-party apps' moves.");
    const standing = (e: Entry | undefined) => e?.state === "pending" && e.to === to && e.seen === seen;
    let at = this.#newest(from);
    if (!at || !standing(at.entry)) {
      const fetcher = didFetcher(this.env, this.ctx.exports);
      const checked = await checkMove(from, to, fetcher);
      if (!checked.ok) throw new Error(checked.why);
      const key = await signerOf(from, to, checked.proof, keysFromDidDocument((await readDidDocument(from, fetcher)).doc, from));
      if (!key) throw new Error(`no key ${from}'s document lists signed the proof`);
      // Read again: the object took other calls while the documents were read.
      at = this.#newest(from);
      if (at?.entry.state === "committed") throw new Error(`${from}'s move is committed already.`);
      if (!at || !standing(at.entry)) {
        const now = Date.now();
        const set = at || !Object.hasOwn(SET_TIMES, app) ? now : Date.parse(SET_TIMES[app]!);
        if (!Number.isFinite(set)) throw new Error(`${app}'s set time isn't a time.`);
        at = this.#append({ v: 1, type: "succession", state: "pending", from, to, seen, time: Math.min(set, now), published: now, proof: checked.proof, key });
      }
    }
    const leaves = await this.#leaves();
    return {
      leaf: at.leaf,
      index: at.index,
      checkpoint: await this.#sign(leaves),
      inclusion: (await inclusionProof(at.index, leaves)).map(b64),
      consistency: (await consistencyProof(known, leaves)).map(b64),
    };
  }

  /** Notes that the host committed or cancelled, at `time`, `from`'s move to `to` it first saw at `seen`. Said again, it is noted once. */
  note(state: "committed" | "cancelled", from: string, to: string, time: number, seen: number): void {
    if (!firstPartyMove(from, to)) throw new Error("This log takes only first-party apps' moves.");
    const known = this.ctx.storage.sql.exec(`SELECT leaf FROM entries WHERE from_did = ?`, from).toArray().map((r) => JSON.parse(String(r.leaf)) as Entry);
    if (known.some((e) => e.state === "committed" || (e.state === state && e.to === to && e.seen === seen))) return;
    this.#append({ v: 1, type: "succession", state, from, to, seen, time, published: Date.now() });
  }

  #newest(from: string): { index: number; leaf: string; entry: Entry } | undefined {
    const r = this.ctx.storage.sql.exec(`SELECT idx, leaf FROM entries WHERE from_did = ? ORDER BY idx DESC LIMIT 1`, from).toArray()[0];
    return r && { index: Number(r.idx), leaf: String(r.leaf), entry: JSON.parse(String(r.leaf)) as Entry };
  }

  #append(entry: Entry): { index: number; leaf: string; entry: Entry } {
    const sql = this.ctx.storage.sql;
    const index = Number(sql.exec(`SELECT COUNT(*) AS n FROM entries`).toArray()[0]!.n);
    const leaf = JSON.stringify(entry);
    sql.exec(`INSERT INTO entries (idx, from_did, leaf) VALUES (?, ?, ?)`, index, entry.from, leaf);
    log("recovery-log-entry", { index, state: entry.state, from: entry.from, to: entry.to, time: entry.time, published: entry.published });
    return { index, leaf, entry };
  }

  #leaves(size?: number): Promise<Hash[]> {
    return Promise.all(this.entries(size).map(leafHash));
  }

  async #sign(leaves: Hash[]): Promise<string> {
    const { key, pub } = await this.#key();
    return signCheckpoint(RECOVERY_LOG_ORIGIN, leaves.length, await rootOf(leaves), key, pub);
  }

  /** Where the key is, for sealing it again. */
  #place: SealedPlace = {
    read: () => this.ctx.storage.kv.get<Kept>("key")?.sealed,
    write: (sealed) => this.ctx.storage.kv.put("key", { ...this.ctx.storage.kv.get<Kept>("key")!, sealed } satisfies Kept),
  };

  /** What is sealed here, by secret; `move`: sealed again first (operator.ts). */
  sealed(move: boolean): Promise<SealedTally> {
    return tallySealed(this.env, [[SEAL, this.#place]], move);
  }

  /** The log's key, made on first use. */
  async #key(): Promise<{ key: CryptoKey; pub: Uint8Array }> {
    const kv = this.ctx.storage.kv;
    if (!kv.get<Kept>("key")) {
      const pair = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
      const pkcs8 = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
      const pub = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
      const sealed = await sealKey(this.env, SEAL, toBase64Url(pkcs8));
      // Another call may have made it meanwhile: the first one stays.
      if (!kv.get<Kept>("key")) kv.put("key", { pub: toBase64Url(pub), sealed } satisfies Kept);
    }
    const kept = kv.get<Kept>("key")!;
    const pkcs8 = fromBase64(await openKey(this.env, SEAL, kept.sealed, this.#place)) as Uint8Array<ArrayBuffer>;
    return { key: await crypto.subtle.importKey("pkcs8", pkcs8, "Ed25519", false, ["sign"]), pub: fromBase64(kept.pub) };
  }
}

/** The one of `keys` that signed `proof`. */
async function signerOf(from: string, to: string, proof: string, keys: readonly string[]): Promise<string | undefined> {
  for (const key of keys) if (await verifyMoveProof(from, to, proof, [key])) return key;
  return undefined;
}

/** A tree head a host has seen, as it keeps it. */
export interface KnownHead {
  size: number;
  root: string;
}

/**
 * The host's check of what the log answered for `from`'s move to `to`, which it first saw at `seen`: the time to count from, and the head to
 * remember. Throws a why when the entry doesn't count. It says nothing of what the documents say now: the host reads
 * those itself.
 */
export async function countedFrom(from: string, to: string, seen: number, got: LoggedEntry, known: KnownHead | undefined, vkey = RECOVERY_LOG_VKEY): Promise<{ time: number; head: KnownHead }> {
  const hashes = (list: string[]) =>
    list.map((h) => {
      const bytes = unb64(h);
      if (bytes?.length !== 32) throw new Error("a proof isn't hashes");
      return bytes;
    });
  if (!firstPartyMove(from, to)) throw new Error("not a first-party app's move");
  const head = await openCheckpoint(got.checkpoint, vkey);
  if (!head) throw new Error("the head isn't signed by the pinned key");
  if (known && !(await verifyConsistency(known.size, unb64(known.root)!, head.size, head.root, hashes(got.consistency)))) throw new Error("the head doesn't extend the last one seen");
  if (!(await verifyInclusion(await leafHash(got.leaf), got.index, head.size, hashes(got.inclusion), head.root))) throw new Error("the entry isn't in the log");
  const e = JSON.parse(got.leaf) as Partial<Entry>;
  if (e.v !== 1 || e.type !== "succession" || e.state !== "pending" || e.from !== from || e.to !== to || e.seen !== seen) throw new Error("the entry isn't this pending move");
  if (!Number.isSafeInteger(e.time) || !Number.isSafeInteger(e.published) || e.time! < 0 || e.time! > e.published! || e.published! > Date.now() + 60_000) throw new Error("the entry's times aren't times");
  if (typeof e.key !== "string" || !(await verifyMoveProof(from, to, e.proof, [e.key]))) throw new Error("the entry carries no proof by its key");
  return { time: e.time!, head: { size: head.size, root: b64(head.root) } };
}
