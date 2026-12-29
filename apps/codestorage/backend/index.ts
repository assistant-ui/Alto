// Forge's LiveWorker (alto.actors.Repo): each file is one git
// repository, held in this LiveWorker's own SQLite (sqlfs.ts), and this
// class's fetch() is its git server.
//
//   /info/refs, /git-upload-pack, /git-receive-pack
//       stock git: clone, fetch, pull, push (smart-http.ts). From the open web
//       at the file's address plus .git (its owner opened the file:
//       alto.requestOpenWeb()), with a token this repository gave out as the
//       HTTP password; from a CLI at its CLI URL (…/[<name>.git/]info/refs)
//       as its signed-in user. Owners and editors push; viewers fetch. At an
//       address, Alto answers every refusal as it answers an address that
//       names nothing, so a viewer's push is refused in git's own words.
//   /api/…  the app's own calls, signed in only (the platform names the user):
//       refs, log, trees, files, commits, branches, uploads (small files many
//       to a request), bundles, the name
//       and description, each row's last commit, activity, languages, and each
//       member's git tokens (the owner's view: everyone's, to revoke).
//
// Tokens are stored as SHA-256 hashes, shown once, work only in the file that
// made them (a duplicate gets the rows, not the tokens), and are gone when
// revoked or when their person loses access to the file (onAccess): adding
// them back brings none back.
//
// Heavy work (a push's pack, a fetch's, a bundle in or out, an upload made a
// file) takes its turn at the isolate's gate (gate.ts), one at a time across
// every repository the isolate runs; one whose turn doesn't come soon is told
// the server is busy. Packed objects are read through the object store
// (objects.ts), never a pack whole, and what a request reads is counted.
import "../shared/buffer";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { canWrite } from "@alto-os/sdk/statewire";
import { leanCommit, MovedError, OBJECT_MAX, OID, RefClash, Repo as GitRepo, StoreFull, type Author, type Changes } from "../shared/git";
import { unframeFiles } from "../shared/batch";
import { sqlAnswers } from "./answers";
import { BadGzip, BodyTooLarge, BodyTooSlow, GIT_PUSH_MAX, NoPlaceForBody, perSecond, readBody, readHead, type Deadline } from "./body";
import { BUSY, HEAVY, heavy, inTurn, negotiations, NoTurn, pushes, sending, type Place } from "./gate";
import { objectsToSend, packOf } from "./fetch";
import { Reach, StillWalking } from "./reach";
import { Budget, PackObjects, READ_BUDGET, ReadTooMuch, TooBigToRead, withBudget } from "./objects";
import { advertise, asksForPack, concat, hasCommands, PushBody, receivePack, refuseFetch, refusePush, refuseService, uploadPack } from "./smart-http";
import { FILES_MAX, SqlFs } from "./sqlfs";

/** How near FILES_MAX a write first packs loose objects, and how many (about how many bytes) it packs at once. */
const PACK_AT = 10_000;
const PACK_BATCH = 2_000;
const PACK_BATCH_BYTES = 16 * 1024 * 1024;
import { DraftRefused, Drafts, readChange, readFrame, readPart, readPath, readKnown } from "./drafts";
import { PackIntake, UNFINISHED_MS } from "./intake";
import { bundleHead, parseBundleHead } from "../shared/bundle";

type Role = "owner" | "editor" | "viewer";
interface Caller {
  user?: string;
  roles: Role[];
  web?: true;
  /** "cli", "mcp" or "git": a token's call, not the person on the page. */
  via?: string;
  /** An agent of the person's, where the host names one. */
  agent?: string;
  /** The file, or the role, or the session it came through; a signed address. */
  from?: string;
  serving?: unknown;
  session?: unknown;
  signed?: unknown;
}
interface Env {
  alto: {
    caller(): Caller | undefined;
    members(): Promise<{ owner: string; members: string[]; roles: Record<string, "editor" | "viewer"> }>;
    /** This LiveWorker: name is the file's own id, a new one for a duplicate. */
    readonly instance: { name: string };
    /** Runs onSchedule later; a pending one with the same key is replaced. */
    schedule(when: Date, data: unknown, options: { key: string }): Promise<unknown>;
  };
}

const TOKEN_PREFIX = "csg_";
const CANT_PUSH = "You can fetch from this repository, not push to it.";
const MB = 1024 * 1024;
const UPLOAD_PART = MB;
/**
 * What uploads may be, one or all kept at once: a bundle, as much as a push may bring (GIT_PUSH_MAX: its pack goes from
 * its parts into storage a part at a time, as a push's does, intake.ts); a file, what one object may be (OBJECT_MAX,
 * as a push takes), checked when it's to be committed, since a part doesn't say which it's of.
 */
const UPLOAD_MAX = GIT_PUSH_MAX;
/** The most a bundle's header may be (its refs, before its pack). */
const BUNDLE_HEAD_MAX = 16 * MB;
/**
 * Uploads kept at once, a new part dropping those written to longest ago past this many, or past UPLOAD_MAX in all;
 * and how long one is kept after its last part (an upload takes seconds or minutes): so parts nobody finished come to
 * at most UPLOAD_MAX, and go even when the file is over its storage quota (the platform then lets only GETs in, and
 * every request clears them).
 */
