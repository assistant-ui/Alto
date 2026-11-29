// appos-statewire/server: a file's Statewire host, for its page and its agents, as the baseline app serves it
// (apps/baseline/backend/src/index.ts):
//
//   #host?: (request: Request) => Promise<Response>;
//   #serve(request) { return (this.#host ??= statewireFile(() => NotesHost(this), this.env))(request); }
//   onMcp(request) { return this.#serve(request); }    // agents: the file's address + /mcp
//   fetch(request) { return this.#serve(request); }    // the page: /sw, Statewire's stream and frames; else 404
//
// One host instance is the file. The page attaches to its state at /sw (cloudTransport, in appos-statewire/client),
// and agents reach its MCP server (statewire/mcp's useMcpServer, declared by the manifest's appos.mcp) at /mcp.
// What appOS adds to Statewire:
//   - every attach and MCP request is authorized as the user the platform verified (env.appos.passport), so
//     command handlers read `this.caller.auth` (AppOSAuth: the user and their roles on the file);
//   - an attach from a page is let in only from the shell's own origins (env.appos.origins); a CLI or an agent sends
//     no Origin.
//
// The file's data lives in the LiveWorker's own SQLite (ctx.storage.sql); the host's state is what the page shows,
// read from there when the host is built. Its MCP events (useMcpEvent) live there too, with
// mcpEventStore(ctx.storage.sql), so a cursor resumes after a restart or an upgrade. A command passes its caller,
// emit(payload, { by: this.caller }), and the MCP session whose request ran it doesn't hear it back.
import { statewire, type StatewireHost } from "statewire/host";
import type { StatewireMcp } from "statewire/mcp";

/** What command handlers see as `this.caller.auth`. */
export interface AppOSAuth {
  user: string;
  /** The caller's roles in this LiveWorker: ["owner"], ["editor"] or ["viewer"]. */
  roles: ("owner" | "editor" | "viewer")[];
}

/** The part of env.appos this package reads. A host's runtime older than RUNTIME_VERSION 13 has neither field. */
interface AppOSEnv {
  appos?: {
    origins?: readonly string[];
    passport?: { validate(request: Request): Promise<{ sub: string; scopes: string[] } | null> };
  };
}

const refused = () => new Response(null, { status: 403 });

/**
 * Statewire's two checks for an appOS LiveWorker, read from env.appos at each attach:
 *   - authorize: the user the platform verified (env.appos.passport), as { user, roles }; an attach with none (the
 *     open web) is refused with 403. Identity is read from httpHeaders only (statewire 0.28.3 split them: those are
 *     the request's own, what the supervisor set; clientHeaders are the client's first frame), so a client can never
 *     name a user.
 *   - allowedOrigins: an attach that carries an Origin must come from one of the shell's (env.appos.origins).
 */
export function appOSStatewireOptions(env: unknown): Pick<StatewireHost.Config, "authorize" | "allowedOrigins"> {
  const appos = () => (env as AppOSEnv | undefined)?.appos;
  return {
    authorize: async ({ httpHeaders }): Promise<AppOSAuth> => {
      const passport = appos()?.passport;
      if (passport) {
        let principal: { sub: string; scopes: string[] } | null;
        try {
          principal = await passport.validate(new Request("https://appos.invalid/", { headers: httpHeaders }));
        } catch {
          throw refused();
        }
        if (!principal) throw refused();
        return { user: principal.sub, roles: principal.scopes as AppOSAuth["roles"] };
      }
      // A host whose runtime predates env.appos.passport: the supervisor's headers, read the same way.
      const user = httpHeaders["x-appos-user"] ?? httpHeaders["X-Appos-User"];
      if (!user) throw refused();
      const roles = (httpHeaders["x-appos-roles"] ?? httpHeaders["X-Appos-Roles"] ?? "").split(",").filter(Boolean) as AppOSAuth["roles"];
      return { user, roles };
    },
    // A host that doesn't name its origins (an older runtime) gets the check it had before: the platform strips
    // cookies, so statewire's default let every attach through there.
    allowedOrigins: (origin) => {
      const origins = appos()?.origins;
      return origins === undefined || origins.includes(origin);
    },
  };
}

