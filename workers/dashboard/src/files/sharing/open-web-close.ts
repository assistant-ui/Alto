// Close to the web, from the Files app (files/library.ts closeOpenWebOf): the one cloud call it makes, for the one file it
// names. The cloud closes a file by its app's DID alone, app on this device or not; this picks that file's DID and
// LiveWorker, and nothing else, so a key can never reach another file.
import type { HomeFile } from "../listing/entries.ts";
import { CLOUD } from "../../lib/live-workers/model.ts";

/**
 * For the file `key` names: the DID and LiveWorker to close it by; "closed" when it isn't open to the web (nothing to
 * call); null when no cloud file has that key (only cloud files are ever open to the web).
 */
export function openWebTarget(files: readonly Pick<HomeFile, "key" | "host" | "liveWorker" | "openWeb" | "app">[], key: string): { did: string; liveWorker: string } | "closed" | null {
  const f = files.find((x) => x.key === key);
  if (!f?.liveWorker || f.host !== CLOUD) return null;
  if (!f.openWeb) return "closed";
  return { did: f.app.bundleId, liveWorker: f.liveWorker };
}
