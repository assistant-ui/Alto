// A repository on the server: the file's LiveWorker (backend/index.ts), through
// Alto's backend handle. Every read and write goes there and nothing is kept
// here, so the app, git clones and other people's tabs see one repository.
// Requests through Alto carry at most 1 MB, so larger files and bundles go
// up in parts. The same methods as a Repo on this device (git.ts).
import { CloudError, type LiveWorker } from "@alto-os/sdk";
import { frameFiles, runs } from "../shared/batch";
import { MovedError, type Author, type Changes, type Entry } from "../shared/git";
import type { Activity, Commit, CommitInfo, FileChange, LanguageBytes, Log } from "../shared/history";
import { PromiseMemo } from "../shared/memo";
import { fromTable } from "alto-ui/from-table";

const PART = 900 * 1024;
/** Upload requests in flight at once. */
const UPLOADS_AT_ONCE = 4;

interface Refs {
  head: string;
  branches: Record<string, string>;
  name: string | null;
  description?: string;
  role: "owner" | "editor" | "viewer";
}

export interface GitToken {
  id: string;
  name: string;
  created: number;
  used: number | null;
  /** Only in the answer that made it. */
  token?: string;
}

/** Someone else's git tokens here, as the owner sees them. */
interface PersonsTokens {
  user: string;
  tokens: number;
  used: number | null;
}

const uploadId = () => `u${crypto.randomUUID().replace(/-/g, "")}`;

/** What the server has of a person's uncommitted changes (backend/drafts.ts DraftState). */
interface DraftThere {
  /** The last number of the person's own; 0 where nothing is left. What this device says it knows at its next call. */
  v: number;
  message: { text: string; v: number };
  files: { path: string; v: number; base?: string | null; size: number | null }[];
}
/** What a device changed since the server last had it. `was`: the version it was changed over; `oid`: the bytes' blob id. */
interface DraftSend {
  put: { path: string; was?: number; base?: string | null; data: Uint8Array | null; oid: string | null }[];
  drop: { path: string; was: number }[];
  message?: { text: string; was?: number };
  /** The name of the device's saves, and the number before the first one's (backend/drafts.ts DraftChange). */
  device: string;
  n: number;
}
/** What came of a save by now: what is there after its last answer, and which version each file of the change got in its own call. One that has another there was changed by another device in between. */
export interface DraftSaved {
  there?: DraftThere;
  got: Map<string, number>;
}
/** The most bytes of files in one call: Alto carries 1 MB in all. */
const DRAFT_CALL = 800 * 1024;

/** How often a commit is sent where the branch moves each time. */
const COMMIT_TRIES = 5;

export class ServerRepo {
  private refsNow?: Promise<Refs>;
  /** Answers about one commit, which never change. */
  private memo = new PromiseMemo();

  constructor(readonly worker: LiveWorker) {}

  /** The answer, or the server's refusal thrown; a 404 comes back only when `missing` asks for it (a file not there). */
  private async res(path: string, init: RequestInit = {}, missing = false): Promise<Response> {
    const res = await this.worker.fetch(`api${path}`, init);
    if (res.ok || (missing && res.status === 404)) return res;
    const err = (await res.json().catch(() => null)) as { error?: string; message?: string; branch?: string } | null;
    if (err?.error === "moved") throw new MovedError(err.branch ?? "The branch");
    throw new CloudError(err?.error ?? "error", err?.message ?? `The repository answered ${res.status}.`, res.status);
  }