/** Where the file's one host instance is in the handler: a request goes on to its path under it. */
const AT = "/file/this";

/**
 * The file's Statewire host as one fetch handler: its state for the page at /sw/stream and /sw/frames (Statewire over
 * HTTP, cloudTransport), and its MCP server (useMcpServer) at /mcp, which is onMcp's request; any other path is 404.
 * Who calls is the person the platform verified (appOSStatewireOptions: `this.caller.auth` is AppOSAuth), and a page's
 * attach comes only from the shell's origins. Build it once per LiveWorker, on its first request (env.appos is ready
 * then).
 */
export function statewireFile(host: () => ReturnType<StatewireHost.Config["hosts"][string]>, env: unknown): (request: Request) => Promise<Response> {
  const handler = statewire({ hosts: { "/file": () => host() }, ...appOSStatewireOptions(env) });
  return async (request) => {
    const url = new URL(request.url);
    const sub = url.pathname === "/mcp" ? "/mcp" : url.pathname.startsWith("/sw/") ? url.pathname.slice("/sw".length) : undefined;
    if (sub === undefined) return Response.json({ error: "not-found", message: "Not found." }, { status: 404 });
    return handler(new Request(new URL(`${AT}${sub}${url.search}`, url), request));
  };
}

/** The part of a LiveWorker's SQLite (ctx.storage.sql) that mcpEventStore uses. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/**
 * The file's MCP events, kept in the LiveWorker's SQLite for useMcpServer's `eventStore`: a restart or an upgrade
 * keeps every cursor, and what an MCP session caused (`by`) still skips that session. Its epoch is made once, with
 * the tables.
 */
export function mcpEventStore(sql: Sql): StatewireMcp.EventStore {
  const all = (query: string, ...bindings: unknown[]) => sql.exec(query, ...bindings).toArray();
  all("CREATE TABLE IF NOT EXISTS mcp_events (seq INTEGER PRIMARY KEY, name TEXT NOT NULL, timestamp TEXT NOT NULL, data TEXT NOT NULL, by TEXT)");
  all("CREATE TABLE IF NOT EXISTS mcp_events_kept (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  all("INSERT OR IGNORE INTO mcp_events_kept (key, value) VALUES ('epoch', ?)", crypto.randomUUID());
  const epoch = String(all("SELECT value FROM mcp_events_kept WHERE key = 'epoch'")[0]!.value);
  return {
    epoch,
    load: () => ({
      events: all("SELECT seq, name, timestamp, data, by FROM mcp_events ORDER BY seq").map((r) => ({
        seq: Number(r.seq),
        name: String(r.name),
        timestamp: String(r.timestamp),
        data: JSON.parse(String(r.data)) as Record<string, unknown>,
        ...(r.by !== null && { by: JSON.parse(String(r.by)) as unknown }),
      })),
      pruned: Object.fromEntries(all("SELECT key, value FROM mcp_events_kept WHERE key LIKE 'pruned:%'").map((r) => [String(r.key).slice("pruned:".length), Number(r.value)])),
    }),
    save: (event) => {
      all("INSERT INTO mcp_events (seq, name, timestamp, data, by) VALUES (?, ?, ?, ?, ?)", event.seq, event.name, event.timestamp, JSON.stringify(event.data), event.by === undefined ? null : JSON.stringify(event.by));
    },
    prune: (name, seq) => {
      all("DELETE FROM mcp_events WHERE name = ? AND seq <= ?", name, seq);
      all("INSERT OR REPLACE INTO mcp_events_kept (key, value) VALUES (?, ?)", `pruned:${name}`, String(seq));
    },
  };
}
