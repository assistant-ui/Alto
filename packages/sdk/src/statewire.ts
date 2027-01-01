// @alto-os/sdk/statewire: Statewire for Alto apps (statewire 0.38, an optional peer dependency).
//
// The backend's half, statewireFile: a file's Statewire host, for its page and its agents. In
// apps/shared/statewire-app.ts, host builds the handler with statewireFile on the first request:
//
//   #host?: Serve;
//   fetch(request: Request): Promise<Response> {
//     this.#host ??= host(this.#file, this.env, this.ctx.storage.sql);
//     return this.#host(request);
//   }
//   onMcp(request: Request): Promise<Response> {
//     return this.fetch(request);
//   }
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
// and the page reports why to Alto (stream-stopped: the reason and status only), unless the file was deleted.
import { credential, serveHost, type StatewireHost } from "statewire/host";
import { useMcpEvent as useStatewireMcpEvent, type StatewireMcp } from "statewire/mcp";
import { DAY_MS, fileClients, frameParts, withSocket, type AcceptSocket, type Sql } from "./statewire/statewire-serve.ts";

export { cloudTransport } from "./statewire/cloud-transport.ts";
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

type Schema = StatewireMcp.Event["parameters"];
/** What a schema's values are, as statewire reads it. */
type ValueOf<S extends Schema> = ReturnType<typeof useStatewireMcpEvent<S>> extends StatewireMcp.Event<infer V, any> ? V : never;

/**
 * Statewire's useMcpEvent, for a file's events, with one option more. An agent session hears of a file only what its
 * agent subscribes to. `onOpen` (experimental: it may change or go at any time): the session is subscribed to this event
 * as the file is opened in it, because it is what an agent opens the file for, such as a person asking it for something.
 * Alto reads it at that moment only, for a file's first five; the person and the agent can end it, and it stays ended.
 */
export const useMcpEvent = <const Args extends Schema = { type: "object"; properties: {} }, const Payload extends Schema & { readonly type: "object" } = { type: "object" }>({
  onOpen,
  ...definition
}: {
  readonly description: string;
  readonly parameters?: Args;
  readonly payload?: Payload;
  readonly onOpen?: boolean;
  readonly _meta?: Readonly<Record<string, unknown>>;
  readonly filter?: (args: ValueOf<Args>, payload: ValueOf<Payload>, subscriber: StatewireMcp.Subscriber) => boolean;
  readonly subscribed?: (args: ValueOf<Args>, subscriber: StatewireMcp.Subscriber) => void;
  readonly unsubscribed?: (args: ValueOf<Args>, subscriber: StatewireMcp.Subscriber) => void;
}): StatewireMcp.Event<ValueOf<Args>, ValueOf<Payload>> =>
  useStatewireMcpEvent({ ...definition, ...(onOpen && { _meta: { ...definition._meta, "alto/onOpen": true } }) } as Parameters<typeof useStatewireMcpEvent>[0]) as StatewireMcp.Event<ValueOf<Args>, ValueOf<Payload>>;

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

const platformOf = (env: unknown) => (env as AltoEnv | undefined)?.alto ?? (env as AltoEnv | undefined)?.appos;

/** Who a request comes from, by the platform's check alone (env.alto.passport), never by headers read here. Throws a 403 where it names nobody. */
async function principalOf(env: unknown, headers: HeadersInit): Promise<Principal> {
  let principal: Principal | null | undefined;
  try {
    principal = await platformOf(env)?.passport?.validate(new Request("https://alto.invalid/", { headers }));
  } catch {
    throw refused();
  }
  if (!principal) throw refused();
  return principal;
}

/**
 * Statewire's two checks for an Alto LiveWorker, read from env.alto at each attach:
 *   - authorize: the user the platform verified (env.alto.passport): their id is the identity, their roles (and the
 *     agent session that relayed the call, the program behind it) the claims (AltoClaims); an attach with none (the
 *     open web) is refused with 403. Identity is read from httpHeaders only (statewire 0.28.3 split them: those are
 *     the request's own, what the supervisor set; clientHeaders are the client's first frame), so a client can never
 *     name a user.
 *     An attach lasts as long as the token it was opened with (x-alto-expires, the supervisor's): the page then attaches
 *     again with a new one.
 *   - allowedOrigins: an attach that carries an Origin must come from one of env.alto.origins; with no
 *     list, none is let in (a CLI or an agent sends no Origin, so it isn't asked).
 */
