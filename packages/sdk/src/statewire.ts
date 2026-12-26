// @alto-os/sdk/statewire: Statewire for Alto apps (statewire 0.38, an optional peer dependency).
//
// The backend's half, statewireFile: a file's Statewire host, for its page and its agents, as the baseline app serves
// it (apps/baseline/backend/src/index.ts):
//
//   #host?: (request: Request) => Promise<Response>;
//   #serve(request) { return (this.#host ??= statewireFile(() => NotesHost(this), this.env, this.ctx.storage.sql))(request); }
//   onMcp(request) { return this.#serve(request); }    // agents: the file's address + /mcp
//   fetch(request) { return this.#serve(request); }    // the page: /sw, Statewire's stream and frames; else 404
//
// One host instance is the file. The page attaches to its state at /sw (cloudTransport),
// and agents reach its MCP server (statewire/mcp's useMcpServer, declared by the manifest's alto.mcp) at /mcp.
// What Alto adds to Statewire:
//   - every attach and MCP request is authorized as the user the platform verified (env.alto.passport), so
//     command handlers read `this.caller.auth` (the user's id) and `this.caller.claims` (AltoClaims: their roles on
//     the file, and the agent session a call came through);
//   - an attach from a page is let in only from Alto's pages (env.alto.origins: the shell's, and the app's own page
//     on its direct call); a CLI or an agent sends no Origin.
//
// The file's data lives in the LiveWorker's own SQLite (ctx.storage.sql); the host's state is what the page shows,
// read from there when the host is built. Its MCP events (useMcpEvent) live there too: fileEvents(ctx.storage.sql), made
// in the constructor, keeps them, so a cursor resumes after a restart or an upgrade, and every change raises its event
// through it, so one made while the host isn't built yet is kept too. A command passes its caller,
// events.emit(name, payload, this.caller), and the MCP session whose request ran it doesn't hear it back.
//
// The page's half, cloudTransport (cloud-transport.ts): a Statewire transport to an Alto LiveWorker.
//
//   const board = await alto.liveWorkers.open(id);
//   const { state, commands } = useStatewire({ transport: cloudTransport(board) });
//
// The transport is StatewireHttp on the LiveWorker's /sw path, over a WebSocket where the file's host takes one and over
// HTTP (SSE + POST frames) where it doesn't, decided by statewire-socket.ts: both behave the same to the page. Either
// goes to the file's host with this app's token and this build's version (LiveWorker.fetch, backend.connect): the backend
// has no URL, so nothing here goes through the page's fetch. Version negotiation between client and host is Statewire's
// own (Statewire-Version and Statewire-Protocol headers), on top of the cloud's upgrade rules.
//
// It keeps a page's commands through a stream refused for a moment (Statewire's refusalGraceMs): a 403 or 410 within
// REFUSAL_GRACE_MS of the first in a row, Statewire attaches again and sends the commands it still holds under their
// own numbers, which the file's host remembers (fileClients), so none is lost and none runs twice. A 410 is the file's
// host closing for a restart; a 403 is often a token that was being refreshed. Refused past that, the stream stops,
// and the page reports why to Alto (stream-stopped: the reason and status only).
import { credential, serveHost, type StatewireHost } from "statewire/host";
import type { StatewireMcp } from "statewire/mcp";
import { DAY_MS, fileClients, withSocket, type Sql } from "./statewire-serve.ts";

export { cloudTransport } from "./cloud-transport.ts";
export type { Sql };

/** What command handlers see as `this.caller.claims`; `this.caller.auth` is the user's id. */
export interface AltoClaims {
  /** The caller's roles in this LiveWorker: ["owner"], ["editor"] or ["viewer"]. */
  roles: ("owner" | "editor" | "viewer")[];
  /**
   * The person's agent session that relayed the call or event stream (env.alto.caller().session): its id, as
   * alto.agents names it on the page. Absent for the page, a CLI, and an agent with a grant of its own on the file.
   */
  session?: { id: string };
  /**
   * The program behind an agent's call (env.alto.caller().client), by the name it gave itself: "Claude". `unverified`:
   * nobody checked that name, and whoever is shown it is told so. Show it to the file's owner and to the agent's own
   * person (`auth`) alone, as Alto's Share sheet does. Absent for the page, for Alto's own command line, and on a host from
   * before it.
   */
  client?: { name: string; unverified: boolean };
}

/**
 * Whether a caller may change the file: its owner or an editor. Takes a command's context, or the roles an HTTP
 * request carries (x-alto-roles).
 */
export const canWrite = (who: StatewireHost.Ctx | readonly string[]): boolean => {
  const roles: readonly string[] = Array.isArray(who) ? who : ((who as StatewireHost.Ctx).caller.claims as AltoClaims).roles;
  return roles.includes("owner") || roles.includes("editor");
};

