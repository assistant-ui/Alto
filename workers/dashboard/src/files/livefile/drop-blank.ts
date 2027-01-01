// Blanks go from this device (blank.ts), apart from what says which file is one: an app by itself starts without this.
import { firstPartyDids, newApp } from "../../../app-moves";
import { getApp } from "../../apps/records/store";
import { LIVE_FILES, committed, done, req, store } from "../../platform/storage/db";
import { movePin } from "../../shell/sidebar/pinned";
import { getTabPath, openAnywhere, setTabPath } from "../../shell/tabs/tabs";
import { alone, isBlank, untouched } from "./blank";
import { getLiveFile, notifyLiveFilesChanged, type LiveFile } from "./records";

/** Of one of Alto's own apps: none of those had files on this device before it had them on hosts. Another publisher's may have, and its file here then looks like a blank. */
const ours = (g: LiveFile) => !!newApp(firstPartyDids(g.did)[0]!);

/** File `to` took the place of `id`, if that was a blank, or untouched: it goes from this device, and its pin is that file's. Another window may ask on it still: then it stays, and so does another publisher's. */
export async function dropBlank(id: string, to?: string): Promise<void> {
  const was = await getLiveFile(id);
  const app = was && (await getApp(was.app));
  if (!app || !(isBlank(app, was) || untouched(was))) return;
  const file = to === undefined ? undefined : await getLiveFile(to);
  if (await openAnywhere(id)) return;
  const files = await store("readwrite", LIVE_FILES);
  const now = (await req(files.get(id))) as LiveFile | undefined;
  if (!now || !((alone(now) && !now.title) || untouched(now)) || !ours(now)) return;
  await committed(files.delete(id));
  if (file) movePin(id, file.actor ?? file.id);
  notifyLiveFilesChanged();
}

/**
 * Until Dec 30, 2026 a blank stayed as a file was picked in it, with that file's name and page, which aren't its own. Takes them
 * off, the name for Alto's own apps alone, and none a person gave. Remove on Mar 30, 2027, with its call in records.ts.
 */
export async function unnameBlanks(all: readonly LiveFile[]): Promise<void> {
  const named = all.filter((g) => (g.title || getTabPath(g.id)) && alone(g));
  if (!named.length) return;
  const apps = new Map(await Promise.all([...new Set(named.map((g) => g.app))].map(async (id) => [id, await getApp(id)] as const)));
  const blanks = new Set(named.filter((g) => apps.get(g.app) && isBlank(apps.get(g.app)!, g)).map((g) => g.id));
  if (!blanks.size) return;
  for (const id of blanks) setTabPath(id, undefined);
  const files = await store("readwrite", LIVE_FILES);
  for (const g of (await req(files.getAll())) as LiveFile[]) if (blanks.has(g.id) && g.title && !g.named && alone(g) && ours(g)) files.put({ ...g, title: undefined });
  await done(files.transaction);
  notifyLiveFilesChanged();
}
