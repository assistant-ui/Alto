// @assistant-ui/appos/statewire: Statewire for appOS apps (statewire 0.38, an optional peer dependency).
//
// The backend's half, statewireFile: a file's Statewire host, for its page and its agents, as the baseline app serves
// it (apps/baseline/backend/src/index.ts):
//
//   #host?: (request: Request) => Promise<Response>;
//   #serve(request) { return (this.#host ??= statewireFile(() => NotesHost(this), this.env, this.ctx.storage.sql))(request); }
//   onMcp(request) { return this.#serve(request); }    // agents: the file's address + /mcp
//   fetch(request) { return this.#serve(request); }    // the page: /sw, Statewire's stream and frames; else 404
//
// One host instance is the file. The page attaches to its state at /sw (cloudTransport, below),
// and agents reach its MCP server (statewire/mcp's useMcpServer, declared by the manifest's appos.mcp) at /mcp.
// What appOS adds to Statewire:
//   - every attach and MCP request is authorized as the user the platform verified (env.appos.passport), so
//     command handlers read `this.caller.auth` (the user's id) and `this.caller.claims` (AppOSClaims: their roles on
//     the file);
//   - an attach from a page is let in only from appOS's pages (env.appos.origins: the shell's, and the app's own page
//     on its direct call); a CLI or an agent sends no Origin.
//
// The file's data lives in the LiveWorker's own SQLite (ctx.storage.sql); the host's state is what the page shows,
// read from there when the host is built. Its MCP events (useMcpEvent) live there too: fileEvents(ctx.storage.sql), made
// in the constructor, keeps them, so a cursor resumes after a restart or an upgrade, and every change raises its event
// through it, so one made while the host isn't built yet is kept too. A command passes its caller,
// events.emit(name, payload, this.caller), and the MCP session whose request ran it doesn't hear it back.
//
// The page's half, cloudTransport: a Statewire transport to an appOS LiveWorker.
//
//   const board = await appos.liveWorkers.open(id);
//   const { state, commands } = useStatewire({ transport: cloudTransport(board) });
//
// The transport is StatewireHttp (SSE + POST frames) on the LiveWorker's /sw
// path, sent through the LiveWorker (LiveWorker.fetch, on backend.fetch): the backend has no
// URL, so nothing here goes through the page's fetch. The shell adds the app
// token and this build's version to every request, /frames included, and
// refreshes the token itself. Version negotiation between client and host
// is Statewire's own (Statewire-Version and Statewire-Protocol headers), on
// top of the cloud's upgrade rules.
//
// It keeps a page's commands through a stream refused for a moment (Statewire's refusalGraceMs): a 403 or 410 within
// REFUSAL_GRACE_MS of the first in a row, Statewire attaches again and sends the commands it still holds under their
// own numbers, which the file's host remembers (fileClients), so none is lost and none runs twice. A 410 is the file's
// host closing for a restart; a 403 is often a token that was being refreshed. Refused past that, the stream stops,
// and the page reports why to appOS (stream-stopped: the reason and status only).
import { type Statewire } from "statewire";
import { credential, serveHost, type StatewireHost } from "statewire/host";
import { StatewireHttp } from "statewire/http";
import type { StatewireMcp } from "statewire/mcp";
import { appos, type LiveWorker } from "./index.ts";

/** What command handlers see as `this.caller.claims`; `this.caller.auth` is the user's id. */
export interface AppOSClaims {
  /** The caller's roles in this LiveWorker: ["owner"], ["editor"] or ["viewer"]. */
  roles: ("owner" | "editor" | "viewer")[];
}

/**
 * Whether a caller may change the file: its owner or an editor. Takes a command's context, or the roles an HTTP
 * request carries (x-appos-roles).
 */
export const canWrite = (who: StatewireHost.Ctx | readonly string[]): boolean => {
  const roles: readonly string[] = Array.isArray(who) ? who : ((who as StatewireHost.Ctx).caller.claims as AppOSClaims).roles;
  return roles.includes("owner") || roles.includes("editor");
};

/**
 * The part of env.appos this package reads. Every host's runtime has passport (appOS's platform module, which the cloud
 * and nomOS's host both load), and origins, the origins whose pages reach the file: the shell's (both hosts pass them),
 * and on the cloud the app's own page while its direct call is handled.
 */
