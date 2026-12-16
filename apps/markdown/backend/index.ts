// Markdown's LiveWorker (appos.actors.Doc): one document, its text in the file's own storage. The page reads it whole
// and writes it whole (main.tsx); the last write wins. Its title is the first H1, as the page names the file.
import { DurableObject } from "cloudflare:workers";

/** The most a document holds: a request to the file is at most 1 MB, its JSON included. */
const MAX_BYTES = 900 * 1024;

type Env = { appos: { identity: { roles: readonly string[] } } };

export class Doc extends DurableObject<Env> {
  /** The text, and its revision: 0 until the first write, one more with each. */
  read(): { text: string; rev: number } {
    return { text: this.ctx.storage.kv.get<string>("text") ?? "", rev: this.ctx.storage.kv.get<number>("rev") ?? 0 };
  }

  /** Replaces the text (owner and editors). Answers the new revision. */
  write(text: unknown): { rev: number } {
    const roles = this.env.appos.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the document's owner and editors change it.");
    if (typeof text !== "string") throw new Error("A document is text.");
    if (new TextEncoder().encode(text).length > MAX_BYTES) throw new Error(`A document holds at most ${MAX_BYTES / 1024} KB.`);
    const rev = (this.ctx.storage.kv.get<number>("rev") ?? 0) + 1;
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
}
