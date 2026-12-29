import { dropCloudTreeCache } from "../../files/listing/cloud-cache";
import type { LiveWorkerEntry } from "./hosts";

const LIVE_WORKERS_TTL_MS = 5_000;
/** Each host's own answer for an app, by host and app (the cloud's by person too): one that didn't answer isn't kept, and the others' are. */
const cachedLiveWorkers = new Map<string, { at: number; entries: LiveWorkerEntry[] }>();
const pendingLiveWorkers = new Map<string, Promise<LiveWorkerEntry[] | undefined>>();

/** After the person's own change to one of the app's files: its list is read again, and a list in flight isn't kept. */
export function dropLiveWorkersCache(did: string) {
  dropCloudTreeCache();
  for (const key of [...cachedLiveWorkers.keys(), ...pendingLiveWorkers.keys()]) {
    if (key.endsWith(`\0${did}`)) {
      cachedLiveWorkers.delete(key);
      pendingLiveWorkers.delete(key);
    }
  }
}

/** A host's answer for an app, from the last few seconds or one on its way, else asked now. */
export async function cachedHostList(key: string, ask: () => Promise<LiveWorkerEntry[] | undefined>): Promise<LiveWorkerEntry[] | undefined> {
  const hit = cachedLiveWorkers.get(key);
  if (hit && Date.now() - hit.at < LIVE_WORKERS_TTL_MS) return hit.entries.slice();
  let run = pendingLiveWorkers.get(key);
  if (!run) {
    const mine: Promise<LiveWorkerEntry[] | undefined> = ask()
      .then((entries) => {
        // Only an answer nothing changed under: a drop while it ran forgot it.
        if (entries && pendingLiveWorkers.get(key) === mine) cachedLiveWorkers.set(key, { at: Date.now(), entries });
        return entries;
      })
      .finally(() => {
        if (pendingLiveWorkers.get(key) === mine) pendingLiveWorkers.delete(key);
      });
    pendingLiveWorkers.set(key, (run = mine));
  }
  return (await run)?.slice();
}
