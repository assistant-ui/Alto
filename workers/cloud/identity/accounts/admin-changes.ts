// What an admin of Alto may change for someone else: who a file is shared with, and who may sign with a key Mint holds
// (scripts/admin-share.mjs, src/pages/admin-share.tsx in the dashboard). Nothing else: no reading, no deleting, no new owner.
//
// Who is an admin is the deployment's own config (ALTO_ADMINS), by account id. Nobody gets it through Alto.
//
// A change is one person on one file or key, and takes the admin's own press. Agents run with an admin's CLI sign-in, so
// that only prepares one: it answers a link, good once and for LINK_MS, for that admin alone. What was asked for is in the
// log, and MAX_ASKS_AN_HOUR ends asking around. The link's page, in their browser, says what would change, and they
// confirm it with their admin passkey (Touch ID, Face ID or the device's password), which signs a hash of the
// change itself. The passkey's public half stands beside the admin's id in ALTO_ADMINS: no sign-in, stolen or an
// agent's, can add one. assistant-ui accounts can't stand in for it: its newest sign-in may be a saved password's, an open
// Google session's or a mailed link's, and its tokens don't say which.
//
// Exactly what the page said is made, or nothing: the file or key checks it again right before it writes (the same owner,
// the same role until now, the same link lost), and writes the change's id with the role, so that a change cut off is known
// afterwards. The owner gets a notice in their Inbox, and the log (AdminChanges) keeps every step for good, by accounts'
// and files' ids alone: no handle and no file's name, as the privacy policy has it for a deleted account.
//
// The privacy policy says when we look at people's content (workers/dashboard/explore/legal/privacy.md, "Security, and
// who can read your files"): what an admin does here is held to that.
import { appRunner, keptDid, publicDid, storageDid } from "../did/did-alias";
import { fileAtAddress, type Sql } from "../../files/drive/tree";
import { fail, json } from "../../answers";
import { jsonBody } from "../../runtime/requests";
import { log } from "../../platform/log";
import { shellOrigins, type Env } from "../../platform/config";
import type { Notice } from "../../files/sharing/inbox";
import { randomId } from "../../b64";
import { addressPath } from "../../../dashboard/src/lib/address";
import { cleanHandle } from "../../../dashboard/src/lib/handles";
import { fileName } from "../../../dashboard/src/lib/shown-name";
import { isGrantRole, liveWorkerId, parseLiveWorkerId, type GrantRole } from "../../../dashboard/src/lib/live-workers/model";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { fromBase64, toBase64Url } from "../../../../packages/app-bundle/src/swbn/keys";
import { sha256 } from "../../../../packages/app-bundle/src/swbn/digest";

const LINK_MS = 15 * 60_000;
/** Changes one admin's sign-in may ask for in an hour, refused ones too: an answer says who owns a file, and who is on it. */
const MAX_ASKS_AN_HOUR = 30;
const MAX_REASON = 300;
const LOG_PAGE = 100;
/** A confirmed change is written within this, or not at all. */
const WRITE_MS = 60_000;
/** One with no outcome after this long was cut off, and can't be written any more: settleAdminChanges looks how it ended. */
const CUT_OFF_MS = 2 * WRITE_MS;
/** Then its file or key is asked for this long, each hour, before nobody knows. */
const GIVE_UP_MS = 24 * 3600_000;

/** "signer": may sign an app's builds, and its server's secrets, with the key Mint holds. */
export type AdminRole = GrantRole | "signer";

/** One change, as it was prepared: everything the page says. */
export interface AdminChange {
  /** The app: for a file the DID its data is kept under, for a key the DID it signs as. */
  app: string;
  /** The file; none for a key. */
  file?: { className: string; name: string };
  /** The file's address then, /<owner's handle>/<folders>/<name>. */
  address?: string;
  owner: string;
  person: string;
  /** The person's handle as it was asked for, which must still be theirs. */
  handle: string;
  /** null: taken off. */
  role: AdminRole | null;
  was: AdminRole | null;
  /** The share link they came by goes with what they lose, and a new one takes its place. */
  link?: true;
  reason: string;
  by: string;
}