interface AppOSEnv {
  appos?: {
    origins?: readonly string[];
    passport?: { validate(request: Request): Promise<{ sub: string; scopes: string[] } | null> };
  };
}

const refused = () => new Response(null, { status: 403 });

/**
 * Statewire's two checks for an appOS LiveWorker, read from env.appos at each attach:
 *   - authorize: the user the platform verified (env.appos.passport): their id is the identity, their roles the claims
 *     (AppOSClaims); an attach with none (the
 *     open web) is refused with 403. Identity is read from httpHeaders only (statewire 0.28.3 split them: those are
 *     the request's own, what the supervisor set; clientHeaders are the client's first frame), so a client can never
 *     name a user.
 *   - allowedOrigins: an attach that carries an Origin must come from one of env.appos.origins; with no
 *     list, none is let in (a CLI or an agent sends no Origin, so it isn't asked).
 */
function appOSStatewireOptions(env: unknown): Pick<StatewireHost.ServeOptions, "authorize" | "allowedOrigins"> {
  const appos = () => (env as AppOSEnv | undefined)?.appos;
  return {
    authorize: async ({ httpHeaders }) => {
      // No passport, no attach: identity comes only from the platform's check, never from headers read here.
      const passport = appos()?.passport;
      if (!passport) throw refused();
      let principal: { sub: string; scopes: string[] } | null;
      try {
        principal = await passport.validate(new Request("https://appos.invalid/", { headers: httpHeaders }));
      } catch {
        throw refused();
      }
      if (!principal) throw refused();
      return credential(principal.sub, { claims: { roles: principal.scopes as AppOSClaims["roles"] } satisfies AppOSClaims });
    },
    allowedOrigins: (origin) => appos()?.origins?.includes(origin) ?? false,
  };
}

/**
 * The file's Statewire host as one fetch handler: its state for the page at /sw/stream and /sw/frames (Statewire over
 * HTTP, cloudTransport), and its MCP server (useMcpServer) at /mcp, which is onMcp's request; any other path is 404.
 * Who calls is the person the platform verified (appOSStatewireOptions: `this.caller.auth` is their id, `this.caller.claims` AppOSClaims), and a page's
 * attach comes only from env.appos.origins. A command a page sends again after a restart never runs twice (fileClients,
 * in `sql`, the LiveWorker's SQLite). Build it once per LiveWorker, on its first request (env.appos is ready then).
 * The LiveWorker is the one instance, so the host is served alone (statewire's serveHost), with no router.
 */
export function statewireFile(host: () => Parameters<typeof serveHost>[0], env: unknown, sql: Sql): (request: Request) => Promise<Response> {
  // waitForEvents: every app's MCP server with events lists statewire's wait_for_events.
  const handler = serveHost(host(), { clients: fileClients(sql), clientIdleMs: CLIENT_IDLE_MS, mcp: { waitForEvents: true }, ...appOSStatewireOptions(env) });
  return async (request) => {
    const url = new URL(request.url);
    const sub = url.pathname === "/mcp" ? "/mcp" : url.pathname.startsWith("/sw/") ? url.pathname.slice("/sw".length) : undefined;
    if (sub === undefined) return Response.json({ error: "not-found", message: "Not found." }, { status: 404 });
    return handler(new Request(new URL(`${sub}${url.search}`, url), request));
  };
}

/** The part of a LiveWorker's SQLite (ctx.storage.sql) that statewireFile and fileEvents use. */
export interface Sql {
  exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] };
}

/** How long the file remembers a page that sent it nothing: a retry after that starts over (statewire's lost session). */
const CLIENT_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Statewire's client store, in the file's SQLite: each page's (client id's) last admitted command number per lane, so a
 * command the page sends again after the LiveWorker restarted (its result was lost) answers `expired` instead of running
 * twice. The save is synchronous and statewire runs the command right after it, in the same turn, so the LiveWorker's
 * implicit transaction keeps the number and the command's own writes together: neither is kept without the other. Rows
 * idle past CLIENT_IDLE_MS are pruned.
 */
