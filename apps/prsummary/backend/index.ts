// PR Summaries' LiveWorker (alto.actors.Summaries): the person's summaries (newest first, at most MAX), each under a
// key of its own in the file's storage. It keeps no GitHub token: the page reads GitHub through Alto.
// The page writes each summary (it reads the PR and runs Claude); agents read them at the file's address + /mcp, which
// the manifest declares (alto.mcp) and the platform hands to onMcp():
//
//   Tools   list_summaries {}    anyone on the file: every summary, newest first, without its Markdown
//           get_summary { ref }  anyone on the file: one PR's summary, whole (owner/repo#123 or its link)
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { tool } from "statewire/mcp";
import { mcpTools } from "../../shared/mcp.ts";
import { parsePrRef } from "../vendor/src/github.ts";
import { MAX, newer, sameRef, without, type Saved } from "../shared/saved.ts";

const ORDER = "order";
const TOKEN = "token";
const at = (key: string) => `summary:${key}`;

type Env = {
  alto: {
    identity: { roles: readonly string[] };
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
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A GitHub token pasted before Dec 29, 2026, when files kept one: gone as the file wakes. Remove this on Mar 1, 2027.
    ctx.storage.kv.delete(TOKEN);
  }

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
    if (list.some(newer(entry, replacing))) return list;
    const next = [entry, ...list.filter((p) => !sameRef(p.ref, entry.ref) && p.key !== entry.key)].slice(0, MAX);
    // Refused for room, it takes no other summary with it.
    this.ctx.storage.transactionSync(() => {
      for (const p of list) if (!next.some((n) => n.key === p.key)) this.ctx.storage.kv.delete(at(p.key));
      this.ctx.storage.kv.put(at(entry.key), entry);
      this.ctx.storage.kv.put(ORDER, next.map((p) => p.key));
    });
    return next;
  }

  /** Removes one summary, unless it was written again since the one `at`. Answers the list as kept. */
  remove(key: unknown, written?: number): Saved[] {
    this.#writer();
    if (typeof key !== "string") throw new Error("Name the summary by its key.");
    const next = without(this.list(), key, written);
    this.ctx.storage.kv.delete(at(key));
    this.ctx.storage.kv.put(ORDER, next.map((p) => p.key));
    return next;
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
