// PR Summaries' LiveWorker (alto.actors.Summaries): the person's summaries (newest first, at most MAX), each under a
// key of its own in the file's storage, and the GitHub token they pasted, if any (the fallback while Alto has no
// GitHub), sealed with the file's vault (apps/shared/google/vault.ts): never readable at rest, and only its owner reads it.
// The page writes each summary (it reads the PR and runs Claude); agents read them at the file's address + /mcp, which
// the manifest declares (alto.mcp) and the platform hands to onMcp() (apps/shared/mcp.ts):
//
//   Tools   list_summaries {}    anyone on the file: every summary, newest first, without its Markdown
//           get_summary { ref }  anyone on the file: one PR's summary, whole (owner/repo#123 or its link)
import { DurableObject } from "cloudflare:workers";
import { tool } from "statewire/mcp";
import { mcpTools } from "../../shared/mcp.ts";
import { Vault } from "../../shared/google/vault.ts";
import { parsePrRef } from "../vendor/src/github.ts";
import { sameRef, type Saved } from "../src/saved.ts";

const MAX = 100;
const ORDER = "order";
const TOKEN = "token";
const at = (key: string) => `summary:${key}`;

type Env = {
  alto: {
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
  #vault = Vault.kept(() => Vault.forApp(undefined, this.env.alto, this.env.alto.instance.name, "appos-prsummary-vault-v1" /* a salt from before the Alto rename: it stays */));

  #order(): string[] {
    return this.ctx.storage.kv.get<string[]>(ORDER) ?? [];
  }

  #writer() {
    const roles = this.env.alto.identity.roles;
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
    if (!this.env.alto.identity.roles.includes("owner")) throw new Error("Only the file's owner has its GitHub token.");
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
    if (!vault) throw new Error("This host can't keep a token sealed, so this app won't keep it.");
    this.ctx.storage.kv.put(TOKEN, await vault.seal(TOKEN, token));
  }

  /** The file's name. */
  title(): string {
    return "PR Summaries";
  }

  #mcp?: (request: Request) => Promise<Response>;

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    this.#mcp ??= mcpTools(
      {
        name: "prsummary",
        instructions: "One-page summaries of GitHub pull requests, written on this app's page. list_summaries lists them; get_summary reads one PR's, whole.",
        tools: {
          list_summaries: tool({
            description: "Every summary, newest first: ref (owner/repo#123), title, url, headSha (the commit it read) and at (when written, ms). get_summary has its Markdown.",
            parameters: { type: "object", properties: {} },
            annotations: { readOnlyHint: true },
            execute: () => ({ summaries: this.list().map(({ markdown: _, ...rest }) => rest) }),
          }),
          get_summary: tool({
            description: "One PR's summary: its ref, title, url, headSha, at, and markdown, the page as written. Refused when the PR has none yet.",
            parameters: { type: "object", properties: { ref: { type: "string", description: "owner/repo#123, or the PR's link." } }, required: ["ref"] },
            annotations: { readOnlyHint: true },
            execute: ({ ref }) => {
              const { owner, repo, pr } = parsePrRef(ref.trim());
              const found = this.list().find((s) => sameRef(s.ref, `${owner}/${repo}#${pr}`));
              if (!found) throw new Error(`No summary of ${owner}/${repo}#${pr} yet. Summarize it on this app's page first.`);
              return found;
            },
          }),
        },
      },
      this.env,
      this.ctx.storage.sql,
    );
    return this.#mcp(request);
  }
}
