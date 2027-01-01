// Names shared across the cloud's modules. Not in worker.ts: workerd takes each of the main module's exports for an
// entrypoint and refuses to start (wrangler dev) on one that is a string.

/** One AppStore instance reserved for the Store's derived index. App instances are named by DID. */
export const STORE_CATALOG = "store-catalog";

/** Set by the runner on its own refusal of an agent's token (the edge answers it as nothing at the address). */
export const AGENT_REFUSED = "x-alto-agent-refused";

/** The key in a webhook delivery's address, on its way to a runner and where it is kept: never the app's, nor for a log. */
export const HOOK_KEY = "x-alto-hook";
/** A webhook delivery's own id, on its way to a runner: one that comes again is the same (runtime/hook-queue.ts). */
export const HOOK_ID = "x-alto-hook-id";
