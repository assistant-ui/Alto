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
//   - every attach is authorized as the user the cloud verified, so command
//     handlers read `this.caller.auth.user` (an appOS user id);
//   - only paths under /sw are Statewire's; other paths reach onRequest().
// WebSockets work in facets (hibernation included); the client uses SSE
// (StatewireHttp), because browsers can't put the app token in WebSocket
// headers and the SSE path carries it in Authorization.
import { StatewireDurableObject } from "@statewire/cloudflare";
import { getStateHost } from "statewire/host";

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

export type StatewireLiveWorkerOptions = Omit<StatewireDurableObject.Options, "authorize">;

/** What command handlers see as `this.caller.auth`. */
export interface AppOSAuth {
  user: string;
  /** The caller's roles in this LiveWorker: ["owner"], ["editor"] or ["viewer"]. */
  roles: ("owner" | "editor" | "viewer")[];
}

export function StatewireLiveWorker<Env = unknown>(
  factory: StatewireDurableObject.TransportFactory<Env>,
  options: StatewireLiveWorkerOptions = {},
) {
  return StatewireDurableObject<Env>(factory, {
    ...options,
    // statewire 0.28.3 split authorize's headers: httpHeaders are the request's
    // own (what the supervisor set), clientHeaders what the client put in its
    // first frame. Identity is read from httpHeaders only, so a client can
    // never name a user.
    authorize: ({ httpHeaders }): AppOSAuth => {
      const user = httpHeaders["x-appos-user"] ?? httpHeaders["X-Appos-User"];
      // The supervisor sets this on every request it forwards; nothing else
      // reaches an instance.
      if (!user) throw new Error("appos-statewire: no verified user on this request");
      const roles = (httpHeaders["x-appos-roles"] ?? httpHeaders["X-Appos-Roles"] ?? "").split(",").filter(Boolean) as AppOSAuth["roles"];
      return { user, roles };
    },
  });
}
