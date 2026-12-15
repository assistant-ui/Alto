// PR Summaries' LiveWorker (appos.actors.Summaries): the person's summaries (newest first, at most MAX), each under a
// key of its own in the file's storage, and the GitHub token they pasted, if any (the fallback while appOS has no
// GitHub), sealed with the file's vault (apps/shared/google/vault.ts): never readable at rest, and only its owner reads it.
import { DurableObject } from "cloudflare:workers";
import { Vault } from "../../shared/google/vault.ts";
import { sameRef, type Saved } from "../src/saved.ts";

const MAX = 100;
const ORDER = "order";
const TOKEN = "token";
const at = (key: string) => `summary:${key}`;

type Env = {
  appos: {
    identity: { roles: readonly string[] };
    instance: { name: string };
    sealKey?: () => Promise<string | undefined>;
  };
};

const isSaved = (s: unknown): s is Saved => {
  const v = s as Saved | null;
  return (
    typeof v === "object" && v !== null && typeof v.key === "string" && v.key.length <= 300 && typeof v.ref === "string" && typeof v.title === "string" &&
    typeof v.url === "string" && typeof v.headSha === "string" && typeof v.markdown === "string" && typeof v.at === "number" && (v.read === undefined || typeof v.read === "number")
  );
};

export class Summaries extends DurableObject<Env> {
  #vault = Vault.kept(() => Vault.forApp(undefined, this.env.appos, this.env.appos.instance.name, "appos-prsummary-vault-v1"));

  #order(): string[] {
    return this.ctx.storage.kv.get<string[]>(ORDER) ?? [];
  }

  #writer() {
    const roles = this.env.appos.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the file's owner and editors change its summaries.");
  }

  /** Every summary, newest first. */
  list(): Saved[] {
    return this.#order().flatMap((key) => this.ctx.storage.kv.get<Saved>(at(key)) ?? []);
  }

  /**
   * Keeps `entry` first, in place of the summaries of the same PR, unless one of them comes from a read that started
   * later than this one's (another window's), which stays; `replacing` (the one there when this run began) never is
   * newer. Answers the list as kept.
   */
  put(entry: unknown, replacing?: { key: string; at: number }): Saved[] {
    this.#writer();
    if (!isSaved(entry)) throw new Error("Not a summary.");
    const list = this.list();
    const read = entry.read ?? entry.at;
    const newer = (p: Saved) => sameRef(p.ref, entry.ref) && (p.read ?? p.at) > read && !(replacing && p.key === replacing.key && p.at === replacing.at);
    if (list.some(newer)) return list;
    const next = [entry, ...list.filter((p) => !sameRef(p.ref, entry.ref) && p.key !== entry.key)].slice(0, MAX);
    for (const p of list) if (!next.some((n) => n.key === p.key)) this.ctx.storage.kv.delete(at(p.key));
    this.ctx.storage.kv.put(at(entry.key), entry);
    this.ctx.storage.kv.put(ORDER, next.map((p) => p.key));
    return next;
  }

  /** Removes one summary. Answers the list as kept. */
  remove(key: unknown): Saved[] {
    this.#writer();
    if (typeof key !== "string") throw new Error("Name the summary by its key.");
    this.ctx.storage.kv.delete(at(key));
    this.ctx.storage.kv.put(ORDER, this.#order().filter((k) => k !== key));
    return this.list();
  }

  #owner() {
    if (!this.env.appos.identity.roles.includes("owner")) throw new Error("Only the file's owner has its GitHub token.");
  }

  /** The owner's pasted GitHub token, "" when none. */
  async token(): Promise<string> {
    this.#owner();
    const sealed = this.ctx.storage.kv.get<string>(TOKEN);
    if (!sealed) return "";
    return (await (await this.#vault())?.open(TOKEN, sealed)) ?? "";
  }

  /** Keeps the owner's GitHub token, sealed ("" forgets it). Refused on a host that can't seal it. */
  async setToken(token: unknown): Promise<void> {
    this.#owner();
    if (typeof token !== "string" || token.length > 1000) throw new Error("A GitHub token is a short string.");
    if (!token) return void this.ctx.storage.kv.delete(TOKEN);
    const vault = await this.#vault();
    if (!vault) throw new Error("This host can't keep a token sealed, so PR Summaries won't keep it.");
    this.ctx.storage.kv.put(TOKEN, await vault.seal(TOKEN, token));
  }

  /** The file's name. */
  title(): string {
    return "PR Summaries";
  }
}