const UPLOADS_OPEN = 4;
const UPLOAD_TTL = 60 * 60 * 1000;
/**
 * git's fetch sends wants and haves, a few kilobytes a round; even a long negotiation stays far under this. One past
 * HEAVY.negotiationSmall is read on only in one of the isolate's few places for it (gate.ts, `negotiations`).
 */
const GIT_FETCH_MAX = 8 * 1024 * 1024;
/** The app's own calls (a file, a batch of small files): the shell carries 1 MB; this is what that may gunzip to. */
const CALL_MAX = 8 * 1024 * 1024;

/** The most of a push's body read to answer it busy: its commands, a few kilobytes. */
const PUSH_HEAD_MAX = 64 * 1024;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json({ error: code, message }, status);
const busy = () => Response.json({ error: "busy", message: BUSY }, { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } });

/** `user`'s `work` in its turn at the isolate's gate for heavy work (gate.ts); `refused` if its turn doesn't come. */
async function heavily(user: string, work: () => Promise<Response>, refused: () => Response | Promise<Response> = busy): Promise<Response> {
  const release = await heavy.enter(user);
  if (!release) return refused();
  try {
    return await work();
  } finally {
    release();
  }
}

/**
 * `user`'s answer made as it's sent (a clone's pack, a bundle): what's planned is worked out in its turn at the gate,
 * the rest in one of the isolate's places for answers being sent (gate.ts, `sending`), never in a turn, so a client
 * that reads slowly holds up no one. The place is a lease each read renews: an answer not read for
 * HEAVY.streamIdleMs (or whose LiveWorker was aborted), read slower than HEAVY.minRate past its first HEAVY.graceMs,
 * or not read whole within HEAVY.streamMs, is cut off and its place freed. `refused` if there's no place or turn.
 */
