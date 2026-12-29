// Alto's host for apps that move to another DID (AUI-1063; the document entries: packages/app-bundle/src/swbn/identity.ts).
// An app's DID decides its origin and who signs it, so a move would let whoever holds the old did:web host hand every
// install to another app. The host holds each move for 72 hours first, re-reading both documents, and devices follow
// only what it commits (dashboard/src/lib/did-moves.ts): they already trust the host that serves them Alto.
//
//   (none)     watch(from): both documents point at each other now, the old one with its
//              key's proof of the move (checkMove)                                     -> pending { to, since }
//   pending    a check where either doesn't, or has no document, or the proof is
//              missing or bad; not one that began before the move was found, whose
//              reads may be from before it                                              -> cancelled { why }
//   pending    a check where either couldn't be read (a 5xx, a timeout): that says
//              nothing about the move, so it stays, read again in 1, 2, 4 … minutes
//              (at most hourly)                                                         -> pending
//   pending    a check at or after since + 72 h that reads both still pointing         -> committed
//   cancelled  watch(from) again, both pointing                                          -> pending, the 72 h from now
//   committed  for good: never checked again, nothing in the documents undoes it
//
// A did:key has no document: its move is a MoveOp its own key signed (identity.ts), which anyone may POST here
// (propose). Since Dec 24, 2026 none begins one (KEY_OPS_BEGIN); the three that did are through. It is held the same way, with the old side's word fixed in the op: each check reads only the new document,
// which must still name the old DID (AltoMovedFrom or alsoKnownAs). Each op posted must be newer (its `at`) than every
// op of that DID posted before, or be the same op again: so only the key's latest word can start or redirect a move,
// and a captured older op can't. Invariant: every check of a did:key's move checks its key's newest op (the newest
// table), never an older one the row still holds, and writes only while that op is still the newest after its reads;
// the row's op becomes the newest once its DID names the old one back. A change to propose or #check keeps this, or a
// pending move sticks on an old op. An op with `to: null`, signed by the same key, cancels a pending move, and is kept:
// that DID's key has said no, so no op of it starts a move again here. The ops are kept verbatim and listed with the
// committed move, for anyone to check against the did:key itself.
//
// A move of one of Alto's own apps is also written to the Alto Recovery Log (recovery-log.ts), which sets a time on it:
// `since` is that time when it is earlier than this host's first sight and the entry checks out (countedFrom). An entry
// changes nothing else: both documents are read and checked the same. When the log can't be asked, or its entry doesn't check
// out, `since` is the first sight.
// Invariant: a time from the log counts only for the stretch of pointing it was set on. Three things keep it: the move is
// written here, with when it was first seen (`seen`), before the log is asked, and an entry counts only for that `seen`;
// every end of such a move, a redirect too, is written to `ended` in the same write that ends it, and kept until the log
// has it; and no time is asked of the log for a DID with an end still there, so the log never gives a set time to a DID
// whose earlier move it doesn't know of.
//
// Files made in the cloud under the new DID before its move commits stay in the store that DID had then, which nothing
// reads as the app's after (did-alias.ts): not deleted, but out of reach. Every check of a move counts them and reports
// any (did-move-files-failed). It never holds a move: whoever has the new DID's build can make such a file, so a refusal
// would let anyone keep an app from moving.
//
// Every pending move is checked each hour (the alarm), and whenever anyone watches it (App info does, for the app it
// shows; a publisher can GET /api/cloud/did-moves?from=<DID>): so a document that stops pointing cancels within the hour.
// A cancel is reported (did-move-failed, which nomOS's errors read), and so is a pending move unread for UNREAD_ALERT_MS.
// One object for the host: moves are few, and the committed list is one read.
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { canMoveFrom, canMoveTo, checkMove, movedFromDidDocument, movedToFromDidDocument, parseDid, readDidDocument, verifyMoveOp, type MoveOp } from "../../../../packages/app-bundle/src/swbn/identity";
import { setAside } from "./did-alias";
import { MOVE_HOLD_MS } from "./move-times";
import { countedFrom, firstPartyMove, type KnownHead, type LoggedEntry } from "../recovery/recovery-log";
import { didFetcher } from "./documents";
import { log } from "../../platform/log";
import type { Env } from "../../platform/config";

/**
 * Whether a did:key's op begins a move here. Off since Dec 24, 2026: whoever has a copy of the key could take the app to an
 * address of theirs, and its maker would hear of it only once it was through. The three apps that moved this way are
 * through. On again once an app's maker brings the op, sees it and can stop it (AUI-1139). Off, a cancel still counts, and
 * a move that is on goes on.
 */
