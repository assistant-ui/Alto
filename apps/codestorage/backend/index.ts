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
import { MovedError, OID, Repo as GitRepo, type Author, type Changes } from "../shared/git";
import { RefClash, StoreFull } from "../shared/refs";
import { leanCommit } from "../shared/history";
import { unframeFiles } from "../shared/batch";
import { bundleHead } from "../shared/bundle";
import { sqlAnswers } from "./answers";
import { BadGzip, BodyTooLarge, BodyTooSlow, GIT_PUSH_MAX, NoPlaceForBody, readBody, readHead, type Deadline } from "./body";
import { DraftRefused, Drafts, readChange, readFrame, readKnown, readPart, readPath } from "./drafts";
import { objectsToSend, packOf } from "./fetch";
import { BUSY, busy, heavily, HEAVY, inTurn, negotiations, NoTurn, pushes, sentAsMade, type Place } from "./gate";
import { UNFINISHED_MS } from "./intake";
import { Budget, PackObjects, READ_BUDGET, ReadTooMuch, TooBigToRead, withBudget } from "./objects";
import { Reach, StillWalking } from "./reach";
import { error, json } from "./reply";
import { advertise, asksForPack, hasCommands, PushBody, receivePack, refuseFetch, refusePush, refuseService, uploadPack } from "./smart-http";
import { FILES_MAX, SqlFs } from "./sqlfs";
import { CANT_PUSH, Tokens, type Caller, type Members } from "./tokens";
import { MissingParts, Uploads } from "./uploads";

/** How near FILES_MAX a write first packs loose objects, and how many (about how many bytes) it packs at once. */
const PACK_AT = 10_000;
const PACK_BATCH = 2_000;
const PACK_BATCH_BYTES = 16 * 1024 * 1024;

interface Env {
  alto: {
    caller(): Caller | undefined;
    members(): Promise<Members>;
    /** This LiveWorker: name is the file's own id, a new one for a duplicate. */
    readonly instance: { name: string };
    /** Runs onSchedule later; a pending one with the same key is replaced. */
    schedule(when: Date, data: unknown, options: { key: string }): Promise<unknown>;
  };
}

const MB = 1024 * 1024;
/**
 * git's fetch sends wants and haves, a few kilobytes a round; even a long negotiation stays far under this. One past
 * HEAVY.negotiationSmall is read on only in one of the isolate's few places for it (`negotiations`).
 */
const GIT_FETCH_MAX = 8 * 1024 * 1024;
/** The app's own calls (a file, a batch of small files): the shell carries 1 MB; this is what that may gunzip to. */
const CALL_MAX = 8 * 1024 * 1024;

/** The most of a push's body read to answer it busy: its commands, a few kilobytes. */
const PUSH_HEAD_MAX = 64 * 1024;

const bytes = (data: Uint8Array) => new Response(data as BodyInit, { headers: { "content-type": "application/octet-stream", "cache-control": "no-store" } });


