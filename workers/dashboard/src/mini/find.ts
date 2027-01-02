// Which file an app by itself opens the first time on this device, and the app too where it isn't here yet: as opening it in Alto does
// (files/opening/open-app.ts), its home file or the one used last; one of an
// app that opens on a list of files (alto.extension) that has none here is picked or made (main.tsx).
import { copyOf } from "../../app-moves";
import { loadAccount } from "../account/session";
import { personHere } from "../account/person-here";
import { addRoleApp, loadCatalog, storeApp } from "../apps/catalog/catalog";
import { getApp, listApps } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { openApp } from "../files/opening/open-app";
import { liveFileForLiveWorker } from "../files/opening/open-file";
import { fileAtHost, type AtHost } from "../files/opening/host-file";
import { hostInSentence } from "../files/location";
import { getLiveFile, liveFilesOf, type LiveFile } from "../files/livefile/records";
import { rememberHome } from "../files/livefile/hosts";
import { parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { homeIn } from "../runtime/live-workers/hosts";
import { pressedInAlto } from "../runtime/permissions/first-open";
import { CHAT_ENTRY } from "../apps/catalog/public-apps";
import { knownTrash } from "../files/trash/entries";
import { newOf } from "../files/create";
import { miniOf, type MiniApp } from "./apps";
import { opensHere } from "./opens";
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
  /** `silent`: its host gave no answer, so it is asked again. */
  constructor(message: string, readonly silent = false) {
    super(message);
  }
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
      return `Alto can't reach ${host} right now.`;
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
  /** Only what an app by itself opens (opens.ts): the frame asks the same, and would send what it refuses back here. */
  const own = (file: LiveFile | undefined) => opensHere(app, installed, file);
  const notOwn = () => new NotOpened(`Only your own ${app.name} opens here. Open this one in Alto.`);
  /** The file at `actor` as its host answers for it now: of this app, and for an app that is one file the person's own home file (homeIn). Else why it doesn't open. */
  const atHost = async (actor: string) => {
    const there = await fileAtHost(actor, again);
    if (!("file" in there)) throw new NotOpened(whyNot(there), there.no === "unreachable");
    if (miniOf(there.file.app.did) !== app) throw new NotOpened(`This link is to a file of another app, not of ${app.name}. Open it in Alto.`);
    if (!installed.extension && !homeIn([there.file])) throw notOwn();
    return there;
  };
  if (at.file) {
    const here = await getLiveFile(at.file);
    // A file this device has a record of, by its id here or, from another device, by its LiveWorker's id there.
    const had = here?.app === installed.id ? here : parseLiveWorkerId(at.file) ? (await liveFilesOf(installed.id)).find((g) => g.actor === at.file && !g.actors) : undefined;
    if (had) {
      // Not marked as their own home file here: its host says whether it is, and its word mends the record. One that was only ever opened by a link has no mark yet.
      if (!own(had)) {
        if (!had.actor || !parseLiveWorkerId(had.actor)) throw notOwn();
        await rememberHome(installed.bundleId, (await atHost(had.actor)).host, had.actor);
      }
      return { id: had.id, page: at.page };
    }
    // None yet: only what its host answers for is opened, or kept here at all.
    if (parseLiveWorkerId(at.file)) {
      await loadAccount();
      const who = personHere();
      const there = await atHost(at.file);
      const id = await liveFileForLiveWorker(installed, at.file, "link", there.file.title, who);
      if (homeIn([there.file])) await rememberHome(installed.bundleId, there.host, at.file);
      return { id, page: at.page };
    }
  }
  if (!installed.extension) {
    const id = await openApp(installed.id);
    if (!id) return undefined;
    if (!own(await getLiveFile(id))) throw new NotOpened(`Alto found no ${app.name} of your own to open here. Open it in Alto.`);
    return { id, page: at.page };
  }
  const files = (await liveFilesOf(installed.id)).filter((g) => !g.unlisted && (!g.actor || !knownTrash().has(g.actor)));
  const last = files.sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt))[0];
  return last && { id: last.id };
}

// A second press on New waits for the same file.
let making: Promise<string | null> | undefined;
export const newFile = (app: MiniApp): Promise<string | null> =>
  (making ??= theApp(app)
    .then((installed) => newOf(installed))
    .finally(() => (making = undefined)));

/** A file the app asked to open: here where an app by itself opens it (opens.ts), else in Alto. */
export async function openFile(app: MiniApp, id: string): Promise<void> {
  const [file, installed] = await Promise.all([getLiveFile(id), theApp(app)]);
  if (opensHere(app, installed, file)) openHere(id);
  else window.open(`/apps/${encodeURIComponent(id)}`, "_blank", "noopener");
}
