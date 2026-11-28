// What the cloud's Tail (worker.ts) logs about one invocation of app code, beside its console output: an
// `app-invocation` line for one that ran out of CPU or memory, threw, or used half its CPU limit or more, so a CPU
// problem is one query by app and route (AGENTS.md, Production logs).

/** The parts of a Workers trace item this reads. */
export interface TracedInvocation {
  outcome?: string;
  cpuTime?: number;
  wallTime?: number;
  event?: unknown;
}

const LOGGED_OUTCOMES = new Set(["exceededCpu", "exceededMemory", "exception"]);

/** The path a traced invocation answered (no query: it may carry tokens), or the RPC method it ran. */
function routeOf(event: unknown): string | undefined {
  const e = event as { request?: { url?: unknown }; rpcMethod?: unknown } | null | undefined;
  if (typeof e?.request?.url === "string") {
    try {
      return new URL(e.request.url).pathname;
    } catch {
      return undefined;
    }
  }
  return typeof e?.rpcMethod === "string" ? `rpc ${e.rpcMethod}` : undefined;
}

/** The `app-invocation` line's fields for `e`, or undefined when it went fine and well inside `cpuLimitMs`. */
export function invocationLine(e: TracedInvocation, cpuLimitMs: number) {
  const logged = (e.outcome !== undefined && LOGGED_OUTCOMES.has(e.outcome)) || (e.cpuTime ?? 0) >= cpuLimitMs / 2;
  if (!logged) return undefined;
  return { outcome: e.outcome, cpuMs: e.cpuTime, wallMs: e.wallTime, route: routeOf(e.event) };
}
