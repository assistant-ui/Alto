// Which file an app by itself opens the first time on this device, and the app too where it isn't here yet: as opening it in Alto does
// (files/opening/open-app.ts), its home file or the one used last; one of an
// app that opens on a list of files (alto.extension) that has none here is picked or made (main.tsx).
import { copyOf } from "../../app-moves";
import { addRoleApp, loadCatalog, storeApp } from "../apps/catalog/catalog";
import { getApp, listApps } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { openApp } from "../files/opening/open-app";
import { liveFileForLiveWorker } from "../files/opening/open-file";
import { fileAtHost, type AtHost } from "../files/opening/host-file";
import { hostInSentence } from "../files/location";
import { getLiveFile, liveFilesOf } from "../files/livefile/records";
import { parseLiveWorkerId } from "../lib/live-workers/model";
import { pressedInAlto } from "../lib/first-open";
import { CHAT_ENTRY } from "../lib/public-apps";
import { knownTrash } from "../files/trash/entries";
import { newOf } from "../files/create";
import { miniOf, type MiniApp } from "./apps";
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

/** The file the address names can't be opened here: said in the app's place, with the address kept, so nothing else opens under it. No fault of Alto's, so nothing is filed. */
export class NotOpened extends Error {
  readonly said = true;
}
/** Why a host's file isn't opened, for the person. */
function whyNot(there: Exclude<AtHost, { file: unknown }>): string {
  const host = hostInSentence(there.host);
  switch (there.no) {
    case "sign-in":
      return "Sign in to open this file.";
    case "add-host":
      return `This file is on ${host}, and this device isn't signed in there. Add ${host} in Alto, then open this link again.`;
    case "unreachable":
      return `Alto can't reach ${host} right now. The file may well be there.`;
    case "refused":
      return `${host} no longer takes this device's sign-in. Sign in to it again in Alto.`;
    case "unavailable":
      return "The Alto cloud is not available here.";
    case "missing":
      return `Nothing at this link on ${host}, or it isn't yours.`;
    default:
      return there.no satisfies never;
  }
}

/** `again`: after a try that failed. An address that names a file on a host opens that file or says why not (NotOpened): never another in its place. */
export async function findFile(app: MiniApp, at: { file?: string; page?: string }, again = false): Promise<{ id: string; page?: string } | undefined> {
  const installed = await theApp(app);
  if (at.file) {
    const here = await getLiveFile(at.file);
    if (here?.app === installed.id) return { id: here.id, page: at.page };
    // From another device: its file goes by its LiveWorker's id there. Its host says whose app it is of: only this app's is opened, or kept here at all.
    if (parseLiveWorkerId(at.file)) {
      const had = (await liveFilesOf(installed.id)).find((g) => g.actor === at.file && !g.actors);
      if (had) return { id: had.id, page: at.page };
      const there = await fileAtHost(at.file, again);
      if (!("file" in there)) throw new NotOpened(whyNot(there));
      if (miniOf(there.file.app.did) !== app) throw new NotOpened(`This link is to a file of another app, not of ${app.name}. Open it in Alto.`);
      // An app that is one file shows no file's name: somebody else's would pass for the person's own.
      if (!installed.extension && there.file.role !== "owner") throw new NotOpened(`This link is to somebody else's ${app.name}. Open it in Alto.`);
      return { id: await liveFileForLiveWorker(installed, at.file, "link", there.file.title), page: at.page };
    }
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
