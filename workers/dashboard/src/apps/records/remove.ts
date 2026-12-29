import { APPS, done, KEYS, LIVE_FILES, META, PUBLISHED_PREFIX, REMOVED_PREFIX, req, transaction } from "../../lib/db";
import { listDevApps } from "../../developer/dev-store";
import type { LiveFile } from "../../files/livefile/records";
import { type InstalledApp, movedFromOf, sameInstall, replaced } from "./model";
import { readApps, notifyAppsChanged } from "./store";
import { homeIn, standInsOf, putHidden } from "../../shell/home/layout";

/**
 * The keys that go with the app: the ones this device signed it with (an unsigned install's), and those a move here made
 * or left (device-moves.ts), unless a dev app still holds one as its release key: that dev app's next promotion is the
 * same app.
 */
export async function keysOf(app: Pick<InstalledApp, "signedHere" | "moving" | "movedFrom" | "formerOrigins" | "bundleId">): Promise<string[]> {
  const keys = [...new Set([app.signedHere, app.moving?.to, ...movedFromOf(app)])].filter((k) => k?.startsWith("did:key:")) as string[];
  if (!keys.length) return keys;
  const releases = new Set((await listDevApps()).map((d) => d.releaseKey));
  return keys.filter((k) => !releases.has(k));
}

/**
 * Deletes what this device's database holds of the app, once its data is erased: its files' rows, the note of removed
 * files that only the app would have read, its record, and last its `keys` (keysOf, read before the erase); what it is published as stays, by its DID. The icons
 * that would stand for it on Home now that it isn't here (standInKeys) go too, so it stays removed. A lost key
 * can't be made again, so it is all one transaction, which first reads that the record is still the install `asked`
 * names: another there by now stays whole (replaced), and a write that fails leaves everything, to remove again.
 * `swept`: it goes by itself (brought.ts), so Home stays as it is: an icon of it that was hidden still is.
 */
export async function removeApp(id: string, asked: Pick<InstalledApp, "install"> & { swept?: true }, keys: string[]): Promise<void> {
  const tx = await transaction([APPS, KEYS, LIVE_FILES, META], "readwrite");
  const deleted = done(tx);
  const [app, files] = await Promise.all([req(tx.objectStore(APPS).get(id)) as Promise<InstalledApp | undefined>, req(tx.objectStore(LIVE_FILES).getAll()) as Promise<LiveFile[]>]);
  const other = app && !sameInstall(app, asked);
  if (!other) {
    for (const f of files) if (f.app === id) tx.objectStore(LIVE_FILES).delete(f.id);
    tx.objectStore(META).delete(REMOVED_PREFIX + id);
    if (app?.publishedAs || app?.publishing) {
      const { publishedAs, publishing, bundleId, moving } = app;
      // A move to a new key cut short (device-moves.ts settle): its dev app may sign with the old one still.
      for (const did of new Set([bundleId, moving?.from ?? bundleId])) tx.objectStore(META).put({ publishedAs, publishing }, PUBLISHED_PREFIX + did);
    }
    // Another copy of it here, under its other DID, goes on being it.
    const twin = app && (await readApps(tx.objectStore(APPS))).some((a) => a.id !== id && standInsOf(a).at(-1) === standInsOf(app).at(-1));
    const off = asked.swept ? ((await homeIn(tx.objectStore(META))).hidden?.includes(id) ? "hidden" : undefined) : "removed";
    if (app && !twin && off) await putHidden(tx.objectStore(META), standInsOf(app), off);
    tx.objectStore(APPS).delete(id);
    for (const key of keys) tx.objectStore(KEYS).delete(key);
  }
  await deleted;
  if (other) throw replaced(app.name);
  notifyAppsChanged();
}