function fileClients(sql: Sql): NonNullable<StatewireHost.Options["clients"]> {
  const all = (query: string, ...bindings: unknown[]) => sql.exec(query, ...bindings).toArray();
  all("CREATE TABLE IF NOT EXISTS statewire_clients (id TEXT PRIMARY KEY, touched INTEGER NOT NULL, lanes TEXT NOT NULL, principal TEXT)");
  return {
    load: (id) => {
      const [r] = all("SELECT touched, lanes, principal FROM statewire_clients WHERE id = ?", id);
      if (!r) return null;
      return { id, touched: Number(r.touched), lanes: JSON.parse(String(r.lanes)) as Record<string, number>, principal: r.principal === null ? undefined : String(r.principal) };
    },
    save: (records) => {
      for (const r of records) {
        all("INSERT OR REPLACE INTO statewire_clients (id, touched, lanes, principal) VALUES (?, ?, ?, ?)", r.id, r.touched, JSON.stringify(r.lanes), r.principal ?? null);
      }
    },
    prune: (before) => void all("DELETE FROM statewire_clients WHERE touched < ?", before),
  };
}

/** How many occurrences of each event statewire's MCP server keeps; an event written while it isn't up keeps as many. */
const KEPT = 1000;

/** useMcpEvent's emit, whatever its payload's type. */
type Emit = (data: never, options?: { by: StatewireHost.Caller }) => void;

/** The file's MCP events (fileEvents). */
export interface FileEvents {
  /** Where the MCP server keeps them: useMcpServer's `eventStore`. */
  store: StatewireMcp.EventStore;
  /**
   * Raises the event `name` for a change to the file, through any door: a command, a route of the class's own, a
   * schedule. With the file's host up, its MCP server tells it (`by`: the caller whose MCP session skips it); before
   * the host is built (it is built on the file's first /sw or /mcp request, and a restart or an upgrade starts the file
   * without it), it goes straight into the file's SQLite, in order, and the server has it once it starts.
   */
  emit(name: string, data: Record<string, unknown>, by?: StatewireHost.Caller): void;
  /** The host's emitters by event name (useMcpEvent's `emit`), from a useEffect in the host; returns the detach. */
  attach(emitters: Readonly<Record<string, Emit>>): () => void;
}

/**
 * The file's MCP events, kept in the LiveWorker's SQLite: a restart or an upgrade keeps every cursor, and what an MCP
 * session caused (`by`) still skips that session. Its epoch is made once, with the tables. Make one per LiveWorker,
 * in its constructor, and raise every event through its emit, so none is lost while the host isn't built.
 */
