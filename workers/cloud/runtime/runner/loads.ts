// What a file's code is loaded under (AppRunner #facet, env.LOADER). The loader keeps a load that failed under its id, as
// it keeps one that worked: it doesn't ask for the code again (workerd's loader.rs, with no time limit; Cloudflare doesn't
// say how long its own does). One question our store didn't answer would leave the file shut long after the store is back.
//
// So once a load failed, the next one has a new id: one for each failed load, and not at once, so that a store in trouble
// isn't asked by every call that comes. Until then a start gets the failure the loader kept. An id whose load worked
// stays, whatever its app does then: an app that throws as it starts is no failed load.
//
// For all this isolate's files, not in the file's object: the loader's memory outlives that.
import { randomId } from "../../b64";
import { LOAD_CUT, isRestart } from "./runner-reset";

/** How long the first new id waits (runner-reset.ts UNRUN_WAIT_MS is just longer), twice as long after each load that failed since, and at most. */
const AGAIN_MS = 1_000;
const AGAIN_MAX_MS = 15_000;
/** A load that hangs has failed after this: one that works takes far less than a second. */
export const LOAD_MS = 30_000;

/** `worked`: its code came, in this isolate. */
type Load = { id: string; worked?: true; failedAt?: number; wait: number };
const loads = new Map<string, Load>();
/** The ids the loader asked the code of and has neither got nor lost yet. */
const pending = new Set<string>();
/** So many are remembered, the oldest forgotten first: a failure kept for one of them is known again by its words. */
const LOADS_KEPT = 10_000;
function keep(name: string, load: Load): void {
  if (!loads.has(name) && loads.size >= LOADS_KEPT) loads.delete(loads.keys().next().value!);
  loads.set(name, load);
}

/** The id to load `name` under now: `name` itself, unless that failed. */
export function loadId(name: string): string {
  const load = loads.get(name);
  if (load?.failedAt !== undefined && Date.now() - load.failedAt >= load.wait) {
    keep(name, { id: `${name}:${randomId(6)}`, wait: Math.min(load.wait * 2, AGAIN_MAX_MS) });
  }
  return loads.get(name)?.id ?? name;
}

/** The loader asks for the code of `name`, for the first time or again: whether it comes is open. */
export function loadAsked(name: string, id: string): void {
  const load = loads.get(name);
  if (load) delete load.worked;
  pending.add(id);
}

/** The code of `name` didn't come for `id`. Told again of the same failure, it changes nothing. */
export function loadFailed(name: string, id: string): void {
  pending.delete(id);
  const load = loads.get(name) ?? { id: name, wait: AGAIN_MS };
  if (load.id === id && load.failedAt === undefined) keep(name, { id, failedAt: Date.now(), wait: load.wait });
}

/** Whether the app has yet to receive its code under this loader id. */
export function loadPendingOrFailed(name: string, id: string): boolean {
  const load = loads.get(name);
  return pending.has(id) || (load?.id === id && load.failedAt !== undefined);
}

/** The code came: `id` stays, and should it ever fail, the first wait is short again. A load of it that was cut off before, with its runner, waits for nothing any more. */
export function loadWorked(name: string, id: string): void {
  pending.delete(id);
  if ((loads.get(name)?.id ?? name) === id) keep(name, { id, worked: true, wait: AGAIN_MS });
}

/**
 * A start under `id` failed with `e`, which may be a failed load the loader kept from before this isolate. Not where the
 * code came: then it is the app's, whatever its words are, or an app could have a new id, which costs, at each start.
 * True for a failed load: the facet has to be ended, as a runtime may keep one that failed to start, too, and never ask
 * for its class, and so for the next id, again (workerd until December 2026 did).
 */
export function startFailed(name: string, id: string, e: unknown): boolean {
  if (loads.get(name)?.worked || !(isUnread(e) || isRestart(e))) return false;
  loadFailed(name, id);
  return true;
}

const UNREAD = "Alto couldn't load this app's code just now. Try again.";

/** What a failed load throws: words of ours, known again in a start another isolate's failed load was kept for. One a reset cut off stays one to the edge (runner-reset.ts). */
export const unread = (e: unknown): Error => new Error(isRestart(e) ? LOAD_CUT : UNREAD);

/** Whether a start failed as its code couldn't be loaded, and not by the app. */
export const isUnread = (e: unknown): boolean => e instanceof Error && (e.message.includes(UNREAD) || e.message.includes(LOAD_CUT));