type Principal = { sub: string; scopes: string[]; claims?: Pick<AltoClaims, "session" | "client"> };

/**
 * The part of env.alto this package reads. Every host's runtime has passport (Alto's platform module, which the cloud
 * and nomOS's host both load), and origins, the origins whose pages reach the file: the shell's (both hosts pass them),
 * and on the cloud the app's own page while its direct call is handled.
 */
type PlatformEnv = {
  origins?: readonly string[];
  passport?: { validate(request: Request): Promise<Principal | null> };
};
/** env.alto, or env.appos on a host whose runtime is from before the rename. */
interface AltoEnv {
  alto?: PlatformEnv;
  appos?: PlatformEnv;
}

const refused = () => new Response(null, { status: 403 });

/**
 * Statewire's two checks for an Alto LiveWorker, read from env.alto at each attach:
 *   - authorize: the user the platform verified (env.alto.passport): their id is the identity, their roles (and the
 *     agent session that relayed the call, the program behind it) the claims (AltoClaims); an attach with none (the
 *     open web) is refused with 403. Identity is read from httpHeaders only (statewire 0.28.3 split them: those are
 *     the request's own, what the supervisor set; clientHeaders are the client's first frame), so a client can never
 *     name a user.
 *     A socket's attach lasts as long as the app's token it was opened with (x-alto-expires, the supervisor's): the page
 *     then attaches again with a new one, as each request over HTTP carries its own.
 *   - allowedOrigins: an attach that carries an Origin must come from one of env.alto.origins; with no
 *     list, none is let in (a CLI or an agent sends no Origin, so it isn't asked).
 */
function altoStatewireOptions(env: unknown): Pick<StatewireHost.ServeOptions, "authorize" | "allowedOrigins"> {
  const platform = () => (env as AltoEnv | undefined)?.alto ?? (env as AltoEnv | undefined)?.appos;
  return {
    authorize: async ({ httpHeaders }) => {
      // No passport, no attach: identity comes only from the platform's check, never from headers read here.
      const passport = platform()?.passport;
      if (!passport) throw refused();
      let principal: Principal | null;
      try {
        principal = await passport.validate(new Request("https://alto.invalid/", { headers: httpHeaders }));
      } catch {
        throw refused();
      }
      if (!principal) throw refused();
      const { session, client } = principal.claims ?? {};
      return credential(principal.sub, { expiresAt: Number(httpHeaders["x-alto-expires"]) || null, claims: { roles: principal.scopes as AltoClaims["roles"], ...(session ? { session: { id: session.id } } : {}), ...(client ? { client: { name: client.name, unverified: client.unverified } } : {}) } satisfies AltoClaims });
    },
    allowedOrigins: (origin) => platform()?.origins?.includes(origin) ?? false,
  };
}

/**
 * The file's Statewire host as one fetch handler: its state for the page at /sw/ws (a WebSocket) and at /sw/stream
 * and /sw/frames (Statewire over HTTP: hosts without sockets, and pages built before them), and its MCP server
 * (useMcpServer) at /mcp, which is onMcp's request; any other path is 404.
 * Who calls is the person the platform verified (altoStatewireOptions: `this.caller.auth` is their id, `this.caller.claims` AltoClaims), and a page's
 * attach comes only from env.alto.origins. A command a page sends again after a restart never runs twice (fileClients,
 * in `sql`, the LiveWorker's SQLite). Build it once per LiveWorker, on its first request (env.alto is ready then).
 * The LiveWorker is the one instance, so the host is served alone (statewire's serveHost), with no router.
 */
export function statewireFile(host: () => Parameters<typeof serveHost>[0], env: unknown, sql: Sql): (request: Request) => Promise<Response> {
  // waitForEvents: every app's MCP server with events lists statewire's wait_for_events.
  const handler = serveHost(host(), { clients: fileClients(sql), clientIdleMs: CLIENT_IDLE_MS, mcp: { waitForEvents: true }, ...altoStatewireOptions(env) });
  return async (request) => {
    const url = new URL(request.url);
    const sub = url.pathname === "/mcp" ? "/mcp" : url.pathname.startsWith("/sw/") ? url.pathname.slice("/sw".length) : undefined;
    if (sub === undefined) return Response.json({ error: "not-found", message: "Not found." }, { status: 404 });
    const res = await handler(new Request(new URL(`${sub}${url.search}`, url), request));
    return withSocket(res);
  };
}

/** How long the file remembers a page that sent it nothing: a retry after that starts over (statewire's lost session). */
const CLIENT_IDLE_MS = 7 * DAY_MS;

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
    if (!emit) throw new Error(`@alto-os/sdk/statewire: no MCP event ${name}`);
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
