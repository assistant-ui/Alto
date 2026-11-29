// Draw's LiveWorker base: a Statewire host whose state is the board itself, kept as @statewire/cloudflare's snapshot
// in the LiveWorker's SQLite (1 s debounce). Draw's alone: an app on the baseline (apps/baseline) keeps its data in
// its own SQLite and serves its host with appos-statewire's statewireFile, which also gives it an MCP server.
//
//   export class Board extends StatewireLiveWorker((restored) => BoardHost(restored)) {}
//
// Every attach gets appos-statewire's checks (appOSStatewireOptions: the user the platform verified, and only the
// shell's origins), read from this LiveWorker's own env.appos. Only paths under /sw are Statewire's; other paths reach
// onRequest().
import { StatewireDurableObject, statewireHandlers } from "@statewire/cloudflare";
import { getStateHost } from "statewire/host";
import { appOSStatewireOptions } from "appos-statewire/server";

/**
 * A host resource's return value with the durable seam filled in: the snapshot the instance stores, and its change
 * feed.
 */
export function durable<S extends object, C>(state: S, commands: C) {
  const source = getStateHost(state);
  if (!source) throw new Error("draw: durable() needs the state from useStatewireState");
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

export function StatewireLiveWorker<Env = unknown>(factory: StatewireDurableObject.TransportFactory<Env>): StatewireDurableObject.Class<Env> {
  const Base = StatewireDurableObject<Env>(factory);
  // The base class builds its handlers with options fixed when the class is made; the checks read this
  // LiveWorker's own env.appos, so each instance builds them itself.
  const handlers = new WeakMap<object, StatewireDurableObject.Handlers>();
  class AppOSLiveWorker extends Base {}
  Object.defineProperty(AppOSLiveWorker.prototype, "statewire", {
    configurable: true,
    get(this: StatewireDurableObject.Instance<Env>) {
      let h = handlers.get(this);
      if (!h) {
        h = statewireHandlers(this.ctx as unknown as StatewireDurableObject.Context, (restored) => factory(restored, this.env), appOSStatewireOptions(this.env));
        handlers.set(this, h);
      }
      return h;
    },
  });
  return AppOSLiveWorker;
}