export function fileEvents(sql: Sql): FileEvents {
  const all = (query: string, ...bindings: unknown[]) => sql.exec(query, ...bindings).toArray();
  all("CREATE TABLE IF NOT EXISTS mcp_events (seq INTEGER PRIMARY KEY, name TEXT NOT NULL, timestamp TEXT NOT NULL, data TEXT NOT NULL, by TEXT)");
  all("CREATE TABLE IF NOT EXISTS mcp_events_kept (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  all("INSERT OR IGNORE INTO mcp_events_kept (key, value) VALUES ('epoch', ?)", crypto.randomUUID());
  const epoch = String(all("SELECT value FROM mcp_events_kept WHERE key = 'epoch'")[0]!.value);
  const prune = (name: string, seq: number) => {
    all("DELETE FROM mcp_events WHERE name = ? AND seq <= ?", name, seq);
    all("INSERT OR REPLACE INTO mcp_events_kept (key, value) VALUES (?, ?)", `pruned:${name}`, String(seq));
  };
  /** True once the server read the store: from then on its log numbers the events, so none is written here. */
  let started = false;
  let emitters: Readonly<Record<string, Emit>> | undefined;
  /** What was raised after the server started and before the host attached its emitters (one effect's wait). */
  const waiting: [string, Record<string, unknown>, StatewireHost.Caller | undefined][] = [];
  const tell = (name: string, data: Record<string, unknown>, by: StatewireHost.Caller | undefined) => {
    const emit = emitters![name] as ((data: Record<string, unknown>, options?: { by: StatewireHost.Caller }) => void) | undefined;
    if (!emit) throw new Error(`@assistant-ui/appos/statewire: no MCP event ${name}`);
    emit(data, by && { by });
  };
  return {
    store: {
      epoch,
      load: () => {
        started = true;
        return {
          events: all("SELECT seq, name, timestamp, data, by FROM mcp_events ORDER BY seq").map((r) => ({
            seq: Number(r.seq),
            name: String(r.name),
            timestamp: String(r.timestamp),
            data: JSON.parse(String(r.data)) as Record<string, unknown>,
            // A row from statewire 0.32 names its caller as an object; statewire lets no session skip it.
            ...(r.by !== null && { by: JSON.parse(String(r.by)) as StatewireMcp.StoredEvent["by"] }),
          })),
          pruned: Object.fromEntries(all("SELECT key, value FROM mcp_events_kept WHERE key LIKE 'pruned:%'").map((r) => [String(r.key).slice("pruned:".length), Number(r.value)])),
        };
      },
      save: (event) => {
        all("INSERT INTO mcp_events (seq, name, timestamp, data, by) VALUES (?, ?, ?, ?, ?)", event.seq, event.name, event.timestamp, JSON.stringify(event.data), event.by === undefined ? null : JSON.stringify(event.by));
      },
      prune,
    },
    emit(name, data, by) {
      if (emitters) return tell(name, data, by);
      if (started) return void waiting.push([name, data, by]);
      // The next seq after every one kept or pruned, as statewire numbers them when it starts.
      const [row] = all("SELECT max(coalesce((SELECT max(seq) FROM mcp_events), 0), coalesce((SELECT max(CAST(value AS INTEGER)) FROM mcp_events_kept WHERE key LIKE 'pruned:%'), 0)) AS seq");
      const seq = Number(row!.seq) + 1;
      all("INSERT INTO mcp_events (seq, name, timestamp, data) VALUES (?, ?, ?, ?)", seq, name, new Date().toISOString(), JSON.stringify(data));
      const [old] = all("SELECT seq FROM mcp_events WHERE name = ? ORDER BY seq DESC LIMIT 1 OFFSET ?", name, KEPT);
      if (old) prune(name, Number(old.seq));
    },
    attach(next) {
      emitters = next;
      // Each queued event goes out; one whose tell() throws fails alone (later events go straight out, so none waits).
      for (const [name, data, by] of waiting.splice(0)) {
        try {
          tell(name, data, by);
        } catch (e) {
          console.error(`statewire: the queued event ${name} failed to send`, e instanceof Error ? e.message : String(e));
        }
      }
      return () => {
        if (emitters === next) emitters = undefined;
      };
    },
  };
}

type HttpOptions = Parameters<typeof StatewireHttp>[0];

type Commands = Statewire.Commands;

/** How long a run of 403s and 410s is taken for a passing refusal. */
const REFUSAL_GRACE_MS = 15_000;

export function cloudTransport<TState = unknown, TCommands extends Commands = Commands>(
  liveWorker: LiveWorker,
  options: Omit<HttpOptions, "url" | "fetch"> = {},
) {
  return StatewireHttp<TState, TCommands>({
    refusalGraceMs: REFUSAL_GRACE_MS,
    ...options,
    // A backend path, not a URL: only backend.fetch understands it.
    url: `${liveWorker.path}/sw`,
    fetch: async (input: RequestInfo | URL, init: RequestInit = {}) => {
      // Statewire passes `${url}/stream` and `${url}/frames`: backend paths under the LiveWorker's. LiveWorker.fetch
      // gives sign-in, update and approval problems the SDK's own sheets, for this LiveWorker.
      if (typeof input !== "string" || !input.startsWith(`${liveWorker.path}/`)) throw new TypeError("cloudTransport sends the LiveWorker's backend paths only.");
      return liveWorker.fetch(input.slice(liveWorker.path.length), init);
    },
    onChange: (connection: Parameters<NonNullable<HttpOptions["onChange"]>>[0]) => {
      options.onChange?.(connection);
      // Why it stopped, in fixed words only: the reason, and the HTTP status when that is what Statewire says.
      if (connection.status === "stopped")
        appos.reportError("stream-stopped", `${connection.reason}${/^HTTP \d{3}$/.test(connection.message ?? "") ? ` (${connection.message})` : ""}`);
    },
  } as HttpOptions);
}