const KEY_OPS_BEGIN: boolean = false;
/** What the host says of such a move meanwhile. */
const NO_KEY_OPS = "An app doesn't move by its key alone for now.";
/** How often a pending move's documents are read again. */
const CHECK_MS = 60 * 60 * 1000;
/** How long after a move commits devices are told (committed): well past the cloud's own cache of it (did-alias.ts). */
export const SETTLE_MS = 5 * 60 * 1000;
/** A watch reads the documents at most this often per DID; sooner, it answers what it last found. */
const WATCH_GAP_MS = 60 * 1000;
/** The first re-read after a document couldn't be read; each failure in a row doubles it, up to CHECK_MS. */
const RETRY_MS = 60 * 1000;
/** A pending move whose documents haven't been read for this long is reported at each failed read. */
const UNREAD_ALERT_MS = 6 * 60 * 60 * 1000;

export type MoveState = "pending" | "committed" | "cancelled";

/** One app's move, as the host knows it. */
export interface DidMove {
  from: string;
  to: string;
  state: MoveState;
  /** The old DID's signature for the move (identity.ts moveStatement). Every did:web move since proofs became required has one. */
  proof?: string;
  /** A did:key's move: the op its key signed (identity.ts MoveOp), verbatim. */
  op?: MoveOp;
  /** When both documents were first seen pointing, this time round, or the earlier time the Alto Recovery Log set. */
  since: number;
  /** When the documents were last read. */
  checkedAt: number;
  /** Pending: when it commits, if both keep pointing. Committed: when it did. Cancelled: when it was. */
  at: number;
  /** Cancelled: why. */
  why?: string;
}

type Row = Record<string, unknown>;

const asMove = (r: Row): DidMove => ({
  from: String(r.from_did),
  to: String(r.to_did),
  state: String(r.state) as MoveState,
  ...(r.proof ? { proof: String(r.proof) } : {}),
  ...(r.op ? { op: JSON.parse(String(r.op)) as MoveOp } : {}),
  since: Number(r.since),
  checkedAt: Number(r.checked_at),
  at: Number(r.at),
  ...(r.why ? { why: String(r.why) } : {}),
});

