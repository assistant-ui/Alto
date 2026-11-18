// Markdown documents for agents (the dev relay's documents API and MCP tools).
//
// A document is a live file of the Markdown app in the appOS cloud
// (docs/backend.md, "Live files"): its link /f/<id>#k=<key> opens it in any
// appOS, and every write shows at once in each open copy. The relay keeps the
// documents it knows (id + key) in ~/.appos/documents.json (mode 600), so it
// works with no appOS tab open. Writes take a baseRev: the cloud refuses one
// made against an older revision (409 with the current text), so an agent
// never overwrites edits it hasn't seen.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { FILE_ID_RE, FILE_KEY_HEADER, FILE_KEY_RE } from "../src/livefile/protocol.ts";

export const MARKDOWN_DID = "did:web:appos.assistant-ui.workers.dev:apps:markdown";
export const DEFAULT_CLOUD = "https://appos.assistant-ui.workers.dev";
export const DEFAULT_FILE = join(homedir(), ".appos", "documents.json");

interface Entry {
  id: string;
  key: string;
  addedAt: number;
}

export class DocError extends Error {
  readonly status: number;
  readonly body?: Record<string, unknown>;
  constructor(status: number, message: string, body?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** The first `# ` heading, as the Markdown app names the file. */
export function titleOf(markdown: string): string | undefined {
  return /^#[ \t]+(.+?)[ \t#]*$/m.exec(markdown)?.[1]?.trim() || undefined;
}

export function parseLink(link: string): { id: string; key: string } | undefined {
  const m = /\/f\/([A-Za-z0-9_-]{11})#k=([A-Za-z0-9_-]{22})$/.exec(link.trim());
  return m ? { id: m[1], key: m[2] } : undefined;
}

export function createDocuments({ file = DEFAULT_FILE, cloud = DEFAULT_CLOUD }: { file?: string; cloud?: string } = {}) {
  const base = cloud.replace(/\/+$/, "");

  const load = (): Entry[] => {
    if (!existsSync(file)) return [];
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { documents?: Entry[] };
      return (parsed.documents ?? []).filter((e) => FILE_ID_RE.test(e.id) && FILE_KEY_RE.test(e.key));
    } catch {
      return [];
    }
  };
  const save = (entries: Entry[]) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ documents: entries }, null, 2) + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
  };
  const remember = (id: string, key: string) => {
    const entries = load();
    if (!entries.some((e) => e.id === id)) save([...entries, { id, key, addedAt: Date.now() }]);
  };
  const entry = (id: unknown): Entry => {
    if (typeof id !== "string" || !id) throw new DocError(400, '"id" must be a document id');
    const e = load().find((x) => x.id === id);
    if (!e) throw new DocError(404, `No document ${id}. list_documents shows the ones agents can edit.`);
    return e;
  };
  const link = (e: { id: string; key: string }) => `${base}/f/${e.id}#k=${e.key}`;

  // The dashboard worker takes writes only with its own Origin (it guards
  // against other sites' pages); this is a server, so it names that origin.
  const cloudFetch = async (path: string, init: RequestInit & { key?: string } = {}) => {
    const headers: Record<string, string> = { origin: new URL(base).origin };
    if (init.body) headers["content-type"] = "application/json";
    if (init.key) headers[FILE_KEY_HEADER] = init.key;
    let res: Response;
    try {
      res = await fetch(`${base}/api/cloud/files${path}`, { ...init, headers });
    } catch (e) {
      throw new DocError(502, `Can't reach the appOS cloud at ${base}: ${e instanceof Error ? e.message : e}`);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, body };
  };
  const failed = (status: number, body: Record<string, unknown>, id?: string): never => {
    if (status === 404) throw new DocError(404, `Document ${id} is gone from the appOS cloud.`);
    throw new DocError(status >= 400 && status < 500 ? status : 502, String(body.message ?? `appOS cloud: ${status}`));
  };

  const read = async (id: unknown) => {
    const e = entry(id);
    const { status, body } = await cloudFetch(`/${e.id}`, { key: e.key });
    if (status !== 200) failed(status, body, e.id);
    const markdown = String(body.data ?? "");
    return { id: e.id, title: titleOf(markdown) ?? "Untitled", rev: body.rev as number, markdown, link: link(e) };
  };

  const write = async (id: unknown, markdown: unknown, baseRev?: unknown) => {
    const e = entry(id);
    if (typeof markdown !== "string") throw new DocError(400, '"markdown" must be a string');
    if (baseRev !== undefined && baseRev !== null && (typeof baseRev !== "number" || !Number.isInteger(baseRev))) {
      throw new DocError(400, '"baseRev" must be an integer');
    }
    const { status, body } = await cloudFetch(`/${e.id}`, {
      method: "PUT",
      key: e.key,
      body: JSON.stringify({ data: markdown, ...(typeof baseRev === "number" ? { baseRev } : {}) }),
    });
    if (status === 409) {
      throw new DocError(409, `Conflict: the document changed since rev ${baseRev}. Merge into the current markdown and retry with its rev.`, {
        conflict: true,
        rev: body.rev,
        markdown: body.data,
      });
    }
    if (status !== 200) failed(status, body, e.id);
    return { ok: true, id: e.id, rev: body.rev as number };
  };

  const create = async (title: unknown, markdown: unknown = "") => {
    if (typeof title !== "string" || !title.trim()) throw new DocError(400, '"title" must be a non-empty string');
    if (typeof markdown !== "string") throw new DocError(400, '"markdown" must be a string');
    const text = titleOf(markdown) ? markdown : `# ${title.trim()}\n\n${markdown}`.trimEnd() + "\n";
    const { status, body } = await cloudFetch("", { method: "POST", body: JSON.stringify({ app: MARKDOWN_DID, data: text }) });
    if (status !== 201) failed(status, body);
    const made = { id: String(body.id), key: String(body.key) };
    remember(made.id, made.key);
    return { id: made.id, title: titleOf(text)!, rev: 1, link: link(made) };
  };

  const add = async (raw: unknown) => {
    const parsed = typeof raw === "string" ? parseLink(raw) : undefined;
    if (!parsed) throw new DocError(400, '"link" must be a document link: …/f/<id>#k=<key>');
    const { status, body } = await cloudFetch(`/${parsed.id}`, { key: parsed.key });
    if (status !== 200) failed(status, body, parsed.id);
    remember(parsed.id, parsed.key);
    const markdown = String(body.data ?? "");
    return { id: parsed.id, title: titleOf(markdown) ?? "Untitled", rev: body.rev as number, link: link(parsed) };
  };

  const list = async () => {
    const documents = await Promise.all(
      load().map(async (e) => {
        try {
          const { title, rev, link } = await read(e.id);
          return { id: e.id, title, rev, link };
        } catch (err) {
          return { id: e.id, link: link(e), error: err instanceof Error ? err.message : String(err) };
        }
      }),
    );
    return { documents };
  };

  /** Runs a document tool by name with MCP-style arguments. */
  const call = (name: string, a: Record<string, unknown>): Promise<unknown> => {
    switch (name) {
      case "list_documents":
        return list();
      case "read_document":
        return read(a.id);
      case "write_document":
        return write(a.id, a.markdown, a.baseRev);
      case "create_document":
        return create(a.title, a.markdown ?? "");
      case "add_document":
        return add(a.link);
      default:
        return Promise.reject(new DocError(404, `Unknown tool ${name}`));
    }
  };

  return { list, read, write, create, add, call };
}

export type Documents = ReturnType<typeof createDocuments>;
