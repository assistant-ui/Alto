// Which file an app by itself opens the first time on this device, and the app too where it isn't here yet: as opening it in Alto does
// (files/opening/open-app.ts), its home file or the one used last; one of an
// app that opens on a list of files (alto.extension) that has none here is picked or made (main.tsx).
import { copyOf } from "../../app-moves";
import { addRoleApp, loadCatalog, storeApp } from "../apps/catalog/catalog";
import { getApp, listApps } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { openApp } from "../files/opening/open-app";
import { liveFileForLiveWorker } from "../files/opening/open-file";
import { getLiveFile, liveFilesOf } from "../files/livefile/records";
import { parseLiveWorkerId } from "../lib/live-workers/model";
import { pressedInAlto } from "../lib/first-open";
import { CHAT_ENTRY } from "../lib/public-apps";
import { knownTrash } from "../files/trash/entries";
import { newOf } from "../files/create";
import type { MiniApp } from "./apps";
import { openHere } from "./wanted";

/** The app here, added from the store where it isn't. Its address or its icon is the person's press for it. */
export async function theApp(app: MiniApp): Promise<InstalledApp> {
  const here: AppSummary | undefined = copyOf(await listApps(), app.did) ?? (app.did === CHAT_ENTRY.id ? await addRoleApp(CHAT_ENTRY) : await fromStore(app));
  await pressedInAlto(here.id);
  return (await getApp(here.id))!;
}
async function fromStore(app: MiniApp): Promise<AppSummary> {
  const listed = (await loadCatalog()).find((c) => c.id === app.did);
  if (!listed) throw new Error(`${app.name} isn't in the store right now.`);
  return storeApp(listed);
}

export async function findFile(app: MiniApp, at: { file?: string; page?: string }): Promise<{ id: string; page?: string } | undefined> {
  const installed = await theApp(app);
  if (at.file) {
    const here = await getLiveFile(at.file);
    if (here?.app === installed.id) return { id: here.id, page: at.page };
    // From another device: its file goes by its LiveWorker's id there.
    if (parseLiveWorkerId(at.file)) return { id: await liveFileForLiveWorker(installed, at.file), page: at.page };
  }
  if (!installed.extension) {
    const id = await openApp(installed.id);
    return id ? { id, page: at.page } : undefined;
  }
  const files = (await liveFilesOf(installed.id)).filter((g) => !g.actor || !knownTrash().has(g.actor));
  const last = files.sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt))[0];
  return last && { id: last.id };
}

export const newFile = async (app: MiniApp): Promise<string | null> => newOf(await theApp(app));

/** A file the app asked to open: here where it is the app's own, else in Alto. */
export async function openFile(app: MiniApp, id: string): Promise<void> {
  const [file, installed] = await Promise.all([getLiveFile(id), theApp(app)]);
  if (file?.app === installed.id) openHere(id);
  else window.open(`/apps/${encodeURIComponent(id)}`, "_blank", "noopener");
}
