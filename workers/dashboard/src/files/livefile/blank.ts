// A blank: what an app that keeps its files on hosts alone (keepsFilesOnHosts) runs on in a tab until the person picks or makes
// a file there, as one opened by the app's address does (pages/share-open.tsx). It holds nothing. The file takes its place, in
// its tab and among the files here (layout.tsx, on FILL_BLANK).
import type { InstalledApp } from "../../apps/records/model";
import { getApp } from "../../apps/records/store";
import { LIVE_FILES, committed, done, req, store } from "../../platform/storage/db";
import { movePin } from "../../shell/sidebar/pinned";
import { openAnywhere, setTabPath } from "../../shell/tabs/tabs";
import { keepsFilesOnHosts } from "../create";
import { getLiveFile, notifyLiveFilesChanged, type LiveFile } from "./records";

/** On this device, and nowhere else: neither on a host, nor shared by link, nor begun in its page. */
const alone = (g: LiveFile) => g.kind === "local" && !g.actor && !g.actors && !g.live && !g.unmade;

export const isBlank = (app: InstalledApp, g: LiveFile): boolean => alone(g) && keepsFilesOnHosts(app);

/** File `to` took the place of `id`, if that was a blank: it goes from this device, and its pin is that file's. Another window may ask on it still: then it stays. */
export async function dropBlank(id: string, to?: string): Promise<void> {
  const was = await getLiveFile(id);
  const app = was && (await getApp(was.app));
  if (!app || !isBlank(app, was)) return;
  const file = to === undefined ? undefined : await getLiveFile(to);
  if (await openAnywhere(id)) return;
  const files = await store("readwrite", LIVE_FILES);
  const now = (await req(files.get(id))) as LiveFile | undefined;
  if (!now || !alone(now)) return;
  await committed(files.delete(id));
  if (file) movePin(id, file.actor ?? file.id);
  notifyLiveFilesChanged();
}

/**
 * Until Dec 30, 2026 a blank stayed as a file was picked in it, with that file's name and page, which aren't its own. Takes them
 * off. Remove on Mar 30, 2027, with its call in records.ts.
 */
export async function unnameBlanks(all: readonly LiveFile[]): Promise<void> {
  const named = all.filter((g) => g.title && alone(g));
  if (!named.length) return;
  const apps = new Map(await Promise.all([...new Set(named.map((g) => g.app))].map(async (id) => [id, await getApp(id)] as const)));
  const blanks = new Set(named.filter((g) => apps.get(g.app) && isBlank(apps.get(g.app)!, g)).map((g) => g.id));
  if (!blanks.size) return;
  const files = await store("readwrite", LIVE_FILES);
  for (const g of (await req(files.getAll())) as LiveFile[]) if (blanks.has(g.id) && alone(g)) files.put({ ...g, title: undefined });
  await done(files.transaction);
  for (const id of blanks) setTabPath(id, undefined);
  notifyLiveFilesChanged();
}