/** How a confirmed change ended: made, not made, or nobody can know. */
type Outcome = "done" | "not-done" | "unknown";
type Event = "asked" | "refused" | "prepared" | "confirmed" | Outcome | "owner-told";
export interface AdminLogEntry {
  n: number;
  at: number;
  /** The change's: its link's too. */
  id: string;
  event: Event;
  /** "asked": by whom, what for. "refused": why, before there was a link. "prepared" and "confirmed": the change. */
  detail?: Record<string, unknown>;
}
interface AdminLink {
  change: AdminChange;
  expires: number;
}

/** The links and the log, in the Directory: it knows whose a handle is in the same turn as a link is spent. */
export class AdminChanges {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS admin_links (id TEXT PRIMARY KEY, by TEXT NOT NULL, expires INTEGER NOT NULL, change TEXT NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS admin_log (n INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, id TEXT NOT NULL, event TEXT NOT NULL, detail TEXT, UNIQUE (id, event))`);
    // Append only, whatever code is written later.
    for (const what of ["UPDATE", "DELETE"]) sql.exec(`CREATE TRIGGER IF NOT EXISTS admin_log_no_${what.toLowerCase()} BEFORE ${what} ON admin_log BEGIN SELECT RAISE(ABORT, 'The admin log is append only.'); END`);
  }

  /** An id for the change `by` asks for, written down before anything is looked up; null once they asked MAX_ASKS_AN_HOUR times. */
  ask(by: string, asked: Record<string, unknown>, now: number): string | null {
    const lately = this.sql.exec(`SELECT count(*) AS n FROM admin_log WHERE event = 'asked' AND at > ? AND json_extract(detail, '$.by') = ?`, now - 3600_000, by).toArray()[0]!.n as number;
    if (lately >= MAX_ASKS_AN_HOUR) return null;
    const id = randomId(24);
    this.#write(id, "asked", now, { by, ...asked });
    return id;
  }

  prepare(id: string, change: AdminChange, now: number): number {
    const expires = now + LINK_MS;
    this.sweep(now);
    this.sql.exec(`INSERT INTO admin_links (id, by, expires, change) VALUES (?, ?, ?, ?)`, id, change.by, expires, JSON.stringify(change));
    this.#write(id, "prepared", now, kept(change));
    return expires;
  }

  /** The change a link is for, while it is good, for the admin who prepared it. */
  of(id: string, by: string, now: number): AdminLink | null {
    const row = this.sql.exec(`SELECT change, expires FROM admin_links WHERE id = ? AND by = ? AND expires > ?`, id, by, now).toArray()[0];
    return row ? { change: JSON.parse(row.change as string), expires: row.expires as number } : null;
  }

  /** Spends the link and writes the change down as confirmed: "taken" for one caller alone. */
  take(id: string, by: string, now: number, ownerOf: (handle: string) => string | null): "taken" | "gone" | "other-person" {
    const link = this.of(id, by, now);
    if (!link) return "gone";
    this.sql.exec(`DELETE FROM admin_links WHERE id = ?`, id);
    if (ownerOf(link.change.handle) !== link.change.person) return "other-person";
    this.#write(id, "confirmed", now, kept(link.change));
    return "taken";
  }

  note(id: string, event: Event, now: number, detail?: Record<string, unknown>): void {
    this.#write(id, event, now, detail);
  }
  #write(id: string, event: Event, now: number, detail?: object) {
    this.sql.exec(`INSERT OR IGNORE INTO admin_log (at, id, event, detail) VALUES (?, ?, ?, ?)`, now, id, event, detail ? JSON.stringify(detail) : null);
  }

  /** Forgets the links that ran out, which hold a handle and a file's address, and with `user`, a deleted account's too. */
  sweep(now: number, user?: string): void {
    this.sql.exec(`DELETE FROM admin_links WHERE expires <= ?1 OR ?2 IN (by, json_extract(change, '$.owner'), json_extract(change, '$.person'))`, now, user ?? null);
  }

  /** Changes something is still to be done for: how they ended (no `outcome`), or telling the owner. */
  unsettled(now: number): { id: string; at: number; change: LoggedChange; outcome?: Outcome }[] {
    return this.sql
      .exec(
        `SELECT id, at, detail, (SELECT event FROM admin_log o WHERE o.id = c.id AND o.event IN ('done', 'not-done', 'unknown') ORDER BY n LIMIT 1) AS outcome FROM admin_log c
         WHERE event = 'confirmed' AND at <= ? AND coalesce(outcome, '') <> 'not-done' AND NOT EXISTS (SELECT 1 FROM admin_log o WHERE o.id = c.id AND o.event = 'owner-told') ORDER BY n LIMIT 50`,
        now - CUT_OFF_MS,
      )
      .toArray()
      .map((r) => ({ id: r.id as string, at: r.at as number, change: JSON.parse(r.detail as string), ...(r.outcome ? { outcome: r.outcome as Outcome } : {}) }));
  }

  /** Newest first, LOG_PAGE at a time: `before` is the last one's number. */
  log(before = Number.MAX_SAFE_INTEGER): AdminLogEntry[] {
    return this.sql
      .exec(`SELECT n, at, id, event, detail FROM admin_log WHERE n < ? ORDER BY n DESC LIMIT ?`, before, LOG_PAGE)
      .toArray()
      .map((r) => ({ n: r.n as number, at: r.at as number, id: r.id as string, event: r.event as Event, ...(r.detail ? { detail: JSON.parse(r.detail as string) } : {}) }));
  }
}
/** A change as the log keeps it. */
export type LoggedChange = Omit<AdminChange, "handle" | "address">;
const kept = ({ address: _, handle: __, ...change }: AdminChange): LoggedChange => ({ ...change, reason: withoutHandles(change.reason) });
/** A reason without the handles typed in it, however they are written: for the log, which outlives accounts, and for a notice about a deleted one. */
const withoutHandles = (reason: string) => reason.replace(/@[a-z0-9-]+/gi, "@…");

// --- Who is an admin, and their passkey

export interface AdminPasskey {
  id: string;
  /** P-256, the raw point, base64url. */
  key: string;
}

/** `user`'s passkeys in ALTO_ADMINS (entries with spaces between: `<account id>` or `<account id>=<passkey id>.<public key>`); undefined for no admin. */
export function adminPasskeys(env: { ALTO_ADMINS?: string }, user: string): AdminPasskey[] | undefined {
  const mine = (env.ALTO_ADMINS ?? "").split(/\s+/).filter((e) => e && e.split("=")[0] === user);
  if (!mine.length) return undefined;
  return mine.flatMap((e) => {
    const m = /^[^=]+=([\w-]{16,})\.([\w-]{87})$/.exec(e);
    return m ? [{ id: m[1]!, key: m[2]! }] : [];
  });
}

/** What the passkey signs (its challenge): this very change, on this link. */
export const adminChallenge = async (id: string, c: AdminChange): Promise<string> =>
  toBase64Url(await sha256(new TextEncoder().encode(JSON.stringify(["alto admin change 1", id, c.app, c.file?.className ?? "", c.file?.name ?? "", c.address ?? "", c.owner, c.person, c.handle, c.role, c.was, !!c.link, c.reason, c.by]))));

/** An ECDSA signature from DER, as a passkey gives it, to r and s, 32 bytes each, as WebCrypto takes it. */
function rawSignature(der: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  const out = new Uint8Array(64);
  if (der[0] !== 0x30 || der[1] !== der.length - 2) return undefined;
  let at = 2;
  for (const end of [32, 64]) {
    if (der[at] !== 0x02) return undefined;
    const size = der[at + 1]!;
    const n = der.subarray(at + 2, at + 2 + size);
    const short = n[0] === 0 ? n.subarray(1) : n;
    if (n.length !== size || !size || short.length > 32) return undefined;
    out.set(short, end - short.length);
    at += 2 + size;
  }
  return at === der.length ? out : undefined;
}

/** Whether `said` is one of `passkeys` signing `challenge` on `origin`'s own page, its person there and checked by their device (WebAuthn, section 7.2). */
export async function passkeySigned(said: unknown, passkeys: AdminPasskey[], challenge: string, origin: string): Promise<boolean> {
  const s = said as Record<"id" | "authenticatorData" | "clientDataJSON" | "signature", string> | null;
  const passkey = passkeys.find((p) => p.id === s?.id);
  if (!passkey) return false;
  try {
    const [auth, client] = [new Uint8Array(fromBase64(s!.authenticatorData)), new Uint8Array(fromBase64(s!.clientDataJSON))];
    const told = JSON.parse(new TextDecoder().decode(client)) as { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown; topOrigin?: unknown };
    if (told.type !== "webauthn.get" || told.challenge !== challenge || told.origin !== origin || (told.crossOrigin ?? false) !== false || told.topOrigin !== undefined) return false;
    const site = await sha256(new TextEncoder().encode(new URL(origin).hostname));
    // The person was there (1) and the device checked it is them (4).
    if (auth.length < 37 || site.some((b, i) => auth[i] !== b) || (auth[32]! & 0b101) !== 0b101) return false;
    const signature = rawSignature(new Uint8Array(fromBase64(s!.signature)));
    if (!signature) return false;
    const key = await crypto.subtle.importKey("raw", new Uint8Array(fromBase64(passkey.key)), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const signed = new Uint8Array(auth.length + 32);
    signed.set(auth);
    signed.set(await sha256(client), auth.length);
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, signed);
  } catch {
    return false;
  }
}

// --- Where a change lands

/** What the file (AppRunner platformAdminLook) or the key (MintStore heldAdminLook) is now, for a change of `person`'s role to `role`. */
export type AdminLook = { ok: { owner: string; role: AdminRole | null; link?: true; address?: string } } | { refused: AdminRefusal };
export interface AdminRefusal {
  code: string;
  message: string;
  status: number;
}
/** A change as the file or the key makes it: by `until`, and only from what the admin's page said. */
export type AdminSet = Pick<AdminChange, "person" | "role" | "owner" | "was" | "link"> & { id: string; until: number };
export const CHANGED_SINCE: AdminRefusal = { code: "changed", message: "This changed after the link was made, so nothing was changed. Make a new link.", status: 409 };

/** The ids of the changes admins made to a file or a key, which it writes with the change itself. */
export type AdminMade = Record<string, number>;
const MADE_MS = 30 * 86_400_000;
export const withMade = (made: AdminMade | undefined, id: string, now: number): AdminMade => ({ ...Object.fromEntries(Object.entries(made ?? {}).filter(([, at]) => at > now - MADE_MS)), [id]: now });

const target = (exports: any, c: Pick<AdminChange, "app" | "file">) => {
  const at = c.file && { app: c.app, className: c.file.className };
  const runner = at && appRunner(exports, keptDid(c.app), c.file!);
  const mint = () => exports.MintStore.getByName(`k:${c.app}`);
  return {
    look: (person: string, role: AdminRole | null): Promise<AdminLook> => (at ? runner.platformAdminLook({ ...at, person, role }) : mint().heldAdminLook(person)),
    set: (set: AdminSet): Promise<{ ok: true } | { refused: AdminRefusal }> => (at ? runner.platformAdminSet({ ...at, ...set }) : mint().heldAdminSet(set)),
    /** Whether it made the change `id`; null when the file is gone, and what it knew with it. */
    made: (id: string): Promise<boolean | null> => (at ? runner.platformAdminMade(id) : mint().heldAdminMade(id)),
  };
};
/** The object doesn't answer, or runs the version before this for minutes after a deploy, which has no such call: nothing was written. */
const NO_ANSWER: AdminRefusal = { code: "unavailable", message: "Alto's cloud can't do this right now, so nothing was changed. Try again in a few minutes.", status: 503 };
const said = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : String(e));
const looked = (exports: any, c: Pick<AdminChange, "app" | "file" | "person" | "role">): Promise<AdminLook> =>
  target(exports, c)
    .look(c.person, c.role)
    .catch((e): AdminLook => {
      log("admin-look-error", { message: said(e) });
      return { refused: NO_ANSWER };
    });

/** `unchanged`: said before anything could be written, so the page knows it wasn't (admin-share.tsx). */
const refuse = (r: AdminRefusal) => fail(r.code, r.message, r.status, { unchanged: true });
const directory = (exports: any) => exports.Directory.getByName("all");

/** The file or key `what` names: an app's DID (its key), a file's address, or its /a/<DID>/<id> link. */
async function named(exports: any, origins: string[], what: string): Promise<Pick<AdminChange, "app" | "file"> | AdminRefusal> {
  if (parseDid(what)) return { app: parseDid(what)!.id };
  const elsewhere: AdminRefusal = { code: "elsewhere", message: "That isn't in Alto's cloud. A file on somebody's own computer is theirs alone to share.", status: 400 };
  const url = /^https?:/i.test(what) ? URL.parse(what) : URL.parse(what.replace(/^\/*/, "/"), origins[0]);
  if (!url || !origins.includes(url.origin)) return elsewhere;
  const link = /^\/a\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
  if (link) {
    let did = "";
    let ref: ReturnType<typeof parseLiveWorkerId>;
    try {
      did = decodeURIComponent(link[1]!);
      ref = parseLiveWorkerId(decodeURIComponent(link[2]!));
    } catch {
      // Not an id: below.
    }
    if (ref && ref.host !== "cloud") return elsewhere;
    if (ref && parseDid(did)) return { app: await storageDid(exports, did), file: { className: ref.name, name: ref.key } };
  }
  const at = await fileAtAddress(exports, url.pathname);
  return at ? { app: keptDid(at.hit.app), file: { className: at.ref.name, name: at.ref.key } } : { code: "not-found", message: "No file is at that address.", status: 404 };
}

/** POST /cli/admin/changes { what, person, role, reason }: a change for `by` to confirm in their browser. Changes nothing. */
async function prepare(request: Request, by: string, origins: string[], exports: any): Promise<Response> {
  const b = (await jsonBody(request)) as { what?: unknown; person?: unknown; role?: unknown; reason?: unknown } | null;
  const reason = typeof b?.reason === "string" ? (fileName(b.reason) ?? "") : "";
  if (!reason || reason.length > MAX_REASON) return fail("bad-reason", `Say why, in at most ${MAX_REASON} characters: the owner reads it.`, 400);
  if (typeof b!.what !== "string" || b!.what.length > 4096) return fail("bad-request", "Name the file by its address, or the app by its DID.", 400);
  const role = b!.role as AdminRole | null;
  if (role !== null && role !== "signer" && !isGrantRole(role)) return fail("bad-role", "Name the role: viewer or editor for a file, signer for a key.", 400);
  let handle: string;
  try {
    handle = cleanHandle(b!.person);
  } catch {
    return fail("no-person", "Name the person by their handle (@name).", 400);
  }
  const dir = directory(exports);
  const id: string | null = await dir.adminAsk(by, { role, reason: withoutHandles(reason) });
  if (!id) return fail("too-many", `An admin asks for at most ${MAX_ASKS_AN_HOUR} changes an hour. Try again later.`, 429);
  const refused = async (r: AdminRefusal, at: Partial<AdminChange> = {}) => {
    await dir.adminNote(id, "refused", { code: r.code, ...at });
    return refuse(r);
  };
  const person: string | null = await dir.userOf(handle);
  if (!person) return refused({ code: "no-person", message: `No one has the handle @${handle}.`, status: 404 });
  const at = { person, ...(await named(exports, origins, b!.what.trim())) };
  if ("code" in at) return refused(at, { person });
  if (role !== null && isGrantRole(role) !== !!at.file) return refused({ code: "bad-role", message: at.file ? "A file's people are editors or viewers." : "A key's people are signers.", status: 400 }, at);
  const now = await looked(exports, { ...at, role });
  if ("refused" in now) return refused(now.refused, at);
  const { owner, role: was, link, address } = now.ok;
  if (person === owner) return refused({ code: "is-owner", message: `@${handle} is the owner.`, status: 409 }, at);
  if (role === was) return refused({ code: "unchanged", message: role === null ? `@${handle} isn't on it.` : `@${handle} is ${a(role)} already.`, status: 409 }, at);
  const expires: number = await dir.adminPrepare(id, { ...at, ...(address ? { address } : {}), owner, handle, role, was, ...(link ? { link } : {}), reason, by } satisfies AdminChange);
  return json({ path: `/admin/share/${id}`, expires });
}

const a = (role: AdminRole) => (role === "editor" ? "an editor" : role === "viewer" ? "a viewer" : "a signer");

/** What the page shows (GET /admin/changes/<id>). */
export interface AdminChangeView {
  app: string;
  /** A file's address, on the page's own origin; none for a key. */
  address?: string;
  /** Handles alone: a name is whatever its person typed. */
  owner?: string;
  person: string;
  role: AdminRole | null;
  was: AdminRole | null;
  link?: true;
  reason: string;
  expires: number;
  challenge: string;
  /** The ids of the admin's passkeys. */
  passkeys: string[];
}

/** Why the page can't say, or the admin can't confirm, `c` as it was prepared: its file has another address now, or can't be read. */
async function notAsSaid(exports: any, c: AdminChange): Promise<AdminRefusal | undefined> {
  const now = await looked(exports, c);
  // Any other refusal is the file's or key's own to say as the change is made, and the log's to keep.
  if ("refused" in now) return now.refused.status >= 500 ? now.refused : undefined;
  return now.ok.address === c.address ? undefined : CHANGED_SINCE;
}

async function view(exports: any, id: string, { change: c, expires }: AdminLink, passkeys: AdminPasskey[]): Promise<Response> {
  const [no, owner, app, challenge] = await Promise.all([notAsSaid(exports, c), directory(exports).handleOf(c.owner) as Promise<string | null>, c.file ? publicDid(exports, c.app) : c.app, adminChallenge(id, c)]);
  if (no) return refuse(no);
  return json({ app, ...(c.address ? { address: c.address } : {}), ...(owner ? { owner } : {}), person: c.handle, role: c.role, was: c.was, ...(c.link ? { link: c.link } : {}), reason: c.reason, expires, challenge, passkeys: passkeys.map((p) => p.id) } satisfies AdminChangeView);
}

/**
 * The owner's notice, in Alto's own words. What somebody typed, the file's name and the reason, stands apart from them
 * (Notice `said`), so that it can't pass for them. `unknown`: whether the change was made. With it goes how it reads once
 * the person's account is deleted (`person`), when nobody's Inbox may name them any more.
 */
export function ownerNotice(id: string, c: LoggedChange & Partial<AdminChange>, unknown: boolean, at: number): Notice {
  const { handle, ...unnamed } = c;
  if (!handle) return noticeOf(id, unnamed, unknown, at);
  const { title, body, said } = noticeOf(id, { ...unnamed, reason: withoutHandles(c.reason) }, unknown, at);
  return { ...noticeOf(id, c, unknown, at), person: { id: c.person, gone: { title, body, said } } };
}
function noticeOf(id: string, c: LoggedChange & Partial<AdminChange>, unknown: boolean, at: number): Notice {
  const who = c.handle ? `@${c.handle}` : "someone";
  const said = [...(c.address ? [{ label: "File", text: c.address }] : []), ...(c.file ? [] : [{ label: "App key", text: c.app }]), { label: "Reason", text: c.reason }];
  const n = { app: c.app, key: `admin ${id}`, at, said };
  if (!c.file) {
    // One with no handle any more left Alto, and what they had here went with them: nothing to undo.
    const undo = (why: string) => (c.handle ? ` ${why}: mint key ${c.role ? "unshare" : "share"} ${c.app} ${who}` : "");
    if (unknown) return { ...n, title: "An Alto admin may have changed who has your app's key", body: `It was cut off, and Alto can't tell whether ${who} was ${c.role ? "given it" : "taken off it"}.${undo(`To be sure they ${c.role ? "don't have" : "have"} it`)}` };
    return c.role
      ? { ...n, title: `An Alto admin gave ${who} your app's key`, body: `They can now sign new versions of the app, which reach everyone who has it, and its server's secrets.${undo("To undo it")}` }
      : { ...n, title: `An Alto admin took your app's key from ${who}`, body: `They can no longer sign for the app.${undo("To undo it")}` };
  }
  const file = { ...n, path: `/a/${encodeURIComponent(c.app)}/${liveWorkerId({ host: "cloud", name: c.file.className, key: c.file.name })}` };
  if (unknown) return { ...file, title: "An Alto admin may have changed who a file of yours is shared with", body: `It was cut off, and Alto can't tell whether ${who} was ${c.role ? `made ${a(c.role)}` : "taken off it"}. The file's Share sheet says who is on it.` };
  const link = c.link ? " The share link they came by stopped working for everyone. A new one is in the Share sheet." : "";
  if (!c.role) return { ...file, title: `An Alto admin took ${who} off a file of yours`, body: `You can add them again in its Share sheet.${link}` };
  if (c.was) return { ...file, title: `An Alto admin changed ${who}'s role in a file of yours`, body: `They were ${a(c.was)} and are ${a(c.role)} now. You can change it in its Share sheet.${link}` };
  return { ...file, title: `An Alto admin shared a file of yours with ${who}`, body: `They are ${a(c.role)}. You can take them off in its Share sheet.` };
}

/** `c`'s file's address now; undefined for a key, or when it can't be read. */
async function addressNow(exports: any, c: LoggedChange): Promise<string | undefined> {
  if (!c.file) return undefined;
  const id = liveWorkerId({ host: "cloud", name: c.file.className, key: c.file.name });
  const [handle, [at]]: [string | null, ({ path?: string[] } | null)[]] = await Promise.all([directory(exports).handleOf(c.owner), exports.Drive.getByName(c.owner).names([{ app: c.app, id }]).catch(() => [null])]);
  return handle && at?.path ? addressPath(handle, at.path) : undefined;
}

/** Tells the owner and writes that down. Told again, they still have one notice: it goes by the change's id. */
async function tellOwner(exports: any, id: string, c: LoggedChange & Partial<AdminChange>, unknown = false): Promise<void> {
  await exports.Inbox.getByName(c.owner).addAdminNotice(ownerNotice(id, c, unknown, Date.now()));
  await directory(exports).adminNote(id, "owner-told");
}

/** POST /admin/changes/<id>, the passkey's answer: makes the change, once. */
async function confirm(request: Request, id: string, by: string, passkeys: AdminPasskey[], exports: any): Promise<Response> {
  const dir = directory(exports);
  const link: AdminLink | null = await dir.adminLink(id, by);
  if (!link) return refuse(NO_LINK);
  const c = link.change;
  if (!(await passkeySigned(await jsonBody(request), passkeys, await adminChallenge(id, c), new URL(request.url).origin))) {
    log("admin-change-unsigned", {});
    return refuse({ code: "not-confirmed", message: "That wasn't confirmed with your admin passkey, so nothing was changed.", status: 403 });
  }
  // Before the link is spent: one that can't answer now can be asked again.
  const no = await notAsSaid(exports, c);
  if (no) return refuse(no);
  const taken: "taken" | "gone" | "other-person" = await dir.adminTake(id, by);
  if (taken === "gone") return refuse(NO_LINK);
  if (taken === "other-person") return refuse({ code: "changed", message: `@${c.handle} isn't the same person's any more, so nothing was changed.`, status: 409 });
  let refused: AdminRefusal | undefined;
  try {
    const r = await target(exports, c).set({ id, person: c.person, role: c.role, owner: c.owner, was: c.was, ...(c.link ? { link: c.link } : {}), until: Date.now() + WRITE_MS });
    if ("refused" in r) refused = r.refused;
  } catch (e) {
    // It may be written all the same: what comes after the write failed, or the answer was lost. Not yet written, it still may be.
    log("admin-change-error", { id, message: said(e) });
    const made = await target(exports, c).made(id).catch(() => undefined);
    if (made !== true) return fail("unsure", "Alto's cloud stopped answering.", 503);
  }
  try {
    await dir.adminNote(id, refused ? "not-done" : "done");
    log("admin-change", { id, kind: c.file ? "file" : "key", done: !refused });
    if (!refused) await tellOwner(exports, id, c);
  } catch (e) {
    // settleAdminChanges does what is left.
    log("admin-note-error", { id, message: said(e) });
  }
  return refused ? refuse(refused) : json({ done: true });
}

/** The hourly cleanup's: links that ran out go. And how a change that was cut off ended, by its id in the file or key, and its owner's notice, when that failed. It changes no sharing. */
export async function settleAdminChanges(exports: any): Promise<void> {
  const dir = directory(exports);
  await dir.adminSweep();
  for (const { id, at, change, ...known } of (await dir.adminUnsettled()) as ReturnType<AdminChanges["unsettled"]>) {
    try {
      let { outcome } = known;
      if (!outcome) {
        let made: boolean | null;
        try {
          made = await target(exports, change).made(id);
        } catch (e) {
          log("admin-settle-error", { id, message: said(e) });
          if (Date.now() - at < GIVE_UP_MS) continue;
          made = null;
        }
        outcome = made ? "done" : made === false ? "not-done" : "unknown";
        await dir.adminNote(id, outcome);
      }
      if (outcome === "not-done") continue;
      const [address, handle]: [string | undefined, string | null] = await Promise.all([addressNow(exports, change), dir.standing(change.person, null).then((s: string) => (s === "closed" ? null : dir.handleOf(change.person)))]);
      await tellOwner(exports, id, { ...change, ...(address ? { address } : {}), ...(handle ? { handle } : {}) }, outcome === "unknown");
    } catch (e) {
      log("admin-settle-error", { id, message: said(e) });
    }
  }
}

const NO_LINK: AdminRefusal = { code: "no-link", message: "This link was used, ran out, or was made by another account.", status: 404 };

/**
 * /cli/admin/changes and /cli/admin/log, for an admin's CLI sign-in: prepares a change, reads the log.
 * /admin/changes/<id>, for the browser of the admin who prepared it: GET says it, POST with the passkey's answer makes it.
 * ShellEntry lets a CLI's sign-in reach /cli/ alone (#person), so none confirms. Anyone else hears there is nothing here.
 */
export async function adminRoute(request: Request, path: string, user: string, env: Env, exports: any): Promise<Response> {
  const passkeys = adminPasskeys(env, user);
  const one = /^\/admin\/changes\/([\w-]{16,64})$/.exec(path)?.[1];
  if (!passkeys) return one ? refuse(NO_LINK) : fail("not-found", "Not found", 404);
  if (path === "/cli/admin/changes" && request.method === "POST") return prepare(request, user, shellOrigins(env), exports);
  if (path === "/cli/admin/log" && request.method === "GET") {
    const before = Number(new URL(request.url).searchParams.get("before")) || undefined;
    const entries: AdminLogEntry[] = await directory(exports).adminLog(before);
    // Whose ids they are, as their handles are now: the log has none.
    const people = entries.flatMap(({ detail: d }) => [d?.by, d?.owner, d?.person]).filter((u): u is string => typeof u === "string");
    return json({ entries, handles: await directory(exports).handlesOf([...new Set(people)]) });
  }
  if (one && request.method === "POST") return confirm(request, one, user, passkeys, exports);
  if (one && request.method === "GET") {
    const link: AdminLink | null = await directory(exports).adminLink(one, user);
    return link ? view(exports, one, link, passkeys) : refuse(NO_LINK);
  }
  return fail("not-found", "Not found", 404);
}
