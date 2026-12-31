// Riff's LiveWorker (alto.actors.Recording): one recording. Its state (transcript, map, agent runs) is kept as items:
// each transcript line by its index, each run by its id, and the rest ("head": the map and settings) as one text, each
// item cut into parts small enough for a request (a request to the file is at most 1 MB). The page saves only what
// changed since its last save (shared/file-state.ts): a new line, the run that moved, the map when it changed.
// A save may take several requests: its batches wait under its version and apply together with the last one, so a
// reader never sees half of one. A save is made from one revision of the recording and is refused once there is a newer
// one: another device or editor saved since, and its ops (whole items, line and run lists) would undo that save. The
// words the transcriber listens for are kept here too.
//
// Agents read a recording at the file's address + /mcp, which the manifest declares (alto.mcp) and the platform hands
// to onMcp() (apps/shared/mcp.ts). Its tools only read: a write would move the revision under an open page, whose next
// save is then refused and drops its unsaved lines.
//
//   Tools   get_map {}                  anyone on the file: the subjects file (SubjectsFileSchema, shared/protocol.ts)
//           get_transcript { from?, to? }
//                                       anyone on the file: transcript lines from..to-1, as many as fit in a page
import { DurableObject } from "cloudflare:workers";
import { tool } from "statewire/mcp";
import { mcpTools } from "../../shared/mcp.ts";
import type { SessionState } from "../shared/protocol.ts";
import { assemble, diff, type Op, toItems } from "../shared/file-state.ts";

/** The most text one part carries; the page cuts parts by bytes, well under this. */
const PART_CHARS = 800_000;
const MAX_BATCHES = 256;
const MAX_TERMS = 500;
/** The most bytes of parts one page() answers. */
const PAGE_BYTES = 700_000;
/** The most characters of lines one get_transcript answers, which an agent reads into its context. */
const TRANSCRIPT_CHARS = 80_000;

type Env = { alto: { identity: { roles: readonly string[] } } };

const isOp = (op: unknown): op is Op => {
  if (typeof op !== "object" || op === null) return false;
  const o = op as Record<string, unknown>;
  if (o.t === "put")
    return typeof o.key === "string" && o.key.length <= 200 && typeof o.text === "string" && o.text.length <= PART_CHARS && Number.isInteger(o.part) && Number.isInteger(o.parts) && (o.part as number) >= 0 && (o.part as number) < (o.parts as number);
  if (o.t === "lines") return Number.isInteger(o.n) && (o.n as number) >= 0;
  if (o.t === "runs") return Array.isArray(o.ids) && o.ids.length <= 1000 && o.ids.every((id) => typeof id === "string" && id.length <= 100);
  return false;
};

