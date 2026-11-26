// A repository on the server: the file's LiveWorker (backend/index.ts), through
// appOS's backend handle. Every read and write goes there and nothing is kept
// here, so the app, git clones and other people's tabs see one repository.
// Requests through appOS carry at most 1 MB, so larger files and bundles go
// up in parts. The same methods as a Repo on this device (git.ts).
import { CloudError, type LiveWorker } from "appos-client";
import { MovedError, type Author, type Changes, type Commit, type Entry, type FileChange } from "./git";

const PART = 900 * 1024;

export interface Refs {
  head: string;
  branches: Record<string, string>;
  name: string | null;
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

const uploadId = () => `u${crypto.randomUUID().replace(/-/g, "")}`;

export class ServerRepo {
  private refsNow?: Promise<Refs>;

  constructor(readonly worker: LiveWorker) {}

  private async res(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.worker.fetch(`api${path}`, init);
    if (res.ok || res.status === 404 || res.status === 204) return res;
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
  async deleteBranch(name: string) {
    await this.res(`/branch/${encodeURIComponent(name)}`, { method: "DELETE" });
    this.reset();
  }

  log(branch: string, depth = 300): Promise<Commit[]> {
    return this.json(`/log?branch=${encodeURIComponent(branch)}&depth=${depth}`);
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
    const res = await this.res(`/file?commit=${commit}&path=${encodeURIComponent(path)}`);
    return res.status === 404 ? undefined : new Uint8Array(await res.arrayBuffer());
  }
  async readBlob(oid: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.res(`/blob/${oid}`)).arrayBuffer());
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

  /** Uploads the changed files, then commits them on the head this tab saw (a branch that moved since: MovedError). */
  async commit({ branch, message, author, changes }: { branch: string; message: string; author: Author; changes: Changes }): Promise<string> {
    const expect = (await this.head(branch)) ?? null;
    const files: Record<string, string | null> = {};
    for (const [path, data] of changes) {
      files[path] = data === null ? null : data instanceof Uint8Array ? await this.blob(data) : data.oid;
    }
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
}
