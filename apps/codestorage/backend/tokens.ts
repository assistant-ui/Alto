// Git access tokens and caller authentication for Forge's LiveWorker: tokens are
// stored as SHA-256 hashes, shown once, work only in the file that made them (a
// duplicate copies the rows, not the file id, so none work there), and are gone
// when revoked or when their person loses access (onAccess).
import { hexOf } from "../shared/hex";
import { error, json } from "./reply";
import type { Sql } from "./sqlfs";

type Role = "owner" | "editor" | "viewer";
export interface Caller {
  user?: string;
  roles: Role[];
  web?: true;
  /** "cli", "mcp" or "git": a token's call, not the person on the page. */
  via?: string;
  /** An agent of the person's, where the host names one. */
  agent?: string;
  /** The file, or the role, or the session it came through; a signed address. */
  from?: string;
  serving?: unknown;
  session?: unknown;
  signed?: unknown;
}
export interface Members {
  owner: string;
  members: string[];
  roles: Record<string, "editor" | "viewer">;
}

const TOKEN_PREFIX = "csg_";
export const CANT_PUSH = "You can fetch from this repository, not push to it.";

const sha256 = async (text: string) => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return hexOf(digest, 0, digest.byteLength);
};
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The password of an HTTP Basic credential (git sends the token there; any user name). */
function basicPassword(header: string | null): string | undefined {
  const m = /^Basic\s+(\S+)$/i.exec(header ?? "");
  if (!m) return undefined;
  try {
    const text = atob(m[1]);
    const i = text.indexOf(":");
    const pass = i < 0 ? text : text.slice(i + 1);
    // A token pasted as the user name with an empty password works too.
    return pass || (i < 0 ? undefined : text.slice(0, i)) || undefined;
  } catch {
    return undefined;
  }
}

export class Tokens {
  constructor(
    private readonly sql: Sql,
    private readonly file: () => string,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, user TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER, file TEXT)`);
    // `file`: the file that made the token. A duplicate copies every row, so a row is this file's only when its
    // file is; rows from before it (NULL) are refused everywhere, since a copy of one is the original's to the byte.
    try {
      sql.exec(`SELECT file FROM tokens LIMIT 0`);
    } catch {
      sql.exec(`ALTER TABLE tokens ADD COLUMN file TEXT`);
    }
  }

  #rows(query: string, ...bindings: unknown[]) {
    return this.sql.exec(query, ...bindings).toArray();
  }

  /** Who may use git here, and as whom: a signed-in caller as themselves, else a token's person while they still have a role. */
  async gitAccess(request: Request, write: boolean, caller: Caller | undefined, members: () => Promise<Members>): Promise<Response | { role: Role | undefined; user: string }> {
    let role: Role | undefined = caller?.user ? caller.roles[0] : undefined;
    let user = caller?.user ?? "";
    if (!caller?.user) {
      const token = basicPassword(request.headers.get("authorization"));
      const row = token?.startsWith(TOKEN_PREFIX) ? this.#rows(`SELECT id, user FROM tokens WHERE hash = ? AND file = ?`, await sha256(token), this.file())[0] : undefined;
      if (!row) {
        return new Response("Sign in with a git access token from Forge (Clone → Git access tokens) as the password.\n", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="Forge", charset="UTF-8"', "content-type": "text/plain" },
        });
      }
      const m = await members();
      user = row.user as string;
      role = user === m.owner ? "owner" : m.roles[user];
      if (!role) return new Response("This token's person no longer has access to this repository.\n", { status: 403 });
      this.#rows(`UPDATE tokens SET used = ? WHERE id = ?`, Date.now(), row.id);
    }
    if (write && role !== "owner" && role !== "editor") return new Response(`${CANT_PUSH}\n`, { status: 403 });
    return { role, user };
  }

  /** Someone lost access (removed, or left): their tokens go now, so adding them back later revives none. */
  onAccess(event: { type: string; user: string }): void {
    if (event.type === "revoked" || event.type === "left") this.#rows(`DELETE FROM tokens WHERE user = ?`, event.user);
  }

  /** The owner's view of everyone else's git tokens here: GET each person's count and last use, DELETE /<user> revokes all of theirs. */
  peoplesTokens(request: Request, user: string | undefined, caller: Caller & { user: string }): Response {
    if (!caller.roles.includes("owner")) return error(403, "forbidden", "Only the owner sees everyone's tokens.");
    if (request.method === "GET" && !user) {
      const rows = this.#rows(`SELECT user, COUNT(*) AS n, MAX(used) AS used FROM tokens WHERE file = ? AND user != ? GROUP BY user ORDER BY user`, this.file(), caller.user);
      return json(rows.map((r) => ({ user: r.user, tokens: r.n, used: r.used ?? null })));
    }
    if (request.method === "DELETE" && user) {
      this.#rows(`DELETE FROM tokens WHERE user = ? AND file = ?`, user, this.file());
      return json({ ok: true });
    }
    return error(405, "method", "Not allowed.");
  }

  /** The caller's own git tokens here: GET lists them, POST { name } makes one (shown once), DELETE /<id> revokes one. */
  async tokens(request: Request, id: string | undefined, user: string): Promise<Response> {
    if (request.method === "GET" && !id) {
      return json(this.#rows(`SELECT id, name, created, used FROM tokens WHERE user = ? AND file = ? ORDER BY created DESC`, user, this.file()).map((r) => ({ id: r.id, name: r.name, created: r.created, used: r.used ?? null })));
    }
    if (request.method === "POST" && !id) {
      const { name } = (await request.json().catch(() => ({}))) as { name?: unknown };
      if (Number(this.#rows(`SELECT COUNT(*) AS n FROM tokens WHERE user = ? AND file = ?`, user, this.file())[0]?.n ?? 0) >= 20) return error(429, "too-many", "At most 20 tokens each. Revoke one first.");
      const token = TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));
      const row = { id: b64url(crypto.getRandomValues(new Uint8Array(9))), name: typeof name === "string" && name.trim() ? name.trim().slice(0, 60) : "git", created: Date.now() };
      this.#rows(`INSERT INTO tokens (id, hash, user, name, created, file) VALUES (?, ?, ?, ?, ?, ?)`, row.id, await sha256(token), user, row.name, row.created, this.file());
      return json({ ...row, used: null, token }, 201);
    }
    if (request.method === "DELETE" && id) {
      this.#rows(`DELETE FROM tokens WHERE id = ? AND user = ?`, id, user);
      return json({ ok: true });
    }
    return error(405, "method", "Not allowed.");
  }
}
