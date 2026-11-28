// appos-statewire/server: a Statewire host as an appOS backend class.
//
//   import { StatewireLiveWorker } from "appos-statewire/server";
//   export class Board extends StatewireLiveWorker((restored) => BoardHost(restored)) {}
//
// and declare it in the manifest: "appos": { "actors": { "Board": { "main":
// "backend.js" } } }. Each LiveWorker is one Statewire host whose snapshot lives
// in the LiveWorker's SQLite.
//
// The adapter is thin: @statewire/cloudflare already serves a host from a
// Durable Object, and an appOS instance is one (a facet). What appOS adds:
//   - every attach is authorized as the user the platform verified
//     (env.appos.passport), so command handlers read `this.caller.auth.user`
//     (an appOS user id);
//   - an attach from a page is let in only from the shell's own origins
//     (env.appos.origins); a CLI or an agent sends no Origin;
//   - only paths under /sw are Statewire's; other paths reach onRequest().
// A class that mounts statewireHandlers itself passes appOSStatewireOptions(env)
// for the same two checks.
//
// A file's MCP server (appos.mcp; docs/backend.md, "MCP"): the platform hands
// /mcp to the LiveWorker's onMcp(request), and statewireMcp serves a host's
// MCP endpoint (statewire/mcp's useMcpServer) there, with the same two checks:
//   onMcp(request) { return (this.mcp ??= statewireMcp(() => NotesHost(this), this.env))(request); }
// WebSockets work in facets (hibernation included), and the shell relays one
// with the app token (backend.connect: it sends the token as the
// appos.bearer.* subprotocol); the client uses SSE (StatewireHttp) through
// backend.fetch.
import { StatewireDurableObject, statewireHandlers } from "@statewire/cloudflare";
import { getStateHost, statewire, type StatewireHost } from "statewire/host";

/**
 * A host resource's return value with the durable seam filled in: the
 * snapshot the instance stores, and its change feed.
 *
 *   const BoardHost = resource((restored) => {
 *     const [state] = useStatewireState(() => restored ?? { strokes: [] });
 *     const commands = useStatewireCommands({ ... });
 *     return durable(state, commands);
 *   });
 */
export function durable<S extends object, C>(state: S, commands: C) {
  const source = getStateHost(state);
  if (!source) throw new Error("appos-statewire: durable() needs the state from useStatewireState");
  return {
    state,
    commands,
    snapshot: source.snapshot,
    subscribe: (listener: () => void) => {
      source.setOnChange(listener);
      return () => source.setOnChange(null);
    },
  };
}

export type StatewireLiveWorkerOptions = Omit<StatewireDurableObject.Options, "authorize" | "allowedOrigins">;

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
export function appOSStatewireOptions(env: unknown): Pick<StatewireDurableObject.Options, "authorize" | "allowedOrigins"> {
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

export function StatewireLiveWorker<Env = unknown>(
  factory: StatewireDurableObject.TransportFactory<Env>,
  options: StatewireLiveWorkerOptions = {},
): StatewireDurableObject.Class<Env> {
  const Base = StatewireDurableObject<Env>(factory, options);
  // The base class builds its handlers with options fixed when the class is made; the checks read this
  // LiveWorker's own env.appos, so each instance builds them itself.
  const handlers = new WeakMap<object, StatewireDurableObject.Handlers>();
  class AppOSLiveWorker extends Base {}
  Object.defineProperty(AppOSLiveWorker.prototype, "statewire", {
    configurable: true,
    get(this: StatewireDurableObject.Instance<Env>) {
      let h = handlers.get(this);
      if (!h) {
        h = statewireHandlers(this.ctx as unknown as StatewireDurableObject.Context, (restored) => factory(restored, this.env), {
          ...options,
          ...appOSStatewireOptions(this.env),
        });
        handlers.set(this, h);
      }
      return h;
    },
  });
  return AppOSLiveWorker;
}

/** Where statewireMcp serves its one instance: onMcp's request goes on to PREFIX/ID/mcp. */
const PREFIX = "/file";
const ID = "this";

/**
 * A Statewire host as the file's MCP server, for the LiveWorker's onMcp(request) (appos.mcp): one instance, the file,
 * whose MCP endpoint (useMcpServer) answers every request onMcp gets. Who calls is the person the platform verified
 * (appOSStatewireOptions: `this.caller.auth` is AppOSAuth), and a page's request comes only from the shell's
 * origins. Build it once per LiveWorker, on its first request (env.appos is ready then).
 */
export function statewireMcp(host: () => ReturnType<StatewireHost.Config["hosts"][string]>, env: unknown): (request: Request) => Promise<Response> {
  const handler = statewire({ hosts: { [PREFIX]: () => host() }, ...appOSStatewireOptions(env) });
  return (request) => {
    const url = new URL(request.url);
    return handler(new Request(new URL(`${PREFIX}/${ID}/mcp${url.search}`, url), request));
  };
}
