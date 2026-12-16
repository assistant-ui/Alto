// Markdown's LiveWorker (appos.actors.Doc): one document, its text in the file's own storage, with a revision that goes
// up on every write. Its title is the first H1, as the page names the file.
//
//   The page (main.tsx): read() and write(text, rev) through liveWorker.call; it reads the text whole and writes it
//     whole, over the revision it read: a write over an older one isn't kept, and gets the text there is now, for the
//     page to lay its typing over.
//   Agents: the file's address + /mcp, which the manifest declares (appos.mcp) and the platform hands to onMcp()
//     (apps/shared/mcp.ts). `appos attach <link>`, then `appos markdown <tool>`.
//
//   Tools   read {}             anyone on the file: { text, rev }
//           write { text, rev } owner, editor: the whole text, only over the revision read answered (else a conflict:
//                               read again); answers the new revision
import { DurableObject } from "cloudflare:workers";
import { canWrite } from "@assistant-ui/appos/statewire";
import { StatewireReject } from "statewire/host";
import { tool } from "statewire/mcp";
import { mcpTools, rolesOf } from "../../shared/mcp.ts";

/** The most a document holds: a request to the file is at most 1 MB, its JSON included. */
const MAX_BYTES = 900 * 1024;

type Env = { appos: { identity: { roles: readonly string[] } } };

export class Doc extends DurableObject<Env> {
  /** The text, and its revision: 0 until the first write, one more with each. */
  read(): { text: string; rev: number } {
    return { text: this.ctx.storage.kv.get<string>("text") ?? "", rev: this.ctx.storage.kv.get<number>("rev") ?? 0 };
  }

  /**
   * Replaces the text (owner and editors), written over revision `base` (read's). Answers the new revision; when
   * someone else wrote since `base`, nothing changes, and it answers the text there is now and its revision. Without
   * `base` (an older page), the write wins as before.
   */
  write(text: unknown, base: unknown): { rev: number; text?: string } {
    const roles = this.env.appos.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the document's owner and editors change it.");
    if (typeof text !== "string") throw new Error("A document is text.");
    if (base !== undefined && typeof base !== "number") throw new Error("Send the revision the text was written over.");
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Error(`A document holds at most ${MAX_BYTES / 1024} KB.`);
    const now = this.read();
    // A page from before revisions (an older build still open) sends none: its write wins, as it did then.
    if (base !== undefined && base !== now.rev) return now;
    const rev = now.rev + 1;
    this.ctx.storage.kv.put("text", text);
    this.ctx.storage.kv.put("rev", rev);
    return { rev };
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
            description: `Replaces the whole text, up to ${MAX_BYTES / 1024} KB. rev is the revision read answered: once the document has moved past it, the write is refused (conflict), so read again. Answers the new revision.`,
            parameters: { type: "object", properties: { text: { type: "string" }, rev: { type: "integer" } }, required: ["text", "rev"] },
            annotations: { destructiveHint: true },
            execute: ({ text, rev }, { caller }) => {
              if (!canWrite(rolesOf(caller))) throw new StatewireReject("Only the document's owner and editors change it.", { code: "forbidden" });
              const now = this.read().rev;
              if (rev !== now) throw new StatewireReject(`The document is at revision ${now} now, not ${rev}: read it again, then write.`, { code: "conflict" });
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
