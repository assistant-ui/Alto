// Markdown's LiveWorker (alto.actors.Doc): one document, its text in the file's own storage, with a revision that goes
// up on every write. Its title is the first H1, as the page names the file.
//
//   The page (main.tsx): read() through liveWorker.call, and PUT /text?rev=<revision> with the text as the body; it
//     reads the text whole and writes it whole, over the revision it read: a write over an older one isn't kept, and
//     gets the text there is now, for the page to lay its typing over. `page` and `n`, the page's name and the number of
//     this save (alto-ui/saves), tell it with that text which save of its own the file took last. A page from before that
//     writes through liveWorker.call's write(text, rev), where the text's JSON has to fit the request too. So does Library's
//     upload while it fits, which a Markdown from before that takes; a longer one it sends as the page does.
//   Agents: the file's address + /mcp, which the manifest declares (alto.mcp) and the platform hands to onMcp()
//     (apps/shared/mcp.ts). `alto attach <link>`, then `alto markdown <tool>`.
//
//   Tools   read {}             anyone on the file: { text, rev }
//           write { text, rev } owner, editor: the whole text, only over the revision read answered (else a conflict:
//                               read again); answers the new revision
import { DurableObject } from "cloudflare:workers";
import { canWrite } from "@alto-os/sdk/statewire";
import { Saves } from "alto-ui/saves-host";
import { StatewireReject } from "statewire/host";
import { tool } from "statewire/mcp";
import { mcpTools, rolesOf } from "../../shared/mcp.ts";

/** The most a document holds, in UTF-8. As a body of its own (PUT /text) it always fits a request to the file, which is at most 1 MB; in JSON, quotes and line breaks take twice the room. */
const MAX_BYTES = 900 * 1024;

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

type Env = { alto: { identity: { roles: readonly string[] } } };

export class Doc extends DurableObject<Env> {
  #saves = new Saves((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());

  /** The text, and its revision: 0 until the first write, one more with each. For a page that names itself, also the number of its last save the file took. */
  read(page?: unknown): { text: string; rev: number; took?: number } {
    return { text: this.ctx.storage.kv.get<string>("text") ?? "", rev: this.ctx.storage.kv.get<number>("rev") ?? 0, ...(typeof page === "string" && { took: this.#saves.last(page) }) };
  }

  /**
   * Replaces the text (owner and editors), written over revision `base` (read's). Answers the new revision; when
   * someone else wrote since `base`, nothing changes, and it answers the text there is now and its revision. Without
   * `base` (an older page), the write wins as before. `page` and `n`: the page's name and the number of this save.
   */
  write(text: unknown, base: unknown, page?: unknown, n?: unknown): { rev: number; text?: string; took?: number } {
    const roles = this.env.alto.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("You can view this document but not edit it.");
    if (typeof text !== "string") throw new Error("A document is text.");
    if (base !== undefined && typeof base !== "number") throw new Error("Send the revision the text was written over.");
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Error(`A document holds at most ${MAX_BYTES / 1024} KB.`);
    const now = this.read(page);
    // A page from before revisions (an older build still open) sends none: its write wins, as it did then.
    if (base !== undefined && base !== now.rev) return now;
    const rev = now.rev + 1;
    this.ctx.storage.kv.put("text", text);
    this.ctx.storage.kv.put("rev", rev);
    this.#saves.took(page, n);
    return { rev };
  }

  /** PUT /text?rev=<revision>&page=<name>&n=<number>: write() with the text as the body, its bytes as they are kept. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/text") return refuse(404, "not-found", "A document has nothing there.");
    if (request.method !== "PUT") return refuse(405, "bad-method", "A document's text is sent with PUT.");
    if (!canWrite(this.env.alto.identity.roles)) return refuse(403, "forbidden", "You can view this document but not edit it.");
    const rev = Number(url.searchParams.get("rev") ?? NaN);
    if (!Number.isInteger(rev)) return refuse(400, "no-revision", "Send the revision the text was written over.");
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BYTES) return refuse(413, "too-big", `A document holds at most ${MAX_BYTES / 1024} KB.`);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return refuse(400, "not-text", "A document is text.");
    }
    return Response.json(this.write(text, rev, url.searchParams.get("page") ?? undefined, Number(url.searchParams.get("n") ?? NaN)));
  }

  /** The file's name: its first H1, as the page names it. */
  title(): string | undefined {
    // A line's first 500 characters only: the pattern backtracks quadratically on a long run of spaces.
    for (const line of (this.ctx.storage.kv.get<string>("text") ?? "").split("\n")) {
      const h1 = /^#[ \t]+(.+?)[ \t#]*$/m.exec(line.slice(0, 500));
      if (h1) return h1[1]!.trim() || undefined;
    }
  }

  #mcp?: (request: Request) => Promise<Response>;

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    this.#mcp ??= mcpTools(
      {
        name: "markdown",
        instructions: "One Markdown document. read gives its text and revision; write replaces the whole text over the revision you read.",
        tools: {
          read: tool({
            description: "The document's text and its revision (0 until the first write).",
            parameters: { type: "object", properties: {} },
            annotations: { readOnlyHint: true },
            execute: () => this.read(),
          }),
          write: tool({
            description: `Replaces the whole text, up to ${MAX_BYTES / 1024} KB. The call itself is at most 1 MB, and quotes and line breaks take twice the room in it. rev is the revision read answered: once the document has moved past it, the write is refused (conflict), so read again. Answers the new revision.`,
            parameters: { type: "object", properties: { text: { type: "string" }, rev: { type: "integer" } }, required: ["text", "rev"] },
            annotations: { destructiveHint: true },
            execute: ({ text, rev }, { caller }) => {
              if (!canWrite(rolesOf(caller))) throw new StatewireReject("Only the document's owner and editors change it.", { code: "forbidden" });
              const now = this.read().rev;
              if (rev !== now) throw new StatewireReject(`The document isn't at revision ${rev} any more: somebody has changed it since. Read it again, then write.`, { code: "conflict" });
              return this.write(text, rev);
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