  private async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    return (await (await this.res(path, init)).json()) as T;
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return this.json<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  }

  // --- What the person hasn't committed (backend/drafts.ts). `as`: whose they are, by the app's token: the server refuses when somebody else is signed in by now.

  private async draft(call: string, head: Record<string, unknown>, parts: Uint8Array[] = [], missing = false): Promise<Response> {
    const said = new TextEncoder().encode(JSON.stringify(head));
    const body = new Uint8Array(4 + said.length + parts.reduce((n, p) => n + p.byteLength, 0));
    new DataView(body.buffer).setUint32(0, said.length);
    body.set(said, 4);
    let at = 4 + said.length;
    for (const p of parts) (body.set(p, at), (at += p.byteLength));
    return this.res(`/draft/${call}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body }, missing);
  }
  async draftRead(as: string, known: number): Promise<DraftThere> {
    return (await this.draft("read", { as, known })).json() as Promise<DraftThere>;
  }
  /** One changed file's bytes and version; undefined where it is gone. */
  async draftFile(as: string, path: string): Promise<{ data: Uint8Array; v: number } | undefined> {
    const res = await this.draft("file", { as, path }, [], true);
    if (res.status === 404) return undefined;
    return { data: new Uint8Array(await res.arrayBuffer()), v: Number(res.headers.get("x-draft-v")) };
  }
  /** Saves a change, in as many calls as it takes: at most one for each file and two more. `saved` says how far it came. */
  async draftSave(as: string, known: number, { put, drop, message, device, n }: DraftSend, saved: DraftSaved): Promise<void> {
    let head: Record<string, unknown>[] = [];
    let parts: Uint8Array[] = [];
    let size = 0;
    const send = async (more: Partial<DraftSend> = {}) => {
      const there = (await (await this.draft("save", { as, known, device, n: ++n, put: head, ...more }, parts)).json()) as DraftThere;
      saved.there = there;
      known = there.v;
      const its = new Set(head.map((h) => h.path));
      for (const f of there.files) if (its.has(f.path)) saved.got.set(f.path, f.v);
      [head, parts, size] = [[], [], 0];
    };
    // First, so what comes has their room.
    if (drop.length) await send({ drop });
    for (const { data, oid, ...p } of put) {
      const big = !!data && data.byteLength > DRAFT_CALL;
      if (head.length && (big || size + (data?.byteLength ?? 0) > DRAFT_CALL || head.length >= 500)) await send();
      if (big) {
        // Under what it is: tried again, it goes on with the same upload.
        for (let i = 0; i * DRAFT_CALL < data.byteLength; i++) await this.draft("part", { as, known, id: oid, n: i }, [data.subarray(i * DRAFT_CALL, (i + 1) * DRAFT_CALL)]);
        head.push({ ...p, upload: oid });
        await send();
        continue;
      }
      head.push({ ...p, size: data && data.byteLength });
      if (data) (parts.push(data), (size += data.byteLength));
    }
    if (head.length || message) await send({ message });
  }

  /** Branches, the default one, the name and the caller's role, read once until something changes. */
  refs(fresh = false): Promise<Refs> {
    if (fresh || !this.refsNow) this.refsNow = this.json<Refs>("/refs").catch((e) => ((this.refsNow = undefined), Promise.reject(e)));
    return this.refsNow;
  }

  /** Another tab or a git push may have changed it. */
  reset() {
    this.refsNow = undefined;
  }

  async branches() {
    return Object.keys((await this.refs()).branches).sort();
  }
  async defaultBranch() {
    return (await this.refs()).head;
  }
  async head(branch: string): Promise<string | undefined> {
    return fromTable((await this.refs()).branches, branch);
  }
  /** The head as it is now. One that can't be read leaves what was read before. */
  async headNow(branch: string): Promise<string | undefined> {
    const refs = await this.json<Refs>("/refs");
    this.refsNow = Promise.resolve(refs);
    return fromTable(refs.branches, branch);
  }
  async setDefaultBranch(branch: string) {
    await this.post("/default", { branch });
    this.reset();
  }
  async createBranch(name: string, from: string) {
    await this.post("/branch", { name, from }).finally(() => this.reset());
  }
  /** Refused as "unmerged" when its commits are on no other branch or tag, unless they may go: all up to `tip`, its last one (a branch that moved since: MovedError). */
  async deleteBranch(name: string, tip?: string) {
    await this.res(`/branch/${encodeURIComponent(name)}${tip ? `?expect=${tip}` : ""}`, { method: "DELETE" }).finally(() => this.reset());
  }

  async log(branch: string, depth = 300, path?: string): Promise<Log> {
    const res = await this.res(`/log?branch=${encodeURIComponent(branch)}&depth=${depth}${path ? `&path=${encodeURIComponent(path)}` : ""}`);
    const log = (await res.json()) as Log;
    if (res.headers.has("x-history-cut")) log.cut = true;
    return log;
  }
  lastCommits(commit: string, dir = ""): Promise<Record<string, CommitInfo>> {
    return this.kept(`/last?commit=${commit}&dir=${encodeURIComponent(dir)}`);
  }
  activity(commit: string): Promise<Activity> {
    return this.kept(`/activity?commit=${commit}`);
  }
  languages(commit: string): Promise<LanguageBytes[]> {
    return this.kept(`/languages?commit=${commit}`);
  }
  async description(): Promise<string> {
    return (await this.refs()).description ?? "";
  }
  async setDescription(description: string): Promise<string> {
    const saved = await this.post<{ description: string }>("/description", { description });
    this.reset();
    return saved.description;
  }

  /** A GET whose answer depends only on a commit: asked once. */
  private kept<T>(path: string): Promise<T> {
    return this.memo.remember(path, () => this.json<T>(path));
  }
  readCommit(oid: string): Promise<Commit> {
    return this.json(`/commit/${oid}`);
  }
  changesIn(oid: string): Promise<FileChange[]> {
    return this.json(`/changes/${oid}`);
  }
  list(commit: string, dir = ""): Promise<Entry[]> {
    return this.json(`/tree?commit=${commit}&dir=${encodeURIComponent(dir)}`);
  }
  async read(commit: string, path: string): Promise<Uint8Array | undefined> {
    const res = await this.res(`/file?commit=${commit}&path=${encodeURIComponent(path)}`, {}, true);
    return res.status === 404 ? undefined : new Uint8Array(await res.arrayBuffer());
  }
  /** A blob of commit `commit`'s changes: the server gives only what a ref reaches. */
  async readBlob(oid: string, commit: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.res(`/blob/${oid}?commit=${commit}`)).arrayBuffer());
  }

  /** Sends bytes up in parts; then `finish` on the server: they are a file, a bundle, or what a commit past PART says. */
  private async upload<T>(data: Uint8Array, finish: "blob" | "bundle" | "commit"): Promise<T> {
    const id = uploadId();
    for (let at = 0, n = 0; at < data.byteLength || n === 0; at += PART, n++) {
      await this.res(`/upload/${id}/${n}`, { method: "POST", body: data.slice(at, at + PART) });
    }
    return this.json<T>(`/upload/${id}/${finish}`, { method: "POST" });
  }

  /** A file's bytes as a blob on the server: its id. */
  private async blob(data: Uint8Array): Promise<string> {
    if (data.byteLength <= PART) return (await this.json<{ oid: string }>("/blobs", { method: "POST", body: data as Uint8Array<ArrayBuffer> })).oid;
    return (await this.upload<{ oid: string }>(data, "blob")).oid;
  }

  /** Small files' bytes as blobs on the server, many to a request: their ids. */
  private async blobs(data: Uint8Array[]): Promise<string[]> {
    return (await this.json<{ oids: string[] }>("/blobs/batch", { method: "POST", body: frameFiles(data) as Uint8Array<ArrayBuffer> })).oids;
  }

  /**
   * Uploads the changed files, then commits them on `expect`, the head the page checked them against. Where the branch moved
   * since, `again` checks them against the head it has now and answers that, and they go on it; undefined: they don't (MovedError).
   */
  async commit({ branch, message, author, changes, expect, again }: { branch: string; message: string; author: Author; changes: Changes; expect: string | null; again: () => Promise<string | undefined> }): Promise<string> {
    // With no prototype: a file may be named __proto__.
    const files: Record<string, string | null> = Object.create(null);
    const small: { path: string; data: Uint8Array; byteLength: number }[] = [];
    for (const [path, data] of changes) {
      if (data === null || !(data instanceof Uint8Array)) files[path] = data?.oid ?? null;
      else if (data.byteLength + 4 > PART) files[path] = await this.blob(data);
      else small.push({ path, data, byteLength: data.byteLength });
    }
    // A few requests at a time.
    const queue = runs(small, PART);
    const send = async (): Promise<void> => {
      for (let run = queue.shift(); run; run = queue.shift()) {
        const oids = await this.blobs(run.map((f) => f.data));
        run.forEach((f, i) => (files[f.path] = oids[i]));
      }
    };
    await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, send));
    try {
      for (let on = expect, tries = 1; ; tries++) {
        try {
          const said = { branch, expect: on, message, author, changes: files, timezoneOffset: new Date().getTimezoneOffset() };
          const bytes = new TextEncoder().encode(JSON.stringify(said));
          return (await (bytes.byteLength > PART ? this.upload<{ oid: string }>(bytes, "commit") : this.post<{ oid: string }>("/commit", said))).oid;
        } catch (e) {
          const now = e instanceof MovedError && tries < COMMIT_TRIES ? await again() : undefined;
          if (!now) throw e;
          on = now;
        }
      }
    } finally {
      this.reset();
    }
  }

  async exportBundle(): Promise<Uint8Array | undefined> {
    const res = await this.res("/bundle");
    return res.status === 204 ? undefined : new Uint8Array(await res.arrayBuffer());
  }

  async importBundle(bytes: Uint8Array): Promise<void> {
    await this.upload(bytes, "bundle");
    this.reset();
  }

  async setName(name: string): Promise<void> {
    await this.post("/name", { name });
    this.reset();
  }

  tokens(): Promise<GitToken[]> {
    return this.json("/tokens");
  }
  createToken(name: string): Promise<GitToken & { token: string }> {
    return this.post("/tokens", { name });
  }
  async revokeToken(id: string): Promise<void> {
    await this.res(`/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  /** The owner's only. */
  peoplesTokens(): Promise<PersonsTokens[]> {
    return this.json("/tokens/people");
  }
  async revokeTokensOf(user: string): Promise<void> {
    await this.res(`/tokens/people/${encodeURIComponent(user)}`, { method: "DELETE" });
  }
}
