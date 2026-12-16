// A repository on the server: the file's LiveWorker (backend/index.ts), through
// appOS's backend handle. Every read and write goes there and nothing is kept
// here, so the app, git clones and other people's tabs see one repository.
// Requests through appOS carry at most 1 MB, so larger files and bundles go
// up in parts. The same methods as a Repo on this device (git.ts).
import { CloudError, type LiveWorker } from "@assistant-ui/appos";
import { frameFiles, runs } from "./batch";
import { MovedError, type Activity, type Author, type Changes, type Commit, type CommitInfo, type Entry, type FileChange, type LanguageBytes } from "./git";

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
export interface PersonsTokens {
  user: string;
  tokens: number;
  used: number | null;
}

const uploadId = () => `u${crypto.randomUUID().replace(/-/g, "")}`;

export class ServerRepo {
  private refsNow?: Promise<Refs>;
  /** Answers about one commit, which never change. */
  private memo = new Map<string, Promise<unknown>>();

  constructor(readonly worker: LiveWorker) {}

  /** The answer, or the server's refusal thrown; a 404 comes back only when `missing` asks for it (a file not there). */
  private async res(path: string, init: RequestInit = {}, missing = false): Promise<Response> {
    const res = await this.worker.fetch(`api${path}`, init);
    if (res.ok || (missing && res.status === 404)) return res;
    const err = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    if (err?.error === "moved") throw new MovedError(err.message ?? "");
    throw new CloudError(err?.error ?? "error", err?.message ?? `The repository answered ${res.status}.`);
  }

  private async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    return (await (await this.res(path, init)).json()) as T;
  }

  private post<T>(path: string, body: unknown): Promise<T> {
    return this.json<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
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
    return (await this.refs()).branches[branch];
  }
  async setDefaultBranch(branch: string) {
    await this.post("/default", { branch });
    this.reset();
  }
  async createBranch(name: string, from: string) {
    await this.post("/branch", { name, from });
    this.reset();
  }
  /** Refused as "unmerged" when its commits are on no other branch or tag, unless `force`. */
  async deleteBranch(name: string, force = false) {
    await this.res(`/branch/${encodeURIComponent(name)}${force ? "?force=1" : ""}`, { method: "DELETE" });
    this.reset();
  }

  log(branch: string, depth = 300, path?: string): Promise<Commit[]> {
    return this.json(`/log?branch=${encodeURIComponent(branch)}&depth=${depth}${path ? `&path=${encodeURIComponent(path)}` : ""}`);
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
    let got = this.memo.get(path) as Promise<T> | undefined;
    if (!got) {
      got = this.json<T>(path);
      got.catch(() => this.memo.delete(path));
      this.memo.set(path, got);
      if (this.memo.size > 64) this.memo.delete(this.memo.keys().next().value!);
    }
    return got;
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

  /** Sends bytes up in parts; then `finish` ("blob" or "bundle") on the server. */
  private async upload<T>(data: Uint8Array, finish: "blob" | "bundle"): Promise<T> {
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

  /** Uploads the changed files, then commits them on `expect`, the head the page checked them against (a branch that moved since: MovedError). */
  async commit({ branch, message, author, changes, expect }: { branch: string; message: string; author: Author; changes: Changes; expect: string | null }): Promise<string> {
    const files: Record<string, string | null> = {};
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
    const { oid } = await this.post<{ oid: string }>("/commit", { branch, expect, message, author, changes: files });
    this.reset();
    return oid;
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