export class DidMoves extends DurableObject<Env> {
  /** Pending moves whose documents couldn't be read: failures in a row, when last tried, when to read again. In memory: an eviction only reads them sooner. */
  #unread = new Map<string, { failures: number; tried: number; next: number }>();
  /** Why the last check found no move to hold, for propose's and watch's answers. */
  #why = "";

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS moves (from_did TEXT PRIMARY KEY, to_did TEXT NOT NULL, state TEXT NOT NULL, proof TEXT, since INTEGER NOT NULL, checked_at INTEGER NOT NULL, at INTEGER NOT NULL, why TEXT)`,
    );
    if (!ctx.storage.sql.exec(`PRAGMA table_info(moves)`).toArray().some((c) => c.name === "op")) ctx.storage.sql.exec(`ALTER TABLE moves ADD COLUMN op TEXT`);
    // When a pending move was first seen, this time round, whatever time the Alto Recovery Log set (`since`).
    const columns = ctx.storage.sql.exec(`PRAGMA table_info(moves)`).toArray().map((c) => c.name);
    if (!columns.includes("seen")) ctx.storage.sql.exec(`ALTER TABLE moves ADD COLUMN seen INTEGER`);
    if (columns.includes("logged")) ctx.storage.sql.exec(`ALTER TABLE moves DROP COLUMN logged`);
    // The ends of first-party moves the Alto Recovery Log hasn't been told of yet, in order (#tell). The moves that ended
    // before the log: the cancelled ones are told, so none of them gets a set time later; the committed ones never move.
    if (!ctx.storage.sql.exec(`SELECT 1 FROM sqlite_master WHERE name = 'ended'`).toArray().length) {
      ctx.storage.sql.exec(`CREATE TABLE ended (id INTEGER PRIMARY KEY AUTOINCREMENT, from_did TEXT NOT NULL, to_did TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, seen INTEGER NOT NULL)`);
      for (const m of ctx.storage.sql.exec(`SELECT * FROM moves WHERE state = 'cancelled'`).toArray().map(asMove)) this.#end(m, "cancelled", m.at);
    }
    // A did:key's cancel (an op with `to: null`), kept for good.
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS cancels (from_did TEXT PRIMARY KEY, op TEXT NOT NULL)`);
    // The newest op of each did:key posted here (taken or not): an op older than it, or as old but another, is refused,
    // and each check of that DID's move checks it (#check).
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS newest (from_did TEXT PRIMARY KEY, at INTEGER NOT NULL, sig TEXT NOT NULL)`);
    if (!ctx.storage.sql.exec(`PRAGMA table_info(newest)`).toArray().some((c) => c.name === "op")) ctx.storage.sql.exec(`ALTER TABLE newest ADD COLUMN op TEXT`);
  }

  /**
   * Every committed move: what devices follow, the whole list, so the host never learns which apps a device has. A
   * device sees a move only SETTLE_MS after it commits (`settled`), by when every isolate of the cloud has it too
   * (did-alias.ts reads it unsettled, at most OLD_MS old): no device runs the new DID before the cloud puts it on the
   * old one's storage.
   */
  committed(settled = true): DidMove[] {
    return this.ctx.storage.sql
      .exec(`SELECT * FROM moves WHERE state = 'committed' AND at <= ? ORDER BY at`, settled ? Date.now() - SETTLE_MS : Number.MAX_SAFE_INTEGER)
      .toArray()
      .map(asMove);
  }

  /** What the host knows of `from`'s move, without reading anything. */
  status(from: string): DidMove | null {
    const rows = this.ctx.storage.sql.exec(`SELECT * FROM moves WHERE from_did = ?`, from).toArray();
    return rows.length ? asMove(rows[0]!) : null;
  }

  /**
   * Reads `from`'s document (and the one it names) now, unless it was read in the last minute, and moves its state on.
   * "none" when there is no move to speak of: `from` names none, and the host had none for it.
   */
  async watch(from: string): Promise<DidMove | { state: "none"; why: string }> {
    if (!canMoveFrom(from)) return { state: "none", why: "Only a did:web or did:key app can move." };
    const row = this.status(from);
    if (!row && parseDid(from)?.method === "key") return { state: "none", why: KEY_OPS_BEGIN ? `No move of ${from} was posted here (a did:key moves by an op its key signs).` : NO_KEY_OPS };
    const read = Math.max(row?.checkedAt ?? 0, this.#unread.get(from)?.tried ?? 0);
    if (row?.state === "committed" || (row && Date.now() - read < WATCH_GAP_MS && Date.now() >= read)) return row;
    return (await this.#check(from, row)) ?? { state: "none", why: `${this.#why}.` };
  }

  /**
   * For now an op begins no move (KEY_OPS_BEGIN), and one with `to: null` still ends one. Otherwise:
   *
   * A did:key's move op, posted (POST /api/cloud/did-moves): verified against the did:key itself, then held like any
   * move from now (the table at the top), or, with `to: null`, the end of its pending move. An op older than one of the
   * same DID posted before isn't taken. Throws a why for an op that isn't one.
   */
  async propose(raw: unknown): Promise<DidMove | { state: "none"; why: string }> {
    const op = await verifyMoveOp(raw);
    // Nor one to another did:key: an app made on a device moves there alone (dashboard/src/lib/device-moves.ts), and its
    // DIDs, which nobody published, never come into the public list.
    if (!op || (op.to !== null && !canMoveTo(op.to))) throw new Error("Not a did:key's move op signed by its key (did, to, key, at, sig), to a DID with a document.");
    const from = op.did;
    const row = this.status(from);
    if (row?.state === "committed") return row;
    const sql = this.ctx.storage.sql;
    if (op.to === null) {
      sql.exec(`INSERT OR REPLACE INTO cancels (from_did, op) VALUES (?, ?)`, from, JSON.stringify(op));
      if (row?.state !== "pending") return row ?? { state: "none", why: `${from}'s key cancelled any move of it.` };
      const now = Date.now();
      sql.exec(`UPDATE moves SET state = 'cancelled', checked_at = ?, at = ?, why = ? WHERE from_did = ?`, now, now, "its key signed a cancel", from);
      this.#unread.delete(from);
      log("did-move-failed", { from, to: row.to, message: `${from}'s move to ${row.to} was cancelled: its key signed a cancel` });
      return this.status(from)!;
    }
    if (!KEY_OPS_BEGIN && !(row?.state === "pending" && row.op?.sig === op.sig)) return { state: "none", why: NO_KEY_OPS };
    const newest = sql.exec(`SELECT at, sig FROM newest WHERE from_did = ?`, from).toArray()[0];
    if (newest?.sig !== op.sig) {
      if (newest && op.at <= Number(newest.at)) return { state: "none", why: `${from}'s move to ${op.to} wasn't taken: an op of its key as new or newer (${new Date(Number(newest.at)).toISOString()}) was posted here before.` };
      sql.exec(`INSERT OR REPLACE INTO newest (from_did, at, sig, op) VALUES (?, ?, ?, ?)`, from, op.at, op.sig, JSON.stringify(op));
    }
    // The same op again, read within the minute: what was found then.
    if (row && row.to === op.to && row.op?.sig === op.sig && Date.now() - row.checkedAt < WATCH_GAP_MS && Date.now() >= row.checkedAt) return row;
    const after = await this.#check(from, row, op);
    return after?.to === op.to && after.state !== "cancelled" ? after : { state: "none", why: `${from}'s move to ${op.to} wasn't taken: ${this.#why}.` };
  }

  /** The hourly re-read of every pending move. */
  async alarm(): Promise<void> {
    const pending = this.ctx.storage.sql.exec(`SELECT * FROM moves WHERE state = 'pending'`).toArray().map(asMove);
    for (const move of pending) await this.#check(move.from, move).catch((e) => log("did-move-check-error", { from: move.from, error: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    await this.#tell();
    await this.#schedule();
  }

  /** When `from`'s move here was first seen, this time round. */
  #seen(from: string): number {
    const r = this.ctx.storage.sql.exec(`SELECT seen, since FROM moves WHERE from_did = ?`, from).toArray()[0];
    return Number(r?.seen ?? r?.since ?? 0);
  }

  /** Writes that `move`, as it is here now, ended: call it in the same turn as the write that ends it. */
  #end(move: DidMove, state: "committed" | "cancelled", at: number): void {
    if (!firstPartyMove(move.from, move.to)) return;
    this.ctx.storage.sql.exec(`INSERT INTO ended (from_did, to_did, state, at, seen) VALUES (?, ?, ?, ?, ?)`, move.from, move.to, state, at, this.#seen(move.from));
  }

  /** The ends the Alto Recovery Log hasn't been told of. */
  #untold(): Row[] {
    return this.ctx.storage.sql.exec(`SELECT * FROM ended ORDER BY id`).toArray();
  }

  /** Tells the Alto Recovery Log every end it doesn't know, in order; the alarm tries again when it can't. */
  async #tell(): Promise<void> {
    for (const e of this.#untold()) {
      try {
        await this.ctx.exports.RecoveryLog.getByName("log").note(String(e.state), String(e.from_did), String(e.to_did), Number(e.at), Number(e.seen));
      } catch (error) {
        return log("recovery-log-failed", { from: String(e.from_did), message: `the log wasn't told: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}` });
      }
      this.ctx.storage.sql.exec(`DELETE FROM ended WHERE id = ?`, e.id);
    }
  }

  /**
   * The time the Alto Recovery Log set on `from`'s move to `to`, pending here and first seen at `seen`: its entry for it,
   * written now if there is none, checked here (countedFrom). Undefined for a move it doesn't take, while it doesn't know an
   * earlier end of `from`'s, or when it can't be asked or its answer doesn't check out.
   */
  async #loggedAt(from: string, to: string, seen: number): Promise<number | undefined> {
    if (!firstPartyMove(from, to)) return undefined;
    await this.#tell();
    if (this.#untold().some((e) => e.from_did === from)) return undefined;
    try {
      const kv = this.ctx.storage.kv;
      const known = kv.get<KnownHead>("log-head");
      const got: LoggedEntry = await this.ctx.exports.RecoveryLog.getByName("log").pending(from, to, seen, known?.size ?? 0);
      const { time, head } = await countedFrom(from, to, seen, got, known);
      if (head.size > (kv.get<KnownHead>("log-head")?.size ?? -1)) kv.put("log-head", head);
      return time;
    } catch (e) {
      log("recovery-log-failed", { from, to, message: `its entry doesn't count: ${e instanceof Error ? e.message.slice(0, 200) : String(e)}` });
      return undefined;
    }
  }

  /** The newest op of the did:key `from` posted here (propose), taken or not. */
  #newest(from: string): { sig: string; op?: MoveOp } | undefined {
    const r = this.ctx.storage.sql.exec(`SELECT sig, op FROM newest WHERE from_did = ?`, from).toArray()[0];
    return r && { sig: String(r.sig), ...(r.op ? { op: JSON.parse(String(r.op)) as MoveOp } : {}) };
  }

  /**
   * Reads the documents and writes what follows (the table at the top). A did:key's move is checked by its key's newest
   * op: `posted`, just verified, else the newest posted here, so a newer op that wasn't taken yet (its document
   * unread, say) replaces the held one as soon as it checks out.
   */
  async #check(from: string, row: DidMove | null, posted?: MoveOp): Promise<DidMove | null> {
    const now = Date.now();
    const fetcher = didFetcher(this.env, this.ctx.exports);
    const sql = this.ctx.storage.sql;
    const op = posted ?? this.#newest(from)?.op ?? row?.op;
    const held = row?.state === "pending" ? this.#seen(from) : undefined;
    let target: string | undefined;
    let checked: Awaited<ReturnType<typeof checkMove>> | { ok: true; proof?: undefined };
    if (parseDid(from)?.method === "key") {
      target = op?.to ?? undefined;
      checked = !target
        ? { ok: false, why: `${from} has no move op here` }
        : sql.exec(`SELECT 1 FROM cancels WHERE from_did = ?`, from).toArray().length
          ? { ok: false, why: `${from}'s key signed a cancel` }
          : await namesBack(from, target, fetcher);
    } else {
      const old = await readDidDocument(from, fetcher);
      const to = old.doc === undefined ? undefined : movedToFromDidDocument(old.doc, from)?.to;
      target = to ?? row?.to;
      const none = !old.reached ? `couldn't read ${from}'s document` : old.doc === undefined ? `${from} has no document` : `${from}'s document names no AltoMovedTo`;
      checked = target ? await checkMove(from, target, fetcher) : { ok: false as const, why: none };
    }
    // The object took other calls while the documents were read: what follows is written from what is here now, and a
    // did:key's op counts only while it is still its key's newest and no cancel came (propose's checks, made again). A
    // newer op is checked in its place, so the move always comes to the key's newest word.
    row = this.status(from);
    if (row?.state === "committed") return row;
    if (op && parseDid(from)?.method === "key") {
      if (sql.exec(`SELECT 1 FROM cancels WHERE from_did = ?`, from).toArray().length) {
        this.#why = "its key signed a cancel while it was checked";
        return row;
      }
      const newest = this.#newest(from);
      if (newest && newest.sig !== op.sig) {
        if (newest.op) return this.#check(from, row, newest.op);
        this.#why = "its key signed a newer op while it was checked";
        return row;
      }
    }
    // The cloud keeps one storage identity for a chain of moves (did-alias.ts), so a move may only go to a DID that is
    // in no committed move yet: no cycles, no two apps on one storage.
    const taken = target && sql.exec(`SELECT 1 FROM moves WHERE state = 'committed' AND (to_did = ? OR from_did = ?) AND from_did != ?`, target, target, from).toArray().length > 0;
    const result = taken ? { ok: false as const, why: `${target} has a move of its own already` } : checked;
    if (!result.ok) this.#why = result.why;
    if (result.ok && target) {
      this.#unread.delete(from);
      const fresh = !row || row.state !== "pending" || row.to !== target;
      // Here a move begins, whether its op just came (propose) or is one kept from before (watch).
      if (fresh && !KEY_OPS_BEGIN && parseDid(from)?.method === "key") {
        this.#why = NO_KEY_OPS;
        return row;
      }
      // Its own for each time round, so an entry of the log for an earlier one never counts for this one.
      const seen = fresh ? Math.max(Date.now(), this.#seen(from) + 1) : this.#seen(from);
      // It pointed at another DID until now: that move is over.
      if (fresh && row?.state === "pending") this.#end(row, "cancelled", seen);
      const write = (since: number): boolean => {
        const at = Date.now();
        const commit = at >= since + MOVE_HOLD_MS;
        sql.exec(
          `INSERT OR REPLACE INTO moves (from_did, to_did, state, proof, since, checked_at, at, why, op, seen) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
          from, target, commit ? "committed" : "pending", result.proof ?? null, since, now, commit ? at : since + MOVE_HOLD_MS, op && op.to === target ? JSON.stringify(op) : null, seen,
        );
        if (commit) this.#end(this.status(from)!, "committed", at);
        return commit;
      };
      const since = fresh ? seen : row!.since;
      let commit = write(since);
      if (fresh) log("did-move-pending", { from, to: target });
      if (!commit) {
        // Checked again in a minute whatever becomes of this check: the object may be reset while the log is asked.
        if (fresh) await this.#wake(RETRY_MS);
        const loggedAt = await this.#loggedAt(from, target, seen);
        // The object took other calls meanwhile: only while this is still the move, this time round.
        const current = this.status(from);
        if (loggedAt !== undefined && loggedAt < since && current?.state === "pending" && current.to === target && this.#seen(from) === seen) commit = write(loggedAt);
      }
      if (commit) log("did-move-committed", { from, to: target });
      await this.#tell();
      await this.#schedule();
      await this.#leftBehind(from, target, commit);
      return this.status(from);
    }
    if (row?.state !== "pending") return row;
    // Another check found the move while this one read: what this one read may be from before it (a machine that serves the
    // old document a moment longer), so it doesn't end it. The next check reads both again.
    if (this.#seen(from) !== held) return row;
    // A publisher that couldn't be asked about the move it's pending: keep it, read again soon. (One whose old document
    // was read and now names another DID has stopped pointing at this one: that cancels below.) A did:key's newest op
    // to another DID whose document couldn't be read is read again the same way: the held move can't commit meanwhile,
    // as each check reads only the newest op's DID, which becomes the move once it names this one back.
    if (!result.ok && result.unreached && (target === row.to || parseDid(from)?.method === "key")) {
      const failures = (this.#unread.get(from)?.failures ?? 0) + 1;
      this.#unread.set(from, { failures, tried: now, next: now + Math.min(CHECK_MS, RETRY_MS * 2 ** (failures - 1)) });
      log(now - row.checkedAt >= UNREAD_ALERT_MS ? "did-move-unread-failed" : "did-move-unread", { from, to: row.to, message: `${result.why} (unread since ${new Date(row.checkedAt).toISOString()})`, failures });
      await this.#schedule();
      return row;
    }
    this.#unread.delete(from);
    const why = result.ok ? "" : result.why;
    this.#end(row, "cancelled", now);
    sql.exec(`UPDATE moves SET state = 'cancelled', checked_at = ?, at = ?, why = ? WHERE from_did = ?`, now, now, why, from);
    log("did-move-failed", { from, to: row.to, message: `${from}'s move to ${row.to} was cancelled: ${why}` });
    await this.#tell();
    await this.#schedule();
    return this.status(from);
  }

  /** Reports the files made under `to` while `from` still had the app (the top of this file). Counting them never fails a check. */
  async #leftBehind(from: string, to: string, commit: boolean): Promise<void> {
    try {
      const files: number = await setAside(this.ctx.exports, to).fileCount();
      if (files) log("did-move-files-failed", { from, to, files, message: `${files} cloud file(s) made under ${to} before ${from}'s move ${commit ? "committed are out of reach now" : "commits will be out of reach then"}` });
    } catch (e) {
      log("did-move-files-unknown", { to, message: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    }
  }

  /** Has the alarm run in `ms` at the latest. */
  async #wake(ms: number): Promise<void> {
    const [at, current] = [Date.now() + ms, await this.ctx.storage.getAlarm()];
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }

  /** The next re-read: in an hour, or sooner when a pending move is due to commit, an unread one to be read again, or the log to be told. */
  async #schedule(): Promise<void> {
    if (this.#untold().length) await this.#wake(RETRY_MS);
    const rows = this.ctx.storage.sql.exec(`SELECT MIN(at) AS due FROM moves WHERE state = 'pending'`).toArray();
    const due = rows[0]?.due;
    if (due === null || due === undefined) return;
    // A move past its time and not committed is one whose documents couldn't be read: its retry says when.
    const ahead = Number(due) > Date.now() ? Number(due) : Infinity;
    const retry = Math.min(...[...this.#unread.values()].map((u) => u.next));
    const next = Math.min(Date.now() + CHECK_MS, Math.max(Math.min(ahead, retry), Date.now() + 1000));
    await this.#wake(next - Date.now());
  }
}

/** A did:key's move, the op checked already: `to`'s document names `from` back now. */
async function namesBack(from: string, to: string, fetcher: (url: string) => Promise<Response>): Promise<{ ok: true } | { ok: false; why: string; unreached?: true }> {
  const next = await readDidDocument(to, fetcher);
  if (!next.reached) return { ok: false, why: `couldn't read ${to}'s document`, unreached: true };
  if (!next.doc) return { ok: false, why: `${to} has no document` };
  if (!movedFromDidDocument(next.doc, to).includes(from)) return { ok: false, why: `${to}'s document doesn't name ${from} (alsoKnownAs or AltoMovedFrom)` };
  return { ok: true };
}
