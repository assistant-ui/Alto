// A TraceHub host: one file of the TraceHub app is one host, and its address is the host URL the tracehub CLI asks
// for in `tracehub setup`. The CLI uploads, retracts and reads there with the hosted API's own routes; the platform
// signs it in (Alto's sign-in for files) and stamps who it is. Traces are kept in the file's SQLite and stored,
// redacted and built into documents by TraceHub's own code (upstream/, `pnpm tracehub:sync`).
//
// Who sees what is backend/access.ts's one decision, per repository: write access to it on GitHub, asked through Alto
// as the caller, on top of a role in this file. A viewer of the file reads; only its owner and editors upload, retract
// and link. Only who uploaded a session replaces or retracts it, as on the web. There is no GitHub App here: no
// pull requests, checks or translations.
//
// The file holds what its host gives one file's storage (the platform's storage-full past it). Its owner makes room:
// they see every repository with what its traces take, those they can't read on GitHub too, and delete any trace,
// whoever uploaded it (#remove).
import { DurableObject } from "cloudflare:workers";
import type { Agent } from "../upstream/src/protocol/session-ref";
import { AGENTS, parseSessionName } from "../upstream/src/protocol/session-ref";
import { parseTraceUpload } from "../upstream/src/protocol/trace";
import { isTraceId } from "../upstream/src/protocol/trailers";
import type { CommitTraces, TraceDocument, Uploader } from "../upstream/src/protocol/pages";
import { listKeys, type Bucket } from "../upstream/tracehub/src/storage/bucket";
import { repoScope, tracePrefix, type RepoScope } from "../upstream/tracehub/src/storage/keys";
import {
  OwnershipError,
  readTrace,
  readTraceDocument,
  retractTrace,
  RetractionError,
  putTrace,
} from "../upstream/tracehub/src/storage/traces";
import { gunzip, gzip } from "../shared/gzip";
import type { HiddenTrace, HostSummary, RepoSummary, TraceSummary } from "../shared/api";

import { type Github, mayAccess, NoGithub, refusal } from "./access";

/** Who the platform says is calling: an Alto user with a role in this file. */
type Caller = { user: string; roles: readonly string[]; via?: string; agent?: string };
/** The roles that change what the file holds: a viewer only reads. */
const WRITERS = ["owner", "editor"];
/** How long GitHub's answer on a person's access to a repository is kept: a lost write access stops working within it. */
const MAY_MS = 60_000;

interface Env {
  alto: {
    caller(): Partial<Caller> | undefined;
    profiles(): Promise<{ id: string; name?: string; image?: string }[]>;
    github?: Github;
  };
}

/** What one upload may be once unzipped: the hosted API's limit. The platform takes at most 1 MB a request. */
const MAX_TRACE_BYTES = 8 * 1024 * 1024;
/** Stored values are gzipped and kept in parts of this size: a SQLite value holds at most 2 MB. */
const PART = 1024 * 1024;
const SHA = /^[0-9a-f]{40}$/;
const TRACE_KEY = /^([^/]+)\/([^/]+)\/traces\/([0-9a-f]{16})\/([^/]+)$/;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
/** The hosted API's refusals are `{ error }`, which the CLI prints. */
const error = (status: number, message: string) => json({ error: message }, status);
/** What a write the file has no room for answers, the CLI's upload on a push above all. */
const FULL = "This TraceHub host is full. Its owner can delete old traces in TraceHub to make room: open this host, pick a repository and delete its traces there.";

type Row = Record<string, string | number | ArrayBuffer | null>;

export class Host extends DurableObject<Env> {
  #ready = false;

