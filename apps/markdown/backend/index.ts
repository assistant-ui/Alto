// Markdown's LiveWorker (alto.actors.Doc): one document, its text in the file's own storage, with a revision that goes
// up on every write. Its title is the first nonempty H1, as the page names the file.
//
//   The page: read() through liveWorker.call, and PUT /text?rev=<revision> with the text as the body; it
//     reads the text whole and writes it whole, over the revision it read: a write over an older one isn't kept, and
//     gets the text there is now, for the page to lay its typing over. `page` and `n`, the page's name and the number of
//     this save (alto-ui/saves), tell it with that text which save of its own the file took last. A page from before that
//     writes through liveWorker.call's write(text, rev), where the text's JSON has to fit the request too. So does Library's
//     upload while it fits, which a Markdown from before that takes; a longer one it sends as the page does.
//     /sw is the file's state ({ rev }) over Statewire: it moves with every write, and the page then reads the text again.
//   Agents: the file's address + /mcp, which the manifest declares (alto.mcp) and the platform hands to onMcp().
//     `alto attach <link>`, then `alto markdown <tool>`.
//
//   Tools   read {}             anyone on the file: { text, rev }
//           write { text, rev } owner, editor: the whole text, only over the revision read answered (else a conflict:
//                               read again); answers the new revision
//           edit { old_text, new_text } owner, editor: one piece of the text as it is now
import { DurableObject } from "cloudflare:workers";
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile } from "@alto-os/sdk/statewire";
import { Saves } from "alto-ui/saves-host";
import { useEffect } from "react";
import { StatewireReject, useStatewireCommands, useStatewireState } from "statewire/host";
import { tool, useMcpServer } from "statewire/mcp";
import { rolesOf } from "../../shared/mcp.ts";
import { PieceEdits, PIECES } from "../../shared/piece-edits.ts";
import { titleOf } from "../shared/title.ts";

/** The most a document holds, in UTF-8. As a body of its own (PUT /text) it always fits a request to the file, which is at most 1 MB; in JSON, quotes and line breaks take twice the room. */
const MAX_BYTES = 900 * 1024;

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

/** The file's Statewire host: its revision for the page, and its MCP server. */
const DocHost = resource(({ rev, heard, server }: { rev: () => number; heard: (listener: (rev: number) => void) => () => void; server: Parameters<typeof useMcpServer>[0] }) => {
  const [state] = useStatewireState(() => ({ rev: rev() }));
  useEffect(() => heard((now) => void (state.rev = now)), [state]);
  return { state, commands: useStatewireCommands({}), mcp: useMcpServer(server) };
});

type Env = { alto: { identity: { roles: readonly string[] } } };

export class Doc extends DurableObject<Env> {
  #edits = new PieceEdits((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #saves = new Saves((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());

  /** The text, and its revision: 0 until the first write, one more with each. For a page that names itself, also the number of its last save the file took, and that it is `live`: /sw is here. */
  read(page?: unknown): { text: string; rev: number; took?: number; live?: true } {
    return { text: this.ctx.storage.kv.get<string>("text") ?? "", rev: this.ctx.storage.kv.get<number>("rev") ?? 0, ...(typeof page === "string" && { took: this.#saves.last(page), live: true as const }) };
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
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put("text", text);
      this.ctx.storage.kv.put("rev", rev);
      this.#saves.took(page, n);
    });
    this.#wrote?.(rev);
    return { rev };
  }

  /** PUT /text?rev=<revision>&page=<name>&n=<number>: write() with the text as the body, its bytes as they are kept. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/sw/")) return this.#serve(request);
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

  /** The file's name: its first nonempty H1, as the page names it. */
  title(): string | undefined {
    return titleOf(this.ctx.storage.kv.get<string>("text") ?? "");
  }

  /** Tells the Statewire host of a write, once it is built. */
  #wrote?: (rev: number) => void;
  #host?: (request: Request) => Promise<Response>;

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  #serve(request: Request): Promise<Response> {
    this.#host ??= statewireFile(
      () =>
        DocHost({
          rev: () => this.read().rev,
          heard: (listener) => ((this.#wrote = listener), () => void (this.#wrote = undefined)),
          server: {
            name: "markdown",
            instructions: "One Markdown document. read gives its text and revision; write replaces the whole text over the revision you read, and edit changes one piece of it.",
            tools: {
              read: tool({
                description: "The document's text and its revision (0 until the first write).",
                parameters: { type: "object", properties: {} },
                annotations: { readOnlyHint: true },
                execute: () => this.read(),
              }),
              write: tool({
                description: `Replaces the whole text, up to ${MAX_BYTES / 1024} KB. The call itself is at most 1 MB, and quotes and line breaks take twice the room in it. rev is the revision read answered: once the document has moved past it, the write is refused (conflict), so read again. Answers the new revision.`,
                parameters: { type: "object", properties: { text: { type: "string" }, rev: { type: "integer" } }, required: ["text", "rev"], additionalProperties: false },
                annotations: { destructiveHint: true },
                execute: ({ text, rev }, { caller }) => {
                  if (!canWrite(rolesOf(caller))) throw new StatewireReject("Only the document's owner and editors change it.", { code: "forbidden" });
                  const now = this.read().rev;
                  if (rev !== now) throw new StatewireReject(`The document isn't at revision ${rev} any more: somebody has changed it since. Read it again, then write.`, { code: "conflict" });
                  return this.write(text, rev);
                },
              }),
              edit: tool({
                description: "Replaces one piece of the document's text as it is now: `old_text`, which is in it exactly once, becomes `new_text`. For a small change, in place of writing the whole of it again; it takes no rev, and answers none: read has the one for a write after it. The same edit sent again right after isn't made twice, and answers `already`.",
                parameters: { type: "object", properties: PIECES, required: ["old_text", "new_text"], additionalProperties: false },
                annotations: { idempotentHint: true },
                execute: (pieces, { caller }) => {
                  if (!canWrite(rolesOf(caller))) throw new StatewireReject("Only the document's owner and editors change it.", { code: "forbidden" });
                  const { text, rev } = this.read();
                  // Not its title: an edit of that would then look like another one when it is sent again.
                  return this.#edits.edit({ name: "the document", text, version: String(rev) }, pieces, caller, async (next) => String(this.write(next, rev).rev));
                },
              }),
            },
          },
        }),
      this.env,
      this.ctx.storage.sql,
    );
    return this.#host(request);
  }
}