export class Recording extends DurableObject<Env> {
  #made = false;
  #sql(query: string, ...bindings: unknown[]) {
    if (!this.#made) {
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS items (key TEXT NOT NULL, part INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (key, part))`);
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS staged (version TEXT NOT NULL, b INTEGER NOT NULL, ops TEXT NOT NULL, PRIMARY KEY (version, b))`);
      this.#made = true;
    }
    return this.ctx.storage.sql.exec(query, ...bindings).toArray();
  }

  #upgraded = false;
  /**
   * A recording saved by the first build of this worker kept its state as one JSON text in parts (table "parts", kv
   * "current": { version, parts }). It becomes items before anything reads or saves: in one transaction, the items are
   * written and read back, and only when they match does the old state go. Until then it stays, every call tries again,
   * and a failure answers as an error, never as an empty recording.
   */
  #upgrade() {
    if (this.#upgraded) return;
    const current = this.ctx.storage.kv.get<{ version: string; parts: number }>("current");
    if (current) {
      const rows = this.ctx.storage.sql.exec(`SELECT text FROM parts WHERE version = ? ORDER BY i`, current.version).toArray();
      if (rows.length !== current.parts) throw new Error("This recording's saved parts are incomplete.");
      const next = toItems(JSON.parse(rows.map((r) => String(r.text)).join("")) as SessionState);
      try {
        this.ctx.storage.transactionSync(() => {
          this.#apply(diff(undefined, next));
          const written = this.#sql(`SELECT key, part, text FROM items ORDER BY key, part`).map((r) => [String(r.key), Number(r.part), String(r.text)] as [string, number, string]);
          const back = assemble(written, this.ctx.storage.kv.get<number>("lines") ?? 0, this.ctx.storage.kv.get<string[]>("runs") ?? []);
          if (back.items.size !== next.items.size || diff(back, next).length) throw new Error("This recording's items didn't read back as saved.");
          this.ctx.storage.sql.exec(`DROP TABLE parts`);
          this.ctx.storage.kv.delete("current");
        });
      } catch (e) {
        // The tables made inside a transaction that rolled back went with it: make them again next time.
        this.#made = false;
        throw e;
      }
    }
    this.#upgraded = true;
  }

  #apply(ops: Op[]) {
    const written = new Set<string>();
    for (const op of ops) {
      if (op.t === "put") {
        // An item's first part in a save replaces all it had.
        if (!written.has(op.key)) this.#sql(`DELETE FROM items WHERE key = ?`, op.key);
        written.add(op.key);
        this.#sql(`INSERT OR REPLACE INTO items (key, part, text) VALUES (?, ?, ?)`, op.key, op.part, op.text);
      } else if (op.t === "lines") {
        this.#sql(`DELETE FROM items WHERE key >= 'line:' AND key < 'line;' AND CAST(substr(key, 6) AS INTEGER) >= ?`, op.n);
        this.ctx.storage.kv.put("lines", op.n);
      } else {
        const keep = new Set(op.ids.map((id) => `run:${id}`));
        for (const row of this.#sql(`SELECT DISTINCT key FROM items WHERE key >= 'run:' AND key < 'run;'`)) if (!keep.has(String(row.key))) this.#sql(`DELETE FROM items WHERE key = ?`, row.key);
        this.ctx.storage.kv.put("runs", op.ids);
      }
    }
  }

  #writer() {
    const roles = this.env.alto.identity.roles;
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the recording's owner and editors change it.");
  }

  #rev = () => this.ctx.storage.kv.get<number>("rev") ?? 0;

  /** The revision (0: never saved) and the `version` of the save that made it, when known, how many transcript lines, which runs in order, and when the recording began. */
  read(): { rev: number; version?: string; lines: number; runs: string[]; createdAt?: number } {
    this.#upgrade();
    const createdAt = this.ctx.storage.kv.get<number>("createdAt");
    const rev = this.#rev();
    // A build from before `made` saves without it, so it may be of an older revision.
    const made = this.ctx.storage.kv.get<{ rev: number; version: string }>("made");
    return { rev, lines: this.ctx.storage.kv.get<number>("lines") ?? 0, runs: this.ctx.storage.kv.get<string[]>("runs") ?? [], ...(made?.rev === rev && { version: made.version }), ...(createdAt !== undefined && { createdAt }) };
  }

  /**
   * The parts after `after` ([key, part], or none: from the start), as many as fit in a page; null once a save newer
   * than revision `rev` (read() said it) changed them: read again.
   */
  page(rev: unknown, after: unknown): { parts: [string, number, string][]; more: boolean } | null {
    this.#upgrade();
    if (rev !== this.#rev()) return null;
    const [key, part] = Array.isArray(after) ? [String(after[0]), Number(after[1])] : ["", -1];
    const rows = this.#sql(`SELECT key, part, text FROM items WHERE key > ? OR (key = ? AND part > ?) ORDER BY key, part LIMIT 2000`, key, key, part);
    const parts: [string, number, string][] = [];
    let bytes = 0;
    for (const row of rows) {
      const text = String(row.text);
      bytes += text.length * 3;
      if (parts.length && bytes > PAGE_BYTES) return { parts, more: true };
      parts.push([String(row.key), Number(row.part), text]);
    }
    return { parts, more: rows.length === 2000 };
  }

  /**
   * Batch `b` of `n` of a save under the page's `version` (a new one per save), made from revision `base` (what read()
   * or the page's last save answered). The last batch applies them all at once and answers the new revision; the
   * batches before answer null. Any batch is refused, and nothing of the save applies, once the recording is past
   * `base`: the page reads it again. `createdAt`: when the recording began.
   */
  save(version: unknown, b: unknown, n: unknown, ops: unknown, createdAt: unknown, base: unknown): { rev: number } | null {
    this.#writer();
    this.#upgrade();
    if (typeof version !== "string" || version.length > 64 || !Number.isInteger(n) || !Number.isInteger(b) || (n as number) < 1 || (n as number) > MAX_BATCHES || (b as number) < 0 || (b as number) >= (n as number))
      throw new Error("Not a save of a recording.");
    if (!Array.isArray(ops) || !ops.every(isOp)) throw new Error("Not a save of a recording.");
    // The page's Web Lock keeps one tab of one browser saving, not another device or another editor.
    if (base !== this.#rev()) throw new Error("This recording changed since this page read it. Reload it to get the newer copy.");
    this.#sql(`INSERT OR REPLACE INTO staged (version, b, ops) VALUES (?, ?, ?)`, version, b, JSON.stringify(ops));
    if (b !== (n as number) - 1) return null;
    const batches = this.#sql(`SELECT ops FROM staged WHERE version = ? AND b < ? ORDER BY b`, version, n);
    if (batches.length !== n) throw new Error("A part of this recording's save is missing; save it again.");
    const rev = this.ctx.storage.transactionSync(() => {
      this.#apply(batches.flatMap((batch) => JSON.parse(String(batch.ops)) as Op[]));
      // Every other save on its way was made from the revision this one replaces, so it is refused: its batches go.
      this.#sql(`DELETE FROM staged`);
      const rev = this.#rev() + 1;
      this.ctx.storage.kv.put("rev", rev);
      this.ctx.storage.kv.put("made", { rev, version });
      if (this.ctx.storage.kv.get("createdAt") === undefined && typeof createdAt === "number") this.ctx.storage.kv.put("createdAt", createdAt);
      return rev;
    });
    return { rev };
  }

  /** The words the transcriber listens for in this recording; null when it has none of its own yet. */
  vocabulary(): string[] | null {
    return this.ctx.storage.kv.get<string[]>("vocabulary") ?? null;
  }

  setVocabulary(terms: unknown): void {
    this.#writer();
    if (!Array.isArray(terms) || terms.length > MAX_TERMS || !terms.every((t) => typeof t === "string" && t.length <= 200)) throw new Error("Not a word list.");
    this.ctx.storage.kv.put("vocabulary", terms);
  }

  /** An item's text, its parts joined; undefined when the recording has none. */
  #item(key: string): string | undefined {
    const rows = this.#sql(`SELECT text FROM items WHERE key = ? ORDER BY part`, key);
    return rows.length ? rows.map((r) => String(r.text)).join("") : undefined;
  }

  #mcp?: (request: Request) => Promise<Response>;

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    this.#mcp ??= mcpTools(
      {
        name: "riff",
        instructions: "One Riff recording: a conversation's transcript and its map of subjects. get_map reads the map; get_transcript reads the lines, a page at a time.",
        tools: {
          get_map: tool({
            description: "The map: subjects ({ id, title, summary, status, parentId? }) and the timeline of spans and points (at: seconds from the start), as Riff's subjects file holds them; with rev and lines, the transcript's length.",
            parameters: { type: "object", properties: {} },
            annotations: { readOnlyHint: true },
            execute: () => {
              const { rev, lines } = this.read();
              const head = this.#item("head");
              const subjects = head ? (JSON.parse(head) as Pick<SessionState, "subjectsText">).subjectsText : undefined;
              return { rev, lines, ...(subjects ? (JSON.parse(subjects) as object) : { subjects: [], timeline: [] }) };
            },
          }),
          get_transcript: tool({
            description: `Transcript lines from (0 first) up to, not including, to: each { id, start, end, speaker?, text }, in seconds from the start. A page holds what fits in about ${TRANSCRIPT_CHARS.toLocaleString("en-US")} characters; pass its next as from for the rest.`,
            parameters: { type: "object", properties: { from: { type: "integer", minimum: 0 }, to: { type: "integer", minimum: 0 } } },
            annotations: { readOnlyHint: true },
            execute: ({ from = 0, to }) => {
              const { lines: total } = this.read();
              const end = Math.min(to ?? total, total);
              const lines: unknown[] = [];
              let chars = 0;
              let i = from;
              for (; i < end; i++) {
                const text = this.#item(`line:${i}`);
                if (text === undefined) continue;
                chars += text.length;
                if (lines.length && chars > TRANSCRIPT_CHARS) break;
                lines.push(JSON.parse(text));
              }
              return { lines, total, ...(i < end && { next: i }) };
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