  #sql<T extends Row = Row>(query: string, ...params: unknown[]): T[] {
    return this.ctx.storage.sql.exec(query, ...params).toArray() as T[];
  }

  #setup() {
    if (this.#ready) return;
    this.#sql(`CREATE TABLE IF NOT EXISTS objects (key TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (key, part))`);
    // What the page lists, kept as sessions are stored: one row per session of a trace.
    this.#sql(
      `CREATE TABLE IF NOT EXISTS sessions (owner TEXT NOT NULL, repo TEXT NOT NULL, trace TEXT NOT NULL, name TEXT NOT NULL,
        agent TEXT NOT NULL, title TEXT, committed TEXT NOT NULL, uploaded TEXT NOT NULL, uploader TEXT NOT NULL,
        retracted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (owner, repo, trace, name))`,
    );
    this.#sql(`CREATE TABLE IF NOT EXISTS commits (owner TEXT NOT NULL, repo TEXT NOT NULL, sha TEXT NOT NULL, trace TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (owner, repo, sha, trace))`);
    this.#ready = true;
  }

  /** TraceHub's storage on this file's SQLite: what R2 is to the hosted Worker. */
  #bucket: Bucket = {
    put: async (key, value) => {
      const bytes = await gzip(value);
      (this.ctx.storage as unknown as { transactionSync(fn: () => void): void }).transactionSync(() => {
        this.#sql(`DELETE FROM objects WHERE key = ?`, key);
        for (let at = 0, part = 0; at < bytes.length || part === 0; at += PART, part++) this.#sql(`INSERT INTO objects (key, part, data) VALUES (?, ?, ?)`, key, part, bytes.subarray(at, at + PART));
        this.#index(key, value);
      });
    },
    get: async (key) => {
      const bytes = this.#stored(key);
      if (!bytes) return null;
      const text = (await gunzip(bytes)) ?? "";
      return { key, text: async () => text };
    },
    delete: async (key) => {
      this.#sql(`DELETE FROM objects WHERE key = ?`, key);
      // And from the page's list, as put adds it there (#index).
      const m = TRACE_KEY.exec(key);
      if (m) this.#sql(`DELETE FROM sessions WHERE owner = ? AND repo = ? AND trace = ? AND name = ?`, m[1], m[2], m[3], m[4]);
    },
    list: async ({ prefix }) => ({
      objects: this.#sql<{ key: string }>(`SELECT DISTINCT key FROM objects WHERE substr(key, 1, ?) = ? ORDER BY key`, prefix.length, prefix).map(({ key }) => ({ key })),
      truncated: false,
    }),
  };

  #stored(key: string): Uint8Array | undefined {
    const parts = this.#sql<{ data: ArrayBuffer }>(`SELECT data FROM objects WHERE key = ? ORDER BY part`, key);
    if (!parts.length) return undefined;
    const out = new Uint8Array(parts.reduce((n, p) => n + p.data.byteLength, 0));
    let at = 0;
    for (const p of parts) {
      out.set(new Uint8Array(p.data), at);
      at += p.data.byteLength;
    }
    return out;
  }

  /** Keeps the page's list in step with a stored session or its tombstone. */
  #index(key: string, value: string) {
    const m = TRACE_KEY.exec(key);
    if (!m) return;
    const [, owner, repo, trace, name] = m;
    const r = JSON.parse(value) as { agent: Agent; title?: string; committedAt: string; uploadedAt?: string; retractedAt?: string; uploader: Uploader };
    this.#sql(
      `INSERT OR REPLACE INTO sessions (owner, repo, trace, name, agent, title, committed, uploaded, uploader, retracted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      owner,
      repo,
      trace,
      name,
      r.agent,
      r.title ?? null,
      // In UTC, so its text sorts as its time does: git writes the committer's own offset.
      Number.isFinite(Date.parse(r.committedAt)) ? new Date(Date.parse(r.committedAt)).toISOString() : r.committedAt,
      r.retractedAt ?? r.uploadedAt ?? "",
      r.uploader.id,
      r.retractedAt ? 1 : 0,
    );
  }

  /** The file's title on Home, the picker and the Files app. */
  title(): string {
    return "TraceHub";
  }

  async fetch(request: Request): Promise<Response> {
    this.#setup();
    const caller = this.env.alto.caller();
    if (!caller?.user) return error(401, "Sign in to Alto with a role in this TraceHub host.");
    const roles = caller.roles ?? [];
    if (!roles.length) return error(403, "Only people with a role in this TraceHub host read or upload here.");
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      return (await this.#route(request, path, { ...caller, user: caller.user, roles })) ?? error(404, "not found");
    } catch (e) {
      if (e instanceof SyntaxError) return error(400, "body must be JSON");
      if (e instanceof URIError) return error(400, "the path has a % that encodes nothing");
      if (e instanceof NoGithub) return error(403, e.message);
      // A write that would grow the file past its storage quota: the platform refused it, and rolled it back.
      if ((e instanceof Error ? e.message : String(e)).startsWith("storage-full: ")) return error(507, FULL);
      throw e;
    }
  }

  async #route(request: Request, path: string, caller: Caller): Promise<Response | undefined> {
    const method = request.method.toUpperCase();
    const seg = path.split("/").slice(1).map(decodeURIComponent);

    // The hosted API's routes, for the CLI.
    if (seg[0] === "repos" && seg.length >= 4) {
      const scope = repoScope({ owner: seg[1]!, repo: seg[2]! });
      if (!scope) return error(400, "owner and repository must be GitHub names");
      if (method !== "GET" && !caller.roles.some((r) => WRITERS.includes(r)))
        return error(403, "You can only read this TraceHub host. Ask its owner for edit access to upload, retract or link traces.");
      if (!(await this.#may(scope, caller))) return error(403, refusal(scope));
      if (seg[3] === "traces" && seg[5] === "sessions" && seg.length === 7 && method === "PUT") return this.#upload(request, scope, seg[4]!, seg[6]!, caller);
      if (seg[3] === "traces" && seg.length === 5 && method === "DELETE") return this.#retract(scope, seg[4]!, caller);
      if (seg[3] === "commits" && seg[5] === "traces" && seg.length === 7 && method === "PUT") return this.#link(scope, seg[4]!, seg[6]!, caller);
      if (seg[3] === "pulls") return error(404, "This TraceHub host keeps no pull requests: it has no GitHub App. Traces and commits work.");
      return undefined;
    }
    // The pages' data: /t/<owner>/<repo>/<trace>.json and /c/<owner>/<repo>/<sha>.json.
    if ((seg[0] === "t" || seg[0] === "c" || seg[0] === "pr") && seg.length === 4 && method === "GET") {
      if (seg[0] === "pr") return error(404, "This TraceHub host keeps no pull requests: it has no GitHub App. Open a trace or a commit.");
      const scope = repoScope({ owner: seg[1]!, repo: seg[2]! });
      const id = seg[3]!.replace(/\.json$/, "").toLowerCase();
      if (!scope) return error(400, "owner and repository must be GitHub names");
      if (!(await this.#may(scope, caller))) return error(403, refusal(scope));
      if (seg[0] === "t") return this.#tracePage(scope, id);
      if (!SHA.test(id)) return error(400, "a commit is its 40-hex sha");
      return json({ version: 1, owner: scope.owner, repo: scope.repo, sha: id, traces: await this.#commitTraces(scope, id) } satisfies CommitTraces);
    }
    // The page's own reads, and its owner's deletes: for the person there, not for a CLI or an agent of theirs.
    if (seg[0] === "api" && (caller.via || caller.agent)) return error(403, "Only TraceHub's page comes in here.");
    if (seg[0] === "api" && method === "GET") return this.#api(seg.slice(1), caller);
    if (seg[0] === "api" && method === "DELETE") return this.#remove(request, seg.slice(1), caller);
    return undefined;
  }

  /**
   * The owner's delete, from the page: DELETE /api/repos/<owner>/<repo>/traces/<trace id>, or …/traces for each of
   * the repository's the page listed ({ traces: ids }; one uploaded since stays). Every session of it goes, whoever
   * uploaded it, with its commit links, and nothing is left in its place (a retraction leaves a tombstone): its room is
   * the file's again. Its uploader may upload it again. No GitHub access is asked: the owner deletes in a repository
   * they can't read on GitHub too.
   */
  async #remove(request: Request, seg: string[], caller: Caller): Promise<Response | undefined> {
    if (seg[0] !== "repos" || seg[3] !== "traces" || (seg.length !== 4 && seg.length !== 5)) return undefined;
    if (!caller.roles.includes("owner")) return error(403, "Only this TraceHub host's owner deletes traces. Who uploaded a trace retracts it with the tracehub CLI.");
    const scope = repoScope({ owner: seg[1]!, repo: seg[2]! });
    if (!scope) return error(400, "owner and repository must be GitHub names");
    const one = seg[4];
    if (one !== undefined && !isTraceId(one)) return error(400, "id must be a 16-hex trace id");
    const body = await request.text();
    // No body: a page from before it sent its list.
    const listed = body ? (JSON.parse(body) as { traces?: string[] } | null)?.traces : undefined;
    if (body && !Array.isArray(listed)) return error(400, "traces must be a list of trace ids");
    const kept = this.#sql<{ trace: string; retracted: number }>(`SELECT trace, MIN(retracted) AS retracted FROM sessions WHERE owner = ? AND repo = ? GROUP BY trace`, scope.owner, scope.repo);
    // A retracted trace isn't on the page's list: its tombstones go too.
    const ids = one !== undefined ? [one] : kept.filter((r) => !listed || r.retracted || listed.includes(r.trace)).map((r) => r.trace);
    let deleted = 0;
    for (const id of ids) {
      for (const key of await listKeys(this.#bucket, tracePrefix(scope, id))) {
        await this.#bucket.delete(key);
        deleted++;
      }
      this.#sql(`DELETE FROM commits WHERE owner = ? AND repo = ? AND trace = ?`, scope.owner, scope.repo, id);
    }
    if (!deleted && !body) return error(404, one ? `No trace ${one} of ${scope.owner}/${scope.repo} is kept here.` : `No traces of ${scope.owner}/${scope.repo} are kept here.`);
    return json({ deleted });
  }

  async #uploader(user: string): Promise<Uploader> {
    const me = (await this.env.alto.profiles().catch(() => [])).find((p) => p.id === user);
    // `login` names the person on GitHub on the hosted pages; here it is their Alto id, and the page shows their name.
    return { id: user, login: user, name: me?.name ?? "Someone" };
  }

  /** GitHub's answers, per person and repository, for MAY_MS: a page load asks once per repository, not per request. */
  #answers = new Map<string, { at: number; may: Promise<boolean> }>();

  /** Whether the caller may read and upload the repository's traces (backend/access.ts). */
  #may(scope: RepoScope, caller: Caller): Promise<boolean> {
    const key = `${caller.user} ${scope.owner}/${scope.repo}`;
    const now = Date.now();
    const kept = this.#answers.get(key);
    if (kept && now - kept.at < MAY_MS) return kept.may;
    for (const [k, a] of this.#answers) if (now - a.at >= MAY_MS) this.#answers.delete(k);
    const may = mayAccess(this.env.alto.github, scope);
    this.#answers.set(key, { at: now, may });
    // A refusal to ask (no GitHub, a sign-in to redo) isn't kept: the next request asks again.
    may.catch(() => this.#answers.get(key)?.may === may && this.#answers.delete(key));
    return may;
  }

  async #upload(request: Request, scope: RepoScope, traceId: string, name: string, caller: Caller): Promise<Response> {
    // When the upload began, before anything it waits on: a retraction after this refuses it (putTrace).
    const began = new Date();
    const ref = parseSessionName(name);
    if (!ref) return error(400, `session name must be <${AGENTS.join("|")}>-<id>.jsonl`);
    if (!isTraceId(traceId)) return error(400, "id must be a 16-hex trace id");
    const raw = new Uint8Array(await request.arrayBuffer());
    // The CLI gzips what it sends an app host, which takes 1 MB a request.
    const text = (request.headers.get("content-type") ?? "").startsWith("application/gzip") ? await gunzip(raw, MAX_TRACE_BYTES) : new TextDecoder().decode(raw);
    if (text === undefined || text.length > MAX_TRACE_BYTES) return error(413, `A trace can be at most ${MAX_TRACE_BYTES / 1024 / 1024} MB.`);
    const upload = parseTraceUpload(JSON.parse(text));
    if (!upload || upload.agent !== ref.agent) return error(400, "body must be a trace: agent, committedAt, turns, sourcemap, title? and model?");
    try {
      const stored = await putTrace(this.#bucket, scope, traceId, { ...ref, name }, upload, await this.#uploader(caller.user), began);
      return json({ name, traceId, ...stored });
    } catch (e) {
      if (e instanceof OwnershipError) return error(403, e.message);
      if (e instanceof RetractionError) return error(409, e.message);
      throw e;
    }
  }

  async #retract(scope: RepoScope, traceId: string, caller: Caller): Promise<Response> {
    if (!isTraceId(traceId)) return error(400, "id must be a 16-hex trace id");
    const retracted = await retractTrace(this.#bucket, scope, traceId, await this.#uploader(caller.user), new Date());
    if (retracted === undefined) return error(404, "You uploaded no session of this trace.");
    return json({ retracted });
  }

  /** Links a trace to a commit: who uploaded one of its sessions says which commit it is. */
  async #link(scope: RepoScope, sha: string, traceId: string, caller: Caller): Promise<Response> {
    if (!SHA.test(sha)) return error(400, "sha must be a 40-hex commit");
    if (!isTraceId(traceId)) return error(400, "id must be a 16-hex trace id");
    const mine = this.#sql(`SELECT 1 FROM sessions WHERE owner = ? AND repo = ? AND trace = ? AND uploader = ? LIMIT 1`, scope.owner, scope.repo, traceId, caller.user);
    if (!mine.length) return error(404, "You uploaded no session of this trace.");
    this.#sql(`INSERT OR IGNORE INTO commits (owner, repo, sha, trace, at) VALUES (?, ?, ?, ?, ?)`, scope.owner, scope.repo, sha, traceId, new Date().toISOString());
    return json({ sha, traceId, pulls: [] });
  }

  async #tracePage(scope: RepoScope, traceId: string): Promise<Response> {
    if (!isTraceId(traceId)) return error(400, "id must be a 16-hex trace id");
    const doc = await readTraceDocument(this.#bucket, scope, traceId);
    if (!doc) return error(404, `No trace has been uploaded under ${traceId} yet.`);
    if (!doc.sessions.length) return error(410, "Its author retracted this trace.");
    return json(doc satisfies TraceDocument);
  }

  async #commitTraces(scope: RepoScope, sha: string): Promise<TraceDocument[]> {
    const ids = this.#sql<{ trace: string }>(`SELECT trace FROM commits WHERE owner = ? AND repo = ? AND sha = ? ORDER BY at`, scope.owner, scope.repo, sha).map((r) => r.trace);
    const docs = await Promise.all(ids.map((id) => readTraceDocument(this.#bucket, scope, id)));
    return docs.filter((d): d is TraceDocument => !!d && d.sessions.length > 0);
  }

  async #api(seg: string[], caller: Caller): Promise<Response | undefined> {
    if (seg.length === 1 && seg[0] === "host") {
      const repos = this.#sql<{ owner: string; repo: string; traces: number; latest: string }>(
        // By instant (julianday reads offsets), as rows stored before times were kept in UTC may use the committer's
        // own; latest is the committed of the row with the latest instant.
        `SELECT owner, repo, traces, latest FROM (SELECT owner, repo, COUNT(DISTINCT trace) AS traces, committed AS latest, MAX(julianday(committed)) AS at
          FROM sessions WHERE retracted = 0 GROUP BY owner, repo) ORDER BY at DESC`,
      );
      const may = await Promise.all(repos.map((r) => this.#may(r, caller)));
      const people = (await this.env.alto.profiles().catch(() => [])).map(({ id, name, image }) => ({ id, name, image }));
      // What each repository's sessions take of the file, gzipped, tombstones too.
      const bytes = new Map(
        this.#sql<{ owner: string; repo: string; bytes: number }>(
          `SELECT s.owner, s.repo, SUM(length(o.data)) AS bytes FROM sessions s
            JOIN objects o ON o.key = s.owner || '/' || s.repo || '/traces/' || s.trace || '/' || s.name GROUP BY s.owner, s.repo`,
        ).map((r) => [`${r.owner}/${r.repo}`, r.bytes]),
      );
      // The owner sees every repository, those they can't read too, to make room in the file (#remove).
      const isOwner = caller.roles.includes("owner");
      const shown = repos.flatMap((r, i): RepoSummary[] => (may[i] || isOwner ? [{ ...r, bytes: bytes.get(`${r.owner}/${r.repo}`) ?? 0, readable: may[i] }] : []));
      return json({ repos: shown, people, isOwner } satisfies HostSummary);
    }
    const scope = seg.length >= 3 && seg[0] === "repos" ? repoScope({ owner: seg[1]!, repo: seg[2]! }) : undefined;
    if (!scope) return undefined;
    const may = await this.#may(scope, caller);
    // The owner lists a repository they can't read, to delete its traces: only each one's id, uploaders and date.
    if (seg.length === 4 && seg[3] === "traces" && (may || caller.roles.includes("owner"))) {
      const list = this.#traceList(scope);
      return json(may ? list : list.map(({ traceId, uploaders, committedAt }): HiddenTrace => ({ traceId, uploaders, committedAt })));
    }
    if (!may) return error(403, refusal(scope));
    if (seg.length === 5 && seg[3] === "traces" && isTraceId(seg[4]!)) {
      const names = this.#sql<{ name: string }>(`SELECT name FROM sessions WHERE owner = ? AND repo = ? AND trace = ? ORDER BY name`, scope.owner, scope.repo, seg[4]).map((r) => r.name);
      return json({ names });
    }
    if (seg.length === 7 && seg[3] === "traces" && seg[5] === "sessions" && isTraceId(seg[4]!)) {
      // One session as the pages show it, gzipped: the page's requests through Alto carry at most 1 MB.
      const record = await readTrace(this.#bucket, scope, seg[4]!, seg[6]!);
      if (!record) return error(404, "no such session");
      return new Response((await gzip(JSON.stringify(record))) as Uint8Array<ArrayBuffer>, { headers: { "content-type": "application/gzip", "cache-control": "no-store" } });
    }
    return undefined;
  }

  #commitsOf(scope: RepoScope, traceId: string): string[] {
    return this.#sql<{ sha: string }>(`SELECT sha FROM commits WHERE owner = ? AND repo = ? AND trace = ? ORDER BY at`, scope.owner, scope.repo, traceId).map((r) => r.sha);
  }

  /** A repository's traces, newest commit first, each with its sessions' agents, uploaders and titles. */
  #traceList(scope: RepoScope): TraceSummary[] {
    const rows = this.#sql<{ trace: string; agent: Agent; title: string | null; committed: string; uploader: string }>(
      `SELECT trace, agent, title, committed, uploader FROM sessions WHERE owner = ? AND repo = ? AND retracted = 0 ORDER BY julianday(committed) DESC`,
      scope.owner,
      scope.repo,
    );
    const byTrace = new Map<string, TraceSummary>();
    for (const r of rows) {
      let t = byTrace.get(r.trace);
      if (!t) byTrace.set(r.trace, (t = { traceId: r.trace, committedAt: r.committed, sessions: 0, agents: [], uploaders: [], commits: this.#commitsOf(scope, r.trace) }));
      t.sessions++;
      if (!t.title && r.title) t.title = r.title;
      if (!t.agents.includes(r.agent)) t.agents.push(r.agent);
      if (!t.uploaders.includes(r.uploader)) t.uploaders.push(r.uploader);
    }
    return [...byTrace.values()];
  }
}