export class Repo extends DurableObject<Env> {
  #fs: SqlFs;
  #objects: PackObjects;
  #reach: Reach;
  #repo?: Promise<GitRepo<SqlFs>>;
  #tokens: Tokens;
  #uploads: Uploads;
  /** Each person's uncommitted changes, theirs alone (`Drafts`). */
  #drafts: Drafts;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.#fs = new SqlFs(sql);
    this.#objects = new PackObjects(sql, this.#fs, (fn) => this.#transaction(fn));
    this.#reach = new Reach(sql, this.#objects, (fn) => this.#transaction(fn));
    this.#tokens = new Tokens(sql, () => this.env.alto.instance.name);
    this.#uploads = new Uploads(sql, this.#fs, this.#objects);
    this.#drafts = new Drafts(sql, (fn) => this.#transaction(fn));
  }

  #git(): Promise<GitRepo<SqlFs>> {
    return (this.#repo ??= GitRepo.open(this.#fs, sqlAnswers(this.ctx.storage.sql), this.#objects));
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
    this.#uploads.sweep();
    // A pack whose push stopped as it streamed in (`PackIntake`): any request drops it, GETs too.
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
        if (e instanceof MovedError) return json({ error: "moved", message: e.message, branch: e.branch }, 409);
        if (e instanceof RefClash) return error(409, "ref-clash", e.message);
        if (e instanceof StoreFull) return error(507, "full", e.message);
        if (e instanceof BodyTooLarge || e instanceof TooBigToRead) return error(413, "too-big", e.message);
        if (e instanceof MissingParts) return error(400, "missing-parts", e.message);
        if (e instanceof ReadTooMuch) return error(413, "too-much", e.message);
        if (e instanceof NoTurn) return busy();
        if (e instanceof StillWalking) return Response.json({ error: "busy", message: e.message }, { status: 503, headers: { "cache-control": "no-store", "retry-after": "2" } });
        return error(400, "bad-request", e instanceof Error ? e.message : String(e));
      }
    }
    return error(404, "not-found", "Not found.");
  }

  // --- Git

  async #gitRoute(request: Request, url: URL, path: string): Promise<Response> {
    if (path === "/info/refs") {
      const service = url.searchParams.get("service");
      if (request.method !== "GET") return new Response("GET.\n", { status: 405 });
      if (service !== "git-upload-pack" && service !== "git-receive-pack") return new Response("This server speaks git's smart HTTP only.\n", { status: 404 });
      const access = await this.#tokens.gitAccess(request, false, this.env.alto.caller(), () => this.env.alto.members());
      if (access instanceof Response) return access;
      // A viewer's push stops here, with git's "remote error: …" (a 403 reads as a wrong token at an address).
      if (service === "git-receive-pack" && access.role !== "owner" && access.role !== "editor") return refuseService("receive-pack", CANT_PUSH);
      return advertise(this.#server(await this.#git()), service === "git-upload-pack" ? "upload-pack" : "receive-pack", request.headers.get("git-protocol") ?? "");
    }
    if (request.method !== "POST") return new Response("POST.\n", { status: 405 });
    const push = path === "/git-receive-pack";
    const access = await this.#tokens.gitAccess(request, push, this.env.alto.caller(), () => this.env.alto.members());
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
      for (const [oid, ref] of await repo.refs()) if (ref.startsWith("refs/heads/")) branches[ref.slice("refs/heads/".length)] = oid;
      return json({ head: await repo.defaultBranch(), branches, name: this.title() ?? null, description: await repo.description(), role: caller.roles[0] });
    }
    if (method === "GET" && path === "/log") {
      const log = await repo.log(q("branch"), Math.min(Number(q("depth")) || 300, 1000), q("path") || undefined);
      const res = json(log.map(leanCommit));
      // Beside the list, which stays as a page from before this reads it.
      if (log.cut) res.headers.set("x-history-cut", "1");
      return res;
    }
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
      if (parts[1] === "people") return this.#tokens.peoplesTokens(request, parts[2], caller);
      return this.#tokens.tokens(request, parts[1], caller.user);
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
    // A commit of thousands of files comes up in parts, as their paths and ids alone are past the 1 MB a request carries.
    const inParts = parts[0] === "upload" && parts[2] === "commit";
    if (method === "POST" && parts[0] === "upload" && parts.length === 3 && !inParts) return this.#uploads.handle(request, repo, parts[1], parts[2], caller.user);
    if (method === "POST" && (path === "/commit" || inParts)) {
      const body = (inParts ? this.#uploads.json(parts[1], CALL_MAX) : await request.json()) as { branch?: unknown; expect?: unknown; message?: unknown; author?: Author; changes?: Record<string, unknown>; timezoneOffset?: unknown };
      if (typeof body.branch !== "string" || typeof body.message !== "string" || !body.author?.name || !body.author.email || !body.changes) {
        return error(400, "bad-request", "Send { branch, expect, message, author, changes }.");
      }
      const changes: Changes = new Map();
      for (const [p, v] of Object.entries(body.changes)) {
        if (v !== null && !(typeof v === "string" && OID.test(v))) return error(400, "bad-request", `Upload ${p} first.`);
        changes.set(p, v === null ? null : { oid: v });
      }
      const expect = body.expect === null || typeof body.expect === "string" ? (body.expect as string | null) : undefined;
      // A push to another branch can start the repository while the page uploads its first files.
      if (expect === null && (await repo.branches()).some((b) => b !== body.branch)) return error(409, "not-empty", "Not committed: the repository has other branches now. Reload it and try again.");
      // An older page sends none. No zone is more than 14 hours from UTC.
      const zone = body.timezoneOffset;
      const timezoneOffset = typeof zone === "number" && Number.isInteger(zone) && Math.abs(zone) <= 14 * 60 ? zone : undefined;
      const oid = await repo.commit({ branch: body.branch, message: body.message, author: { name: String(body.author.name), email: String(body.author.email) }, changes, expect, timezoneOffset });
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
      // only when asked again, with the commit it is at. An old page says `force=1` in its place, which names none.
      const named = q("expect");
      // None named: the one it is at now. One that moves while its commits are looked for stays.
      const expect = named || (await repo.head(parts[1]));
      if (!named && (await this.#reach.mayLose(repo, `refs/heads/${parts[1]}`, turn))) {
        return error(409, "unmerged", `${parts[1]} may have commits on no other branch or tag. Reload the page to delete it.`);
      }
      await repo.deleteBranch(parts[1], expect);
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

  /** Someone lost access (removed, or left): their tokens go now, so adding them back later revives none. */
  onAccess(event: { type: string; user: string }): void {
    this.#tokens.onAccess(event);
  }
}