function altoStatewireOptions(env: unknown): Pick<StatewireHost.ServeOptions, "authorize" | "allowedOrigins"> {
  return {
    authorize: async ({ httpHeaders }) => {
      const principal = await principalOf(env, httpHeaders);
      const { session, client } = principal.claims ?? {};
      return credential(principal.sub, { expiresAt: Number(httpHeaders["x-alto-expires"]) || null, claims: { roles: principal.scopes as AltoClaims["roles"], ...(session ? { session: { id: session.id } } : {}), ...(client ? { client: { name: client.name, unverified: client.unverified } } : {}) } satisfies AltoClaims });
    },
    allowedOrigins: (origin) => platformOf(env)?.origins?.includes(origin) ?? false,
  };
}

/**
 * The file's Statewire host as one fetch handler: its state for the page at /sw/ws (a WebSocket) and at /sw/stream
 * and /sw/frames (Statewire over HTTP: hosts without sockets, and pages built before them), and its MCP server
 * (useMcpServer) at /mcp, which is onMcp's request; any other path is 404.
 * Who calls is the person the platform verified (altoStatewireOptions: `this.caller.auth` is their id, `this.caller.claims` AltoClaims), and a page's
 * attach comes only from env.alto.origins. Over HTTP, frames over 1 MB and up to 8 MB come in parts from those who
 * may write (/sw/part, frameParts). A command a page sends again after a restart never runs twice (fileClients,
 * in `sql`, the LiveWorker's SQLite). Build it once per LiveWorker, on its first request (env.alto is ready then).
 * The LiveWorker is the one instance, so the host is served alone (statewire's serveHost), with no router.
 */
export function statewireFile(host: () => Parameters<typeof serveHost>[0], env: unknown, sql: Sql): (request: Request) => Promise<Response> {
  // waitForEvents: every app's MCP server with events lists statewire's wait_for_events.
  const handler = serveHost(host(), { clients: fileClients(sql), clientIdleMs: CLIENT_IDLE_MS, mcp: { waitForEvents: true }, ...altoStatewireOptions(env) });
  const parts = frameParts();
  return async (request) => {
    const url = new URL(request.url);
    const sub = url.pathname === "/mcp" ? "/mcp" : url.pathname.startsWith("/sw/") ? url.pathname.slice("/sw".length) : undefined;
    if (sub === undefined) return Response.json({ error: "not-found", message: "Not found." }, { status: 404 });
    // Its path alone changes: resolved as an address, one that begins with "//" would name another host.
    url.pathname = sub;
    let asked = new Request(url, request);
    parts.sweep();
    if (request.method === "POST" && url.searchParams.has("page") && sub !== "/mcp") {
      let from: Principal;
      try {
        from = await principalOf(env, request.headers);
      } catch (no) {
        return no as Response;
      }
      if (!canWrite(from.scopes)) return Response.json({ error: "too-big", message: "Request bodies are capped at 1 MB." }, { status: 413 });
      if (sub === "/part") return parts.keep(from.sub, url, asked);
      if (sub !== "/frames" && sub !== "/stream") return Response.json({ error: "not-found", message: "Not found." }, { status: 404 });
      const whole = await parts.whole(from.sub, url, asked);
      if (whole instanceof Response) return whole;
      asked = whole;
    }
    return withSocket(await handler(asked), request, (env as { alto?: { acceptWebSocket?: AcceptSocket } } | null | undefined)?.alto?.acceptWebSocket);
  };
}

/** How long the file remembers a page that sent it nothing: a retry after that starts over (statewire's lost session). */
const CLIENT_IDLE_MS = 7 * DAY_MS;

/** How many occurrences of each event statewire's MCP server keeps; an event written while it isn't up keeps as many. */
const KEPT = 1000;
/** The file's SQLite is rid of the older ones once this many events came: a command that adds 100 items raises 100, and dropping one for each costs twice as many statements again. */
const PRUNE_EVERY = 100;

/** useMcpEvent's emit, whatever its payload's type. */
type Emit = (data: never, options?: { by?: StatewireHost.Caller; meta?: Record<string, unknown> }) => void;

/** The tool of the file's that reads what an event is about (FileEvents.emit). Experimental: it may change or go at any time. */
export interface unstable_NextTool {
  /** Its name: a tool that only reads, and says so (`readOnlyHint`). */
  tool: string;
  /** Its arguments: ids only. */
  args?: Record<string, string | number>;
}