async function sentAsMade(user: string, work: () => Promise<Response>, refused: () => Response | Promise<Response> = busy): Promise<Response> {
  const place = await sending.take(user);
  if (!place) return refused();
  let res: Response;
  try {
    res = await heavily(user, work, refused);
  } catch (e) {
    place();
    throw e;
  }
  if (!res.body) {
    place();
    return res;
  }
  const reader = res.body.getReader();
  let out: ReadableStreamDefaultController<Uint8Array> | undefined;
  let finished = false;
  let cut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = Date.now();
  /** Bytes the client has read: each puts its deadline 1/HEAVY.minRate s later. */
  let sent = 0;
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    place();
  };
  const cutOff = (why: string) => {
    if (finished) return;
    done();
    cut = true;
    out?.error(new Error(why));
    reader.cancel("too slow").catch(() => {});
  };
  /**
   * The client read: its place renewed, and it has HEAVY.streamIdleMs to read again, or less if it falls behind
   * HEAVY.minRate or HEAVY.streamMs before that; false if it's past either now (and cut off).
   */
  const read = () => {
    place.renew();
    clearTimeout(timer);
    const total = start + HEAVY.streamMs;
    const rated = start + HEAVY.graceMs + (sent * 1000) / HEAVY.minRate;
    const left = Math.min(total, rated) - Date.now();
    const why =
      left > HEAVY.streamIdleMs
        ? "This answer wasn't read for too long."
        : rated < total
          ? `This answer was read slower than ${perSecond(HEAVY.minRate)}.`
          : `This answer took more than ${HEAVY.streamMs / 1000} s to send.`;
    if (left <= 0) return (cutOff(why), false);
    timer = setTimeout(() => cutOff(why), Math.min(left, HEAVY.streamIdleMs));
    return true;
  };
  read();
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        out = controller;
      },
      async pull(controller) {
        if (!read()) return;
        try {
          const { done: end, value } = await reader.read();
          // Cut off while it was made: the stream has failed already.
          if (cut) return;
          if (end) {
            done();
            controller.close();
          } else {
            sent += value.byteLength;
            controller.enqueue(value);
          }
        } catch (e) {
          if (cut) return;
          done();
          controller.error(e);
        }
      },
      cancel(reason) {
        done();
        return reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  return new Response(body, { status: res.status, headers: res.headers });
}
const bytes = (data: Uint8Array) => new Response(data as BodyInit, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The password of an HTTP Basic credential (git sends the token there; any user name). */
function basicPassword(header: string | null): string | undefined {
  const m = /^Basic\s+(\S+)$/i.exec(header ?? "");
  if (!m) return undefined;
  try {
    const text = atob(m[1]);
    const i = text.indexOf(":");
    const pass = i < 0 ? text : text.slice(i + 1);
    // A token pasted as the user name with an empty password works too.
    return pass || (i < 0 ? undefined : text.slice(0, i)) || undefined;
  } catch {
    return undefined;
  }
}


export class Repo extends DurableObject<Env> {
  #fs: SqlFs;
  #objects: PackObjects;
  #reach: Reach;
  #repo?: Promise<GitRepo<SqlFs>>;
  /** Each person's uncommitted changes, theirs alone (drafts.ts). */
  #drafts: Drafts;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#fs = new SqlFs(ctx.storage.sql);
    this.#objects = new PackObjects(ctx.storage.sql, this.#fs, (fn) => this.#transaction(fn));
    this.#reach = new Reach(ctx.storage.sql, this.#objects, (fn) => this.#transaction(fn));
    const sql = ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER, file TEXT)`);
    // `file`: the file that made the token (#file). A duplicate copies every row, so a row is this file's only when its
    // file is; rows from before it (NULL) are refused everywhere, since a copy of one is the original's to the byte.
    try {
      sql.exec(`SELECT file FROM tokens LIMIT 0`);
    } catch {
      sql.exec(`ALTER TABLE tokens ADD COLUMN file TEXT`);
    }
    sql.exec(`CREATE TABLE IF NOT EXISTS uploads (id TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (id, n))`);
    this.#drafts = new Drafts(sql, (fn) => this.#transaction(fn));
  }

  #git(): Promise<GitRepo<SqlFs>> {
    return (this.#repo ??= GitRepo.open(this.#fs, sqlAnswers(this.ctx.storage.sql), this.#objects));
  }

  #rows(query: string, ...bindings: unknown[]) {
    return this.ctx.storage.sql.exec(query, ...bindings).toArray();
  }

  /** `fn` in one SQLite transaction. */
  #transaction<T>(fn: () => T): T {
    const storage = this.ctx.storage as unknown as { transactionSync<T>(fn: () => T): T };
    try {
      return storage.transactionSync(fn);
    } catch (e) {
      // Rolled back: the files SqlFs keeps in mind may not be the ones in SQLite.
      this.#fs.forget();
      throw e;
    }
  }

  #server(repo: GitRepo<SqlFs>) {
    return { repo, fs: this.#fs, objects: this.#objects, reach: this.#reach, transaction: <T>(fn: () => T): T => this.#transaction(fn) };
  }

  /** This file's own id, which its tokens carry: a duplicate has another, so it takes none of the original's. */
  #file(): string {
    return this.env.alto.instance.name;
  }

  /** The file's name, as Home, the picker and the Files app show it. */
  title(): string | undefined {
    return this.ctx.storage.kv.get<string>("name") ?? undefined;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      // What it reads counted against a budget of its own (objects.ts), an answer sent as it's made included.
      return await withBudget(new Budget(READ_BUDGET), () => this.#fetch(request));
    } finally {
      (await this.#repo?.catch(() => undefined))?.reset();
    }
  }

  async #fetch(request: Request): Promise<Response> {
    this.#rows(`DELETE FROM uploads WHERE id IN (SELECT id FROM uploads GROUP BY id HAVING MAX(at) < ?)`, Date.now() - UPLOAD_TTL);
    // A pack whose push stopped as it streamed in (intake.ts): any request drops it, GETs too.
    this.#fs.sweepSync(Date.now() - UNFINISHED_MS);
    const url = new URL(request.url);
    // A clone URL may end in <name>.git, so `git clone` names the folder.
    const path = url.pathname.replace(/^\/[^/]+\.git(?=\/|$)/, "") || "/";
    if (path === "/info/refs" || path === "/git-upload-pack" || path === "/git-receive-pack") return this.#gitRoute(request, url, path);
    const caller = this.env.alto.caller();
    // The open web reaches git, nothing else.
    if (!caller?.user) return error(404, "not-found", "Not found.");
    if (path.startsWith("/api/draft/")) return this.#draftCall(request, path.slice("/api/draft/".length), caller as Caller & { user: string });
    if (path.startsWith("/api/")) {
      try {
        return await this.#api(request, url, path.slice(4), caller as Caller & { user: string });
      } catch (e) {
        if (e instanceof MovedError) return error(409, "moved", e.message);
        if (e instanceof RefClash) return error(409, "ref-clash", e.message);
        if (e instanceof StoreFull) return error(507, "full", e.message);
        if (e instanceof BodyTooLarge || e instanceof TooBigToRead) return error(413, "too-big", e.message);
        if (e instanceof ReadTooMuch) return error(413, "too-much", e.message);
        if (e instanceof NoTurn) return busy();
        if (e instanceof StillWalking) return Response.json({ error: "busy", message: e.message }, { status: 503, headers: { "cache-control": "no-store", "retry-after": "2" } });
        return error(400, "bad-request", e instanceof Error ? e.message : String(e));
      }
    }
    return error(404, "not-found", "Not found.");
  }

  // --- Git

  /** Who may use git here, and as whom: a signed-in caller as themselves, else a token's person while they still have a role. */
  async #gitAccess(request: Request, write: boolean): Promise<Response | { role: Role | undefined; user: string }> {
    const caller = this.env.alto.caller();
    let role: Role | undefined = caller?.user ? caller.roles[0] : undefined;
    let user = caller?.user ?? "";
    if (!caller?.user) {
      const token = basicPassword(request.headers.get("authorization"));
      const row = token?.startsWith(TOKEN_PREFIX) ? this.#rows(`SELECT id, user FROM tokens WHERE hash = ? AND file = ?`, await sha256(token), this.#file())[0] : undefined;
      if (!row) {
        return new Response("Sign in with a git access token from Forge (Clone → Git access tokens) as the password.\n", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="Forge", charset="UTF-8"', "content-type": "text/plain" },
        });
      }
      const m = await this.env.alto.members();
      user = row.user as string;
      role = user === m.owner ? "owner" : m.roles[user];
      if (!role) return new Response("This token's person no longer has access to this repository.\n", { status: 403 });
      this.#rows(`UPDATE tokens SET used = ? WHERE id = ?`, Date.now(), row.id);
    }
    if (write && role !== "owner" && role !== "editor") return new Response(`${CANT_PUSH}\n`, { status: 403 });
    return { role, user };
  }

  async #gitRoute(request: Request, url: URL, path: string): Promise<Response> {
    if (path === "/info/refs") {
      const service = url.searchParams.get("service");
      if (request.method !== "GET") return new Response("GET.\n", { status: 405 });
      if (service !== "git-upload-pack" && service !== "git-receive-pack") return new Response("This server speaks git's smart HTTP only.\n", { status: 404 });
      const access = await this.#gitAccess(request, false);
      if (access instanceof Response) return access;
      // A viewer's push stops here, with git's "remote error: …" (a 403 reads as a wrong token at an address).
      if (service === "git-receive-pack" && access.role !== "owner" && access.role !== "editor") return refuseService("receive-pack", CANT_PUSH);
      return advertise(this.#server(await this.#git()), service === "git-upload-pack" ? "upload-pack" : "receive-pack", request.headers.get("git-protocol") ?? "");
    }
    if (request.method !== "POST") return new Response("POST.\n", { status: 405 });
    const push = path === "/git-receive-pack";
    const access = await this.#gitAccess(request, push);
    if (access instanceof Response) return access;
    const { user } = access;
    // A fetch's negotiation is a few KB: it has a short deadline of its own, so a slow one holds its place briefly.
    const deadline: Deadline = { totalMs: push ? HEAVY.bodyMs : HEAVY.negotiationMs, idleMs: HEAVY.idleMs, minRate: HEAVY.minRate, graceMs: HEAVY.graceMs };
    /** A fetch's place for a negotiation past HEAVY.negotiationSmall, if it took one. */
    let place: Place | undefined;
    const past = push ? undefined : { at: HEAVY.negotiationSmall, take: () => !!(place = negotiations.now(user)) };
    // Capped as it is read, gunzipped or not: a push at GIT_PUSH_MAX, its pack into storage as it comes (`sink`,
    // smart-http.ts PushBody), a fetch's negotiation far below it (past a few KB, only in a place for it); and never
    // slower than `deadline`. A push refused for its size is told so in git's words ("! [remote rejected] … (too big)"):
    // the platform lets a little more than GIT_PUSH_MAX through (manifest.json, alto.openWeb.maxBody), so it's this
    // that refuses it, not the platform's cut, which reads to git as a wrong token.
    const read = async (sink?: (part: Uint8Array) => void): Promise<Uint8Array | Response> => {
      try {
        return await readBody(request, push ? GIT_PUSH_MAX : GIT_FETCH_MAX, deadline, past, sink);
      } catch (e) {
        if (e instanceof NoPlaceForBody) return refuseFetch(BUSY);
        if (e instanceof BodyTooSlow) {
          // Slower than HEAVY.minRate, pushing again won't help a slow uplink; a smaller push will.
          const next = e.smaller ? "Push fewer commits at a time." : "Push again.";
          return push ? refusePush(e.head, `${e.message.replace(/^This request's body/, "the push")} ${next}`, "too slow") : refuseFetch(e.message);
        }
        if (e instanceof BodyTooLarge && push) {
          const sized = e.message === new BodyTooLarge(e.max).message;
          return refusePush(e.head, sized ? `this push is over ${GIT_PUSH_MAX / MB} MB, the most one may bring here: push fewer commits at a time` : e.message, "too big");
        }
        if (e instanceof BodyTooLarge || e instanceof BadGzip) return new Response(`${e.message}\n`, { status: e instanceof BadGzip ? 400 : 413, headers: { "content-type": "text/plain" } });
        throw e;
      }
    };
    // A push takes a place for pushes in hand, then its body is read, then it takes its turn at the gate for the work.
    // Refused either, its commands are read (within seconds) for git's report.
    if (push) {
      const refuse = async () => refusePush(await readHead(request, PUSH_HEAD_MAX, hasCommands, { totalMs: 5_000, idleMs: 5_000 }), BUSY, "busy");
      const inHand = await pushes.take(user);
      if (!inHand) return refuse();
      // Its place lasts as long as the push may from here: the body's wait for its next part, then a turn's wait and
      // the turn (gate.ts, `pushes`), so it's free again soon if this LiveWorker is aborted while the body comes.
      deadline.onWait = (ms) => inHand.renew(ms + HEAVY.waitMs + HEAVY.leaseMs);
      const body = new PushBody(this.#fs);
      try {
        const refused = await read(body.take);
        if (refused instanceof Response) return refused;
        return await heavily(user, async () => receivePack(this.#server(await this.#git()), body), () => refusePush(body.commands, BUSY, "busy"));
      } finally {
        // What came of its pack goes, unless it was taken in (then it's a file, and stays).
        body.drop();
        inHand();
      }
    }
    // A fetch's negotiation is a few kilobytes: read first, then a fetch of a pack takes its turn, refs don't. A
    // negotiation's place is held until its answer is planned.
    try {
      const body = await read();
      if (body instanceof Response) return body;
      const answer = async () => uploadPack(this.#server(await this.#git()), body);
      return await (asksForPack(body) ? sentAsMade(user, answer, () => refuseFetch(BUSY)) : answer());
    } finally {
      place?.();
    }
  }

  // --- What a person hasn't committed yet

  /**
   * The person's own, on Forge's page alone: never through a command line, an agent, another file or a role, which act for
   * them with less than all of what they may see. Whose it is, is the caller, and nothing a call says. Every path and text is
   * in the body, and whatever goes wrong is said in fixed words: addresses and errors are logged.
   */
  async #draftCall(request: Request, call: string, caller: Caller & { user: string }): Promise<Response> {
    const { user } = caller;
    if (caller.web || caller.via || caller.agent || caller.from || caller.serving || caller.session || caller.signed) return error(403, "forbidden", "Uncommitted changes are for their person alone, on Forge's page.");
    if (request.method !== "POST") return error(405, "method", "POST.");
    try {
      const body = await readBody(request, CALL_MAX);
      // At a read too: a restore can bring back some that nobody saves again.
      await this.#sweepLater();
      // Each call says whose the page takes them for: another account may have signed in in the browser while it was on its
      // way. It is only compared: whose they are is the caller.
      if (readFrame(body).head.as !== user) return error(409, "another-person", "Somebody else is signed in now.");
      // A restore took the repository back to before: what the page misses here isn't gone, and is to be sent again.
      if (!this.#drafts.wasLast(user, readKnown(body))) return error(409, "taken-back", "This repository was restored to an earlier time.");
      if (call === "read") return json(this.#drafts.read(user));
      if (call === "file") {
        const there = this.#drafts.file(user, readPath(body));
        if (!there) return error(404, "not-found", "No such change.");
        const res = bytes(there.bytes);
        res.headers.set("x-draft-v", String(there.v));
        return res;
      }
      // Somebody who may only read still sees, takes and drops what they had, but adds nothing here.
      const change = call === "save" ? readChange(body) : undefined;
      if (!canWrite(caller.roles) && (!change || change.put.length || change.message?.text)) return error(403, "forbidden", "Viewers can't change this repository.");
      if (call === "part") {
        const { id, n, data } = readPart(body);
        this.#drafts.part(user, id, n, data);
        return json({ ok: true });
      }
      if (change) {
        const now = this.#drafts.save(user, change);
        await this.#sweepLater();
        return json(now);
      }
      return error(404, "not-found", "Not found.");
    } catch (e) {
      if (e instanceof DraftRefused) return error(e.code === "draft-full" ? 507 : e.code === "draft-file" ? 413 : e.code === "draft-late" ? 409 : 400, e.code, e.message);
      if (e instanceof BodyTooLarge) return error(413, "too-big", "Send less at a time.");
      // Its class alone: its words may quote a path or a text.
      console.error("draft-failed", e instanceof Error ? e.name : typeof e);
      return error(500, "draft-failed", "Forge couldn't do this with your uncommitted changes. Try again.");
    }
  }

  /** Looks once a day who of those with uncommitted changes is still on the file, for as long as there are any (drafts.ts sweep). */
  async #sweepLater() {
    const at = this.#drafts.sweepDue();
    if (at === undefined) return;
    try {
      // Once a day, so a call can wait for it. (Not every host has ctx.waitUntil.)
      await this.env.alto.schedule(new Date(at), null, { key: "drafts" });
    } catch {
      this.#drafts.sweepOff();
    }
  }

  async onSchedule(): Promise<void> {
    const { owner, roles } = await this.env.alto.members();
    this.#drafts.sweepOff();
    this.#drafts.sweep(new Set([owner, ...Object.keys(roles)]));
    await this.#sweepLater();
  }

  // --- The app's calls

  async #api(request: Request, url: URL, path: string, caller: Caller & { user: string }): Promise<Response> {
    const repo = await this.#git();
    // Near FILES_MAX, a write first packs a batch of loose objects (each commit through the API writes some), so the
    // repository stays under it instead of refusing writes for good.
    if (request.method !== "GET" && canWrite(caller.roles) && this.#fs.count > FILES_MAX - PACK_AT) {
      await repo.packLoose(this.#fs.looseSync(PACK_BATCH, PACK_BATCH_BYTES));
    }
    const q = (k: string) => url.searchParams.get(k) ?? "";
    const write = canWrite(caller.roles);
    const method = request.method;
    const needWrite = () => (write ? undefined : error(403, "forbidden", "Viewers can't change this repository."));
    const parts = path.split("/").filter(Boolean).map(decodeURIComponent);

    if (method === "GET" && path === "/refs") {
      // With no prototype: a branch may be named __proto__.
      const branches: Record<string, string> = Object.create(null);
      for (const b of await repo.branches()) {
        const oid = await repo.head(b);
        if (oid) branches[b] = oid;
      }
      return json({ head: await repo.defaultBranch(), branches, name: this.title() ?? null, description: await repo.description(), role: caller.roles[0] });
    }
    if (method === "GET" && path === "/log") return json((await repo.log(q("branch"), Math.min(Number(q("depth")) || 300, 1000), q("path") || undefined)).map(leanCommit));
    // Calls about a commit by its id answer only for a commit a ref reaches: a deleted branch's commits (and what's in
    // them) are no one's to read, as git won't fetch them either.
    const commitArg = method === "GET" ? (["/last", "/activity", "/languages", "/tree", "/file"].includes(path) ? q("commit") : parts[0] === "commit" || parts[0] === "changes" ? parts[1] : parts[0] === "blob" ? q("commit") : undefined) : undefined;
    // A row of what the refs reach, kept as they move (reach.ts); brought up to date in a turn if they moved otherwise.
    const turn = <T>(fn: () => Promise<T>) => inTurn(caller.user, fn);
    if (commitArg !== undefined && OID.test(commitArg) && !(await this.#reach.reached(repo, commitArg, turn))) return error(404, "not-found", "No such commit on any branch or tag.");
    // What the repository's pages show about one commit: each row's last commit, who made the history, the languages.
    if (method === "GET" && path === "/last") return json(OID.test(q("commit")) ? await repo.lastCommits(q("commit"), q("dir")) : {});
    if (method === "GET" && path === "/activity" && OID.test(q("commit"))) return json(await repo.activity(q("commit")));
    if (method === "GET" && path === "/languages" && OID.test(q("commit"))) return json(await repo.languages(q("commit")));
    if (method === "GET" && parts[0] === "commit" && OID.test(parts[1] ?? "")) return json(await repo.readCommit(parts[1]));
    if (method === "GET" && parts[0] === "changes" && OID.test(parts[1] ?? "")) return json(await repo.changesIn(parts[1]));
    if (method === "GET" && path === "/tree") return json(OID.test(q("commit")) ? await repo.list(q("commit"), q("dir")) : []);
    if (method === "GET" && path === "/file") {
      const data = OID.test(q("commit")) ? await repo.read(q("commit"), q("path")) : undefined;
      return data ? bytes(data) : error(404, "not-found", "No such file.");
    }
    // A blob of a commit's changes (the diff a commit's page shows), for a commit a ref reaches.
    if (method === "GET" && parts[0] === "blob" && OID.test(parts[1] ?? "")) {
      if (!OID.test(q("commit"))) return error(400, "bad-request", "Ask for a blob with the commit whose changes it's of (?commit=).");
      if (!(await repo.changedBlobIn(q("commit"), parts[1]))) return error(404, "not-found", "No such blob in that commit's changes.");
      return bytes(await repo.readBlob(parts[1]));
    }
    if (method === "GET" && path === "/bundle") {
      // The whole repository as a git bundle: its refs, then the pack a clone gets, made as it's sent.
      return sentAsMade(caller.user, async () => {
        const refs = await repo.refs();
        if (!refs.length) return new Response(null, { status: 204 });
        const plan = await objectsToSend(repo, this.#objects, refs.map(([oid]) => oid), []);
        const pack = packOf(repo, this.#objects, plan, false).stream.getReader();
        const head = bundleHead(refs);
        const body = new ReadableStream<Uint8Array>(
          {
            start: (controller) => controller.enqueue(head),
            pull: async (controller) => {
              const { done, value } = await pack.read();
              if (done) controller.close();
              else controller.enqueue(value);
            },
            cancel: (reason) => pack.cancel(reason),
          },
          { highWaterMark: 0 },
        );
        return new Response(body, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });
      });
    }
    if (method === "POST" && path === "/name") {
      const denied = needWrite();
      if (denied) return denied;
      const { name } = (await request.json()) as { name?: unknown };
      if (typeof name !== "string" || !name.trim()) return error(400, "bad-request", "Send { name }.");
      this.ctx.storage.kv.put("name", name.replace(/\s+/g, " ").trim().slice(0, 80));
      return json({ name: this.title() });
    }
    if (parts[0] === "tokens") {
      // A git token acts with its person's whole role, for as long as they hold it: only they make one, on this page,
      // never an agent or a CLI acting for them (it would outlast its grant and its cap).
      if (caller.via || caller.agent) return error(403, "forbidden", "Git access tokens are made on Forge's page, by their person.");
      if (parts[1] === "people") return this.#peoplesTokens(request, parts[2], caller);
      return this.#tokens(request, parts[1], caller.user);
    }
    if (method === "POST" && path === "/description") {
      const denied = needWrite();
      if (denied) return denied;
      const { description } = (await request.json()) as { description?: unknown };
      if (typeof description !== "string") return error(400, "bad-request", "Send { description }.");
      return json({ description: await repo.setDescription(description) });
    }

    // Everything below changes the repository.
    const denied = needWrite();
    if (denied) return denied;
    if (method === "POST" && path === "/blobs") return json({ oid: await repo.writeBlob(await readBody(request, CALL_MAX)) });
    if (method === "POST" && path === "/blobs/batch") {
      const oids: string[] = [];
      for (const file of unframeFiles(await readBody(request, CALL_MAX))) oids.push(await repo.writeBlob(file));
      return json({ oids });
    }
    if (method === "POST" && parts[0] === "upload" && parts.length === 3) return this.#upload(request, repo, parts[1], parts[2], caller.user);
    if (method === "POST" && path === "/commit") {
      const body = (await request.json()) as { branch?: unknown; expect?: unknown; message?: unknown; author?: Author; changes?: Record<string, unknown> };
      if (typeof body.branch !== "string" || typeof body.message !== "string" || !body.author?.name || !body.author.email || !body.changes) {
        return error(400, "bad-request", "Send { branch, expect, message, author, changes }.");
      }
      const changes: Changes = new Map();
      for (const [p, v] of Object.entries(body.changes)) {
        if (v !== null && !(typeof v === "string" && OID.test(v))) return error(400, "bad-request", `Upload ${p} first.`);
        changes.set(p, v === null ? null : { oid: v });
      }
      const expect = body.expect === null || typeof body.expect === "string" ? (body.expect as string | null) : undefined;
      const oid = await repo.commit({ branch: body.branch, message: body.message, author: { name: String(body.author.name), email: String(body.author.email) }, changes, expect });
      return json({ oid });
    }
    if (method === "POST" && path === "/branch") {
      const { name, from } = (await request.json()) as { name?: unknown; from?: unknown };
      if (typeof name !== "string" || typeof from !== "string" || !OID.test(from)) return error(400, "bad-request", "Send { name, from }.");
      // From a commit a ref reaches: a deleted branch isn't made again by its id.
      if (!(await this.#reach.reached(repo, from, turn))) return error(404, "not-found", "No such commit on any branch or tag.");
      await repo.createBranch(name, from);
      return json({ ok: true }, 201);
    }
    if (method === "DELETE" && parts[0] === "branch" && parts[1]) {
      if (parts[1] === (await repo.defaultBranch())) return error(409, "default", "Make another branch the default first.");
      // As git branch -d: a deleted branch isn't made again by its id, so one whose commits may be on no other ref goes
      // only when asked again.
      if (q("force") !== "1" && (await this.#reach.mayLose(repo, `refs/heads/${parts[1]}`, turn))) {
        return error(409, "unmerged", `${parts[1]} may have commits on no other branch or tag. Delete it with ?force=1 to delete them too.`);
      }
      await repo.deleteBranch(parts[1]);
      return json({ ok: true });
    }
    if (method === "POST" && path === "/default") {
      const { branch } = (await request.json()) as { branch?: unknown };
      if (typeof branch !== "string" || !(await repo.head(branch))) return error(400, "bad-request", "No such branch.");
      await repo.setDefaultBranch(branch);
      return json({ ok: true });
    }
    return error(404, "not-found", "Not found.");
  }

  /**
   * Uploads past the 1 MB a request through Alto carries: parts (`n` from 0, UPLOAD_MAX in all), then `blob` (a file
   * to commit, at most OBJECT_MAX, else refused with nothing written) or `bundle` (fills an empty repository, as Move
   * to server and Import a git bundle do: its header read from its first parts, then its pack from the rest into
   * storage, a part at a time). A refused upload's parts go; so do those of uploads past UPLOADS_OPEN, UPLOAD_MAX in
   * all and UPLOAD_TTL, and one whose parts aren't all there is refused.
   */
  async #upload(request: Request, repo: GitRepo<SqlFs>, id: string, step: string, user: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return error(400, "bad-request", "Bad upload id.");
    const drop = () => this.#rows(`DELETE FROM uploads WHERE id = ?`, id);
    if (/^\d+$/.test(step)) {
      let part: Uint8Array;
      try {
        part = await readBody(request, UPLOAD_PART);
      } catch (e) {
        if (e instanceof BodyTooLarge) {
          drop();
          return error(413, "too-big", "Upload parts are at most 1 MB.");
        }
        throw e;
      }
      // A part sent again replaces the one before, so that one doesn't count.
      const again = Number(this.#rows(`SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM uploads WHERE id = ? AND n = ?`, id, Number(step))[0]?.n ?? 0);
      let total = this.#uploaded(id) - again + part.byteLength;
      if (total > UPLOAD_MAX) {
        drop();
        return error(413, "too-big", `Uploads are at most ${UPLOAD_MAX / MB} MB.`);
      }
      // Room for it: the others written to longest ago go, past UPLOADS_OPEN or UPLOAD_MAX in all.
      let kept = 1;
      for (const r of this.#rows(`SELECT id, SUM(LENGTH(data)) AS bytes FROM uploads WHERE id != ? GROUP BY id ORDER BY MAX(at) DESC`, id)) {
        if (kept < UPLOADS_OPEN && total + Number(r.bytes) <= UPLOAD_MAX) [kept, total] = [kept + 1, total + Number(r.bytes)];
        else this.#rows(`DELETE FROM uploads WHERE id = ?`, r.id);
      }
      this.#rows(`INSERT OR REPLACE INTO uploads (id, n, data, at) VALUES (?, ?, ?, ?)`, id, Number(step), part, Date.now());
      return json({ ok: true });
    }
    if (step !== "blob" && step !== "bundle") return error(404, "not-found", "Not found.");
    if (step === "blob" && this.#uploaded(id) > OBJECT_MAX) {
      drop();
      return error(413, "too-big", `A file is at most ${OBJECT_MAX / MB} MB here.`);
    }
    // Taken in at the gate for heavy work; refused its turn, the parts stay for the next try.
    return heavily(user, async () => {
      const parts = this.#rows(`SELECT n FROM uploads WHERE id = ? ORDER BY n`, id).length;
      // Parts 0 to the last, each there: one dropped (or never sent) would make another file than the one sent.
      if (!parts || Number(this.#rows(`SELECT MAX(n) AS n FROM uploads WHERE id = ?`, id)[0]!.n) !== parts - 1) {
        drop();
        return error(400, "missing-parts", `This upload's parts aren't all here (an upload is kept an hour, and at most ${UPLOADS_OPEN} at once and ${UPLOAD_MAX / MB} MB in all, so another upload may have taken its room): send it again.`);
      }
      const part = (n: number) => new Uint8Array(this.#rows(`SELECT data FROM uploads WHERE id = ? AND n = ?`, id, n)[0]!.data as ArrayBuffer);
      try {
        if (step === "blob") {
          const whole = new Uint8Array(this.#uploaded(id));
          for (let n = 0, at = 0; n < parts; n++) {
            const p = part(n);
            whole.set(p, at);
            at += p.byteLength;
          }
          return json({ oid: await repo.writeBlob(whole) });
        }
        // A bundle: its header from its first parts, then the rest of it, its pack, into storage as a push's goes.
        let head: Uint8Array = new Uint8Array(0);
        let n = 0;
        let end = -1;
        while (end < 0) {
          if (n === parts || head.byteLength > BUNDLE_HEAD_MAX) throw new Error("This isn't a git bundle.");
          const from = Math.max(0, head.byteLength - 1);
          head = concat([head, part(n++)]);
          for (let i = from; i + 1 < head.byteLength && end < 0; i++) if (head[i] === 0x0a && head[i + 1] === 0x0a) end = i + 2;
        }
        const { refs } = parseBundleHead(head.subarray(0, end));
        const pack = new PackIntake(this.#fs);
        try {
          await repo.fillFromBundle(refs, async () => {
            pack.write(head.subarray(end));
            head = new Uint8Array(0);
            for (; n < parts; n++) pack.write(part(n));
            await pack.finish(this.#objects);
          });
        } finally {
          pack.drop();
        }
        return json({ branches: await repo.branches(), head: await repo.defaultBranch() });
      } finally {
        drop();
      }
    });
  }

  /** The bytes of an upload's parts so far. */
  #uploaded(id: string): number {
    return Number(this.#rows(`SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM uploads WHERE id = ?`, id)[0]?.n ?? 0);
  }

  /** Someone lost access (removed, or left): their tokens go now, so adding them back later revives none. */
  onAccess(event: { type: string; user: string }): void {
    if (event.type === "revoked" || event.type === "left") this.#rows(`DELETE FROM tokens WHERE user = ?`, event.user);
  }

  /** The owner's view of everyone else's git tokens here: GET each person's count and last use, DELETE /<user> revokes all of theirs. */
  #peoplesTokens(request: Request, user: string | undefined, caller: Caller & { user: string }): Response {
    if (!caller.roles.includes("owner")) return error(403, "forbidden", "Only the owner sees everyone's tokens.");
    if (request.method === "GET" && !user) {
      const rows = this.#rows(`SELECT user, COUNT(*) AS n, MAX(used) AS used FROM tokens WHERE file = ? AND user != ? GROUP BY user ORDER BY user`, this.#file(), caller.user);
      return json(rows.map((r) => ({ user: r.user, tokens: r.n, used: r.used ?? null })));
    }
    if (request.method === "DELETE" && user) {
      this.#rows(`DELETE FROM tokens WHERE user = ? AND file = ?`, user, this.#file());
      return json({ ok: true });
    }
    return error(405, "method", "Not allowed.");
  }

  /** The caller's own git tokens here: GET lists them, POST { name } makes one (shown once), DELETE /<id> revokes one. */
  async #tokens(request: Request, id: string | undefined, user: string): Promise<Response> {
    if (request.method === "GET" && !id) {
      return json(this.#rows(`SELECT id, name, created, used FROM tokens WHERE user = ? AND file = ? ORDER BY created DESC`, user, this.#file()).map((r) => ({ id: r.id, name: r.name, created: r.created, used: r.used ?? null })));
    }
    if (request.method === "POST" && !id) {
      const { name } = (await request.json().catch(() => ({}))) as { name?: unknown };
      if (Number(this.#rows(`SELECT COUNT(*) AS n FROM tokens WHERE user = ? AND file = ?`, user, this.#file())[0]?.n ?? 0) >= 20) return error(429, "too-many", "At most 20 tokens each. Revoke one first.");
      const token = TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));
      const row = { id: b64url(crypto.getRandomValues(new Uint8Array(9))), name: typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "git", created: Date.now() };
      this.#rows(`INSERT INTO tokens (id, hash, user, name, created, file) VALUES (?, ?, ?, ?, ?, ?)`, row.id, await sha256(token), user, row.name, row.created, this.#file());
      return json({ ...row, used: null, token }, 201);
    }
    if (request.method === "DELETE" && id) {
      this.#rows(`DELETE FROM tokens WHERE id = ? AND user = ?`, id, user);
      return json({ ok: true });
    }
    return error(405, "method", "Not allowed.");
  }
}