/** What a host makes a command of (harness-launcher's lookCommand, which also takes some longer names): the tool's name, its arguments' names and their values. */
const NEXT_TOOLS = new Set(["inbox", "waiting", "show", "thread", "read", "get", "list", "status"]);
const NEXT_ARGS = new Set(["task", "key", "issue", "thread", "page", "id"]);
const NEXT_ID = /^(?:[A-Z]{1,10}-\d{1,8}|\d{1,12}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/;
/** Why an agent on a host may get no command for `next`; undefined: it gets one, if the tool only reads. Never an argument's value: it is the app's data. */
function noCommand({ tool, args = {} }: unstable_NextTool): string | undefined {
  if (typeof args !== "object" || args === null) return "its args are no object";
  if (!NEXT_TOOLS.has(tool)) return `name the tool with one of these words alone: ${[...NEXT_TOOLS].join(", ")}`;
  const name = Object.keys(args).find((k) => !NEXT_ARGS.has(k));
  if (name !== undefined) return `its argument ${name} is none of ${[...NEXT_ARGS].join(", ")}`;
  const bad = Object.keys(args).find((k) => !NEXT_ID.test(String(args[k])));
  return bad === undefined ? undefined : `its argument ${bad} is no number, UUID or key such as AUI-7`;
}

/** The file's MCP events (fileEvents). */
export interface FileEvents {
  /** Where the MCP server keeps them: useMcpServer's `eventStore`. */
  store: StatewireMcp.EventStore;
  /**
   * Raises the event `name` for a change to the file, through any door: a command, a route of the class's own, a
   * schedule. With the file's host up, its MCP server tells it (`by`: the caller whose MCP session skips it); before
   * the host is built (it is built on the file's first /sw or /mcp request, and a restart or an upgrade starts the file
   * without it), it goes straight into the file's SQLite, in order, and the server has it once it starts.
   *
   * `next` (experimental: it may change or go at any time): the tool that reads what it is about. An agent on a host isn't given the data, whose words may be anyone's:
   * it hears the event's name, an id in it, and this tool as the command to run. For that, the tool's name is
   * `inbox`, `waiting`, `show`, `thread`, `read`, `get`, `list` or `status` alone (a longer one, such as `guests.list`, may get
   * no command), and its arguments are `task`, `key`, `issue`, `thread`, `page` or `id`,
   * each a number, a UUID or a key such as `AUI-7`. One that breaks these rules is warned of in the log, once.
   */
  emit(name: string, data: Record<string, unknown>, by?: StatewireHost.Caller, next?: unstable_NextTool): void;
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
  all("CREATE TABLE IF NOT EXISTS mcp_events (seq INTEGER PRIMARY KEY, name TEXT NOT NULL, timestamp TEXT NOT NULL, data TEXT NOT NULL, by TEXT, meta TEXT)");
  // A file from before events kept their _meta.
  if (!all("SELECT 1 FROM pragma_table_info('mcp_events') WHERE name = 'meta'").length) all("ALTER TABLE mcp_events ADD COLUMN meta TEXT");
  all("CREATE TABLE IF NOT EXISTS mcp_events_kept (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  all("INSERT OR IGNORE INTO mcp_events_kept (key, value) VALUES ('epoch', ?)", crypto.randomUUID());
  const epoch = String(all("SELECT value FROM mcp_events_kept WHERE key = 'epoch'")[0]!.value);
  const prune = (name: string, seq: number) => {
    all("DELETE FROM mcp_events WHERE name = ? AND seq <= ?", name, seq);
    all("INSERT OR REPLACE INTO mcp_events_kept (key, value) VALUES (?, ?)", `pruned:${name}`, String(seq));
  };
  /** By event, the seq from which the next prune is worth its statements (PRUNE_EVERY). */
  const due = new Map<string, number>();
  const pruneLater = (name: string, seq: number) => {
    if (seq < (due.get(name) ?? 0)) return;
    due.set(name, seq + PRUNE_EVERY);
    prune(name, seq);
  };
  /** The newest seq of `name` that is older than the KEPT kept. */
  const olderThanKept = (name: string) => {
    const [old] = all("SELECT seq FROM mcp_events WHERE name = ? ORDER BY seq DESC LIMIT 1 OFFSET ?", name, KEPT);
    return old && Number(old.seq);
  };
  /** True once the server read the store: from then on its log numbers the events, so none is written here. */
  let started = false;
  let emitters: Readonly<Record<string, Emit>> | undefined;
  /** What was raised after the server started and before the host attached its emitters (one effect's wait). */
  const waiting: [string, Record<string, unknown>, StatewireHost.Caller | undefined, unstable_NextTool | undefined][] = [];
  /** The warnings logged since this file started, each once. */
  const warned = new Set<string>();
  const check = (name: string, next: unstable_NextTool | undefined) => {
    const why = next && noCommand(next);
    const line = why && `@alto-os/sdk/statewire: event ${name} names the tool ${next.tool} as next, and an agent on a host may get no command for it: ${why}`;
    if (!line || warned.has(line)) return;
    warned.add(line);
    console.warn(line);
  };
  const metaOf = (next: unstable_NextTool | undefined) => next && { "alto/next": { ...next } };
  const tell = (name: string, data: Record<string, unknown>, by: StatewireHost.Caller | undefined, next: unstable_NextTool | undefined) => {
    const emit = emitters![name] as ((data: Record<string, unknown>, options?: Parameters<Emit>[1]) => void) | undefined;
    if (!emit) throw new Error(`@alto-os/sdk/statewire: no MCP event ${name}`);
    const meta = metaOf(next);
    emit(data, (by || meta) && { ...(by && { by }), ...(meta && { meta }) });
  };
  return {
    store: {
      epoch,
      load: () => {
        started = true;
        // What pruneLater left is not given on: the server would keep it all. Its next prune clears it out.
        const left = new Map(all("SELECT name FROM mcp_events GROUP BY name HAVING count(*) > ?", KEPT).map((r) => [String(r.name), olderThanKept(String(r.name))!]));
        return {
          events: all("SELECT seq, name, timestamp, data, by, meta FROM mcp_events ORDER BY seq").filter((r) => Number(r.seq) > (left.get(String(r.name)) ?? 0)).map((r) => ({
            seq: Number(r.seq),
            name: String(r.name),
            timestamp: String(r.timestamp),
            data: JSON.parse(String(r.data)) as Record<string, unknown>,
            // A row from statewire 0.32 names its caller as an object; statewire lets no session skip it.
            ...(r.by !== null && { by: JSON.parse(String(r.by)) as StatewireMcp.StoredEvent["by"] }),
            ...(r.meta !== null && { meta: JSON.parse(String(r.meta)) as Record<string, unknown> }),
          })),
          pruned: { ...Object.fromEntries(all("SELECT key, value FROM mcp_events_kept WHERE key LIKE 'pruned:%'").map((r) => [String(r.key).slice("pruned:".length), Number(r.value)])), ...Object.fromEntries(left) },
        };
      },
      save: (event) => {
        all("INSERT INTO mcp_events (seq, name, timestamp, data, by, meta) VALUES (?, ?, ?, ?, ?, ?)", event.seq, event.name, event.timestamp, JSON.stringify(event.data), event.by === undefined ? null : JSON.stringify(event.by), event.meta === undefined ? null : JSON.stringify(event.meta));
      },
      prune: pruneLater,
    },
    emit(name, data, by, next) {
      check(name, next);
      if (emitters) return tell(name, data, by, next);
      if (started) return void waiting.push([name, data, by, next]);
      // The next seq after every one kept or pruned, as statewire numbers them when it starts.
      const [row] = all("SELECT max(coalesce((SELECT max(seq) FROM mcp_events), 0), coalesce((SELECT max(CAST(value AS INTEGER)) FROM mcp_events_kept WHERE key LIKE 'pruned:%'), 0)) AS seq");
      const seq = Number(row!.seq) + 1;
      all("INSERT INTO mcp_events (seq, name, timestamp, data, meta) VALUES (?, ?, ?, ?, ?)", seq, name, new Date().toISOString(), JSON.stringify(data), next ? JSON.stringify(metaOf(next)) : null);
      const old = olderThanKept(name);
      if (old !== undefined) pruneLater(name, old);
    },
    attach(next) {
      emitters = next;
      // Each queued event goes out; one whose tell() throws fails alone (later events go straight out, so none waits).
      for (const [name, data, by, next] of waiting.splice(0)) {
        try {
          tell(name, data, by, next);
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
