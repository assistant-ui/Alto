// The Files app: a real app from
// the App Store, and with Browse (apps/browse, the same files as a file manager
// with a sidebar shows them) the only one that may list the user's files across
// apps. It sees where each file is (host, folder, app, name, size, when),
// never its data, which apps are here and what is on Home, and can ask the shell to open one in its own app, rename,
// move, share or delete it, and keep its host's folders and Trash. The
// capability is the shell's to give, by DID: no prompt, no grant in Settings.
// The DID is a did:web on Alto's own domain, so only Alto's key signs a
// bundle that passes as it.
import { addHomePin, changeFavorites, getApp, getFavorites, getHomeLayout, getHomePins, listApps, PIN, pinKey, removeHomePins, type AppSummary, type HomePin } from "./apps";
import { accountsOf } from "./accounts";
import { forkPlan } from "./file-fork";
import { forkFile, forkRefusal } from "./fork";
import { builtListing } from "./hosted";
import { callByDid, fileCopy } from "./backend";
import { accountNow, CloudError, cloudPeople, driveChange, dropCloudTreeCache, filesUnread, FOLDERS, ownCloudTree, peopleComing } from "./cloud";
import { liveWorkerHosts } from "./live-workers/hosts";
import { parseHostInput } from "./live-workers/host-client";
import { CLOUD, purgeAt } from "./live-workers/model";
import { addHost, loadHosts } from "./live-workers/saved-hosts";
import { deleteAsk, leaveAsk, type DeletePrompt } from "./delete-question";
import { canLeave, DEVICE, deleteFile, deleteKind, fileIndex, filesSoFar, findFile, hasHistory, hostsOf, leaveFile, liveFileForLiveWorker, loadFileTree, loadTrash, SESSIONS_UNREAD, mustAnswer, openApp, openHomeFile, purgeFiles, restoreFile, savedName, type HomeFile } from "./files";
import type { FileIndex, TrashedFile } from "../../../../packages/sdk/src/index.ts";
import { createAnyFile, isCloudDraft } from "./picker";
import { notifyLiveFilesChanged, removeAppConfirm, removeAppsConfirm, updateLiveFile, type Eraser } from "./live-files";
import { openWebTarget } from "./open-web-close.ts";
import { removalOf, removeApps } from "./remove-app";
import { isBrowseApp, mayListFiles, slotKeys } from "./public-apps";
import { publisherLabel } from "./publisher";
import { storeOpen } from "./catalog";
import { say, sayWhile } from "./say";
import { fileName } from "./shown-name";
import { STORE_ID } from "./tab-ids";
import { mine } from "./brought";

/**
 * The first build of Browse that lists again while a host is still being asked. An older one shows the first answer as
 * all there is, so it still gets the whole list, once every host has answered or been given up on.
 */
export const BROWSE_ASKS_AGAIN = 10;
/** The first build of Browse that knows which of the cloud's apps are still being asked, and which didn't answer (`filesComing`, `silentDids`). To an older one the cloud isn't in until all are. */
export const BROWSE_PARTS = 52;

/** What the key of an app in alto.files.all() begins with, before its id here. The store's is STORE_ID. */
const APP = "app:";
/** What Browse's New › App opens (alto.files.openInApp()): the shell's New app dialog. `newApp` in alto.files.all() says this shell has it. */
export const NEW_APP = "app:new";
/** What Browse's New › Location opens, before the address typed there. `newLocation` in alto.files.all() says this shell has it. */
export const NEW_LOCATION = "location:";
/** An app on this device, as alto.files.all() lists it. Read by Browse alone (apps/browse/src/files.ts), in no SDK type yet. */
interface ListedApp {
  /** What alto.files.openInApp() opens it by. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  /** Who it is by, as App info says it (publisher.ts). */
  by: string;
  description?: string;
  version?: string;
  added: number;
  /** It is on Home. A file or a folder that is says so too. */
  onHome?: true;
  /** What takes it away: `REMOVE`. A file says so too where that isn't Delete: "leave" is `LEAVE`, "remove" its delete from this device alone. */
  drop: "remove";
  /** It can be forked (`FORK`). */
  forkable?: true;
}

/** The longest Browse shows no files for (Simon, Dec 24): what has answered by then shows, and Browse puts the rest after it. */
const BROWSE_WAIT_MS = 400;

/**
 * alto.files.all(): every file on every host and the hosts' folders, read-only (a draft's `location` says it is one); not
 * the file apps' own (the caller's, `self`, and the other's). With them, the apps here but the file apps, which of it all is
 * on Home, in the grid or the dock, what of it is a favorite, and whether the person has the store (shown in Browse's Applications). `soFar`: what is known within a moment,
 * each host still being asked or out of reach marked. Browse's also names who is in the shared cloud files (cloudPeople);
 * until that is known `peopleComing` says so, and Browse lists again. The cloud's state stays its files' own: Browse keeps
 * what it had of a host still being asked, so a rename or a delete wouldn't show. So `parts` doesn't call the cloud loading
 * once some of its apps' files are in: `filesComing` has the apps, by DID, whose store is still being asked, and
 * `silentDids` the ones whose store didn't answer.
 */
export async function allFiles(self: string, soFar = false, parts = false): Promise<FileIndex & { apps: ListedApp[]; newApp: true; newLocation: true; offHome: true; downloads: true; tools: true; opensHere: true; several: true; favorites: string[]; peopleComing?: true; filesComing?: string[]; silentDids?: string[]; store?: true; account?: { name: string; image?: string; host: string } | null }> {
  // Who is signed in isn't waited for: until that is read the cloud is still being asked too.
  const people = () => {
    const account = accountNow();
    return isBrowseApp(self) && account.status === "signed-in" ? cloudPeople(account.user.id) : undefined;
  };
  // Asked for beside the listing, and read once that is here.
  people();
  const [t, apps, { hidden }, pins, saved, favorites] = await Promise.all([soFar ? filesSoFar(parts, isBrowseApp(self) ? BROWSE_WAIT_MS : undefined) : loadFileTree(), listApps(), getHomeLayout(), getHomePins(), loadHosts(), getFavorites()]);
  const account = accountNow();
  // Not another host's while the cloud's sign-in is unread.
  const first = account.status === "loading" ? undefined : accountsOf(account, saved)[0];
  const named = people();
  const coming = !!named && peopleComing(named) && t.files.some((f) => f.host === CLOUD && f.shared);
  // Of the cloud, only these apps' files aren't in it.
  const late = parts ? t.late : undefined;
  const states = late ? new Map([...t.states].filter(([host]) => host !== CLOUD)) : t.states;
  const index = fileIndex(t.files.filter((f) => f.app.bundleId !== self && !mayListFiles(f.app.bundleId) && !(f.host === DEVICE && removalOf(f.app.id))), liveWorkerHosts().map((h) => h.id), t.folders, apps, states, named?.files);
  const off = new Set(hidden);
  const pinned = new Set(pins.map((p) => p.key).filter((key) => !off.has(key)));
  // A pin names a file by its key, or by its live file here.
  const filesOn = new Set(t.files.filter((f) => [f.key, f.liveFile?.id].some((id) => id && pinned.has(pinKey({ kind: "file", id })))).map((f) => f.key));
  // What takes a file away, where that isn't Delete.
  const drops = new Map(t.files.map((f) => [f.key, canLeave(f) ? ("leave" as const) : deleteKind(f) === "remove" ? ("remove" as const) : undefined]));
  // A favorite that was on this device when it was made one is named by its live file here, as a pin may be.
  const keys = new Map<string, string>(t.files.flatMap((f) => (f.liveFile ? [[`file:${f.liveFile.id}`, `file:${f.key}`]] : [])));
  // And so may a file open in Browse: its key was that until it moved to a host.
  const was = new Map(t.files.flatMap((f) => (f.liveFile && f.liveFile.id !== f.key ? [[f.key, f.liveFile.id] as const] : [])));
  const slots = slotKeys(apps);
  const appOn = (a: AppSummary) => ![a.id, slots.get(a.id)].some((key) => key && off.has(key));
  const onHome = { onHome: true as const };
  return {
    ...index,
    newApp: true,
    newLocation: true,
    offHome: true,
    downloads: true,
    tools: true,
    opensHere: true,
    several: true,
    favorites: [...new Set(favorites.map((id) => keys.get(id) ?? id))],
    ...(coming ? { peopleComing: true as const } : {}),
    ...(late?.size ? { filesComing: [...late] } : {}),
    // At once, whatever is still being asked: an app is coming, silent, or in, never neither.
    ...(late ? { silentDids: [...t.silent!] } : {}),
    ...((await storeOpen()) ? { store: true } : {}),
    // Who the foot of Browse's sidebar names, as the header's menu does: null for a guest, signed in nowhere. `host`: where they are that. Left out while the cloud can't say.
    ...(first ? { account: { name: first.label, host: first.host, ...(first.image ? { image: first.image } : {}) } } : account.status === "signed-out" ? { account: null } : {}),
    files: index.files.map((f) => ({ ...f, ...(filesOn.has(f.key) ? onHome : {}), ...(drops.get(f.key) ? { drop: drops.get(f.key) } : {}), ...(was.has(f.key) ? { was: was.get(f.key) } : {}) })),
    folders: index.folders.map((d) => ({ ...d, ...(pinned.has(pinKey({ kind: "folder", ...d })) ? onHome : {}) })),
    apps: mine(apps)
      .filter((a) => !mayListFiles(a.bundleId) && !removalOf(a.id))
      .map((a) => ({
        key: APP + a.id,
        did: a.bundleId,
        name: a.name,
        by: publisherLabel(a).text,
        ...(a.icon ? { icon: a.icon } : {}),
        ...(a.description ? { description: a.description } : {}),
        ...(a.version ? { version: a.version } : {}),
        added: a.addedAt,
        ...(appOn(a) ? onHome : {}),
        drop: "remove" as const,
        ...(forkRefusal(a) ? {} : { forkable: true as const }),
      })),
  };
}

/** What Browse's Remove from Home opens, before the icon's key without its PIN. `offHome` in alto.files.all() says this shell has it. */
export const OFF_HOME = "off-home:";
/** A thing of Browse's by its id, and a file by its live file here too: what was kept of it may name it so. */
async function namesOf(id: string): Promise<string[]> {
  const live = id.startsWith("file:") ? (await findFile(id.slice("file:".length)).catch(() => undefined))?.liveFile?.id : undefined;
  return [id, ...(live ? [`file:${live}`] : [])];
}
/** The size of each widget Browse took off Home, by the thing's id there: its Undo is Add to Home, which puts it back as it was. */
const sizes = new Map<string, HomePin["view"]>();
/** Takes a file or a folder off Home. */
export async function offHome(id: string): Promise<void> {
  const keys = (await namesOf(id)).map((name) => PIN + name);
  const pins = (await getHomePins()).filter((p) => keys.includes(p.key));
  if (!pins.length) throw new CloudError("not-found", "Its icon wasn't found there. Try again.");
  sizes.set(id, pins[0]!.view);
  await removeHomePins(keys);
}
/** What Home shows a thing as again, once. */
function sizeAgain(id: string): Pick<HomePin, "view"> {
  const view = sizes.get(id);
  sizes.delete(id);
  return view ? { view } : {};
}

/** What Browse's Favorite opens, on and off, before the thing's id there. `favorites` in alto.files.all() says this shell has it. */
export const FAVORITE = "favorite:";
export const UNFAVORITE = "unfavorite:";
export const favorite = async (id: string, on: boolean): Promise<void> => changeFavorites(await namesOf(id), on ? id : undefined);

/** What Browse's Leave opens, before the file's key. `drop: "leave"` on a file in alto.files.all() says it can be left. */
export const LEAVE = "leave:";
/** Alto's own question before something goes, naming the app that asks (delete-question.ts). */
type Ask = (question: Pick<DeletePrompt, "title" | "text" | "action">) => Promise<boolean>;
/** Leaves someone else's file, once the person says yes here: it is off their lists everywhere, and stays with its owner. */
export async function leave(key: string, ask: Ask, erase: Eraser): Promise<void> {
  dropCloudTreeCache();
  const f = await findFile(key);
  if (!f) throw gone();
  if (!canLeave(f)) throw new CloudError("forbidden", `You can't leave ${f.title}.`);
  if (!(await ask(leaveAsk(f.title)))) throw new CloudError("cancelled", "You didn't leave.");
  await leaveFile(f, erase);
}

/** What Browse's Remove app opens, before the app's key. */
export const REMOVE = "remove:";
/** Removes an app from this device as Home does, once the person says yes here to the same question. */
export async function removeListed(key: string, ask: Ask): Promise<void> {
  const app = key.startsWith(APP) ? await getApp(key.slice(APP.length)) : undefined;
  if (!app) throw new CloudError("no-app", "That app is gone.");
  const { local, ...question } = await removeAppConfirm(app);
  if (!(await ask(question))) throw new CloudError("cancelled", "Nothing was removed.");
  void removeSaid([{ id: app.id, local, install: app.install }], [app]);
}
/** Removes them, and says which are still here after all: Browse hears nothing more once it has its answer. Home says why (removeApps). */
async function removeSaid(removals: Parameters<typeof removeApps>[0], apps: AppSummary[]): Promise<void> {
  await removeApps(removals);
  const still = (await Promise.all(apps.map((a) => getApp(a.id)))).flatMap((a) => (a ? [a.name] : []));
  if (still.length) say(`Couldn't remove ${new Intl.ListFormat("en").format(still)}. Home says why.`, true);
}

/** What Browse's Delete and Remove open for several things at once, before their keys as JSON: files alone, or apps alone. `several` in alto.files.all() says this shell has it. */
export const DROP = "drop:";
/** Deletes files, or removes apps, once the person says yes here to one question for them all. Says which couldn't be, by their keys too (`still`): the others went. */
export async function dropListed(list: string, ask: Ask, erase: Eraser): Promise<void> {
  const keys: unknown = JSON.parse(list);
  if (!Array.isArray(keys) || !keys.length || !keys.every((k) => typeof k === "string")) throw new CloudError("bad-request", "Name what to delete.");
  if (keys.some((k: string) => k.startsWith(APP))) {
    const apps = (await listApps()).filter((a) => keys.includes(APP + a.id));
    if (apps.length !== keys.length) throw new CloudError("changed", "One of them is gone. Nothing was removed.");
    const { local, ...question } = await removeAppsConfirm(apps);
    if (!(await ask(question))) throw new CloudError("cancelled", "Nothing was removed.");
    void removeSaid(apps.map((a, i) => ({ id: a.id, local: local[i]!, install: a.install })), apps);
    return;
  }
  dropCloudTreeCache();
  const tree = await loadFileTree(undefined, keys);
  for (const key of keys) mustAnswer(tree, key);
  const files = tree.files.filter((f) => keys.includes(f.key) && !mayListFiles(f.app.bundleId));
  if (files.length !== keys.length) throw new CloudError("changed", "One of them is gone. Nothing was deleted.");
  if (!(await ask(deleteAsk(files)))) throw new CloudError("cancelled", "Nothing was deleted.");
  const failed: HomeFile[] = [];
  for (const f of files) await deleteFile(f, erase).catch(() => failed.push(f));
  if (failed.length) throw new CloudError("failed", `Still there: ${failed.map((f) => f.title).join(", ")}.`, { still: failed.map((f) => f.key) });
}

/** What Browse's Fork opens, before the app's key. `forkable` on an app in alto.files.all() says it can be. */
export const FORK = "fork:";
/** Forks an app by the shell's one fork flow (`flow`: false when the person says no), which asks first and opens the fork. */
export async function forkListed(key: string, flow: (app: AppSummary) => Promise<boolean>): Promise<void> {
  const app = key.startsWith(APP) ? (await listApps()).find((a) => a.id === key.slice(APP.length)) : undefined;
  if (!app) throw new CloudError("no-app", "That app is gone.");
  if (!(await flow(app))) throw new CloudError("cancelled", "Nothing was forked.");
}

/** What Browse's Download a copy opens, before the file's key. `downloads` in alto.files.all() says this shell has it. */
export const DOWNLOAD = "download:";
/** The copies being made, by their file's key: asked for again, a file's starts over, as its host does (app-runner.ts #exportCall). */
const copying = new Map<string, AbortController>();
/**
 * Saves a copy of the person's own cloud file to this device, as a .zip that needs no Alto to read (workers/cloud/export.ts).
 * Answers once it is under way: a large one takes minutes, longer than Browse waits, so Alto itself says so meanwhile, and how it ended.
 */
export async function downloadListed(key: string): Promise<void> {
  const stop = new AbortController();
  // Finding the file can be slow too: a click never goes unanswered.
  let found = () => {};
  const slow = setTimeout(() => (found = sayWhile("Preparing a copy…", () => (stop.abort(), found()))), 500);
  const f = await findFile(key).finally(() => (clearTimeout(slow), found()));
  if (stop.signal.aborted) return;
  if (!f) throw gone();
  if (f.host !== CLOUD || !f.liveWorker) throw new CloudError("unsupported", "Only files in the Alto cloud can be downloaded yet.");
  copying.get(key)?.abort();
  copying.set(key, stop);
  void saveCopy(f.app.bundleId, f.liveWorker, f.title, stop).finally(() => copying.get(key) === stop && copying.delete(key));
}
async function saveCopy(did: string, id: string, title: string, stop: AbortController): Promise<void> {
  const over = sayWhile(`Preparing a copy of ${title}…`, () => stop.abort());
  stop.signal.addEventListener("abort", over);
  try {
    const copy = await fileCopy(did, id, stop.signal);
    const zip = await copy.blob().catch(() => undefined);
    // One cut off by a restart of the file's host ends like a whole one: only a whole .zip ends in its closing record
    // (workers/cloud/zip.ts).
    const end = zip && new DataView(await zip.slice(-22).arrayBuffer());
    if (stop.signal.aborted) return;
    if (!zip || !end || end.byteLength < 22 || end.getUint32(0) !== 0x504b0506) return say(`The download of ${title} was cut off. Try again.`, true);
    saveAs(zip, title);
    // Whether the browser asks first, and what the person answers, no page can know.
    say(`Your browser is saving the copy of ${title}.`);
  } catch (e) {
    if (!stop.signal.aborted) say(`Couldn't download ${title}. ${e instanceof CloudError ? e.message : "Alto's cloud didn't answer. Try again."}`, true);
  } finally {
    over();
  }
}
/** How long a copy stays for the browser to save: Safari may ask the person first, who may be away. It holds it in memory, so a big one goes sooner. */
const saveMs = (zip: Blob) => (zip.size > 100e6 ? 10 : 60) * 60_000;
function saveAs(zip: Blob, title: string) {
  const url = URL.createObjectURL(zip);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").trim() || "File"}.zip`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), saveMs(zip));
}

/** What Browse's Info panel opens for an app's tools, before the app's key. `tools` in alto.files.all() says this shell has it. */
export const TOOLS = "tools:";
/** A tool the app's files serve agents, as Browse shows it. */
interface ListedTool {
  name: string;
  title?: string;
  description?: string;
  /** What the app says calling it does: only reads, or may lose something. */
  does?: "reads" | "destroys";
}
/** The tools the app's build lists (alto.mcpListing): none for an app that serves none. Read from the build, so it starts no file. */
export async function toolsOf(key: string): Promise<{ tools: ListedTool[] }> {
  const app = key.startsWith(APP) ? await getApp(key.slice(APP.length)) : undefined;
  const listing = app && (await builtListing(app));
  return {
    tools: (listing?.tools ?? []).map(({ name, title, description, annotations: a }) => ({
      name,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      ...(a?.readOnlyHint ? { does: "reads" as const } : a?.destructiveHint ? { does: "destroys" as const } : {}),
    })),
  };
}

/** Browse's New › Location: off to the sign-in of the host at this address, and back to where the person was once it's added. */
export async function addLocation(address: string): Promise<void> {
  const typed = parseHostInput(address);
  if (!typed) throw new CloudError("no-host", "Type the server's address, like home.example.com.");
  const id = new URL(typed.origin).host;
  if ((await loadHosts()).hosts.some((h) => h.id === id)) throw new CloudError("exists", `${id} is already one of your locations.`);
  try {
    await addHost(address, location.pathname);
  } catch (e) {
    throw new CloudError("no-host", e instanceof Error ? e.message : String(e));
  }
}

/** alto.files.openInApp(key): the live file to open, for a file alto.files.all() listed; for an app, what opening it from Home opens. */
export async function liveFileToOpen(key: string): Promise<string | undefined> {
  if (key.startsWith(APP)) {
    const id = key.slice(APP.length);
    if (id === STORE_ID) return id;
    if (!(await getApp(id))) throw new CloudError("no-app", "That app is gone.");
    const tab = await openApp(id);
    if (!tab) throw new CloudError("cancelled", "Nothing was opened.");
    return tab;
  }
  const f = await findFile(key);
  return f && openHomeFile(f);
}

/** alto.files.closeOpenWeb(key): closes a file alto.files.all() listed as open to the web. False when it's gone. */
export async function closeOpenWebOf(key: string): Promise<boolean> {
  // By the file's app's DID, whether the app is on this device or not: the cloud closes it without a build.
  const tree = await loadFileTree([], [key]);
  mustAnswer(tree, key);
  const target = openWebTarget(tree.files, key);
  if (!target) return false;
  if (target !== "closed") await callByDid(target.did, target.liveWorker, "_openweb", { open: false });
  return true;
}


/** What Browse opens a thing in Trash by, before its key: one `opens` in alto.files.trash() says can be. */
export const IN_TRASH = "trashed:";
/** An agent session's icon, as the icons apps get are: with the image in the address, since an app can't read Alto's own files. */
const sessionIcon = async () => {
  const svg = await fetch("/icons/agents.svg").then((r) => (r.ok ? r.text() : undefined)).catch(() => undefined);
  return svg && `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

const DOES = { trash: "moves it to Trash", delete: "deletes it for good", remove: "removes it from Files on this device" };
const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const gone = () => new CloudError("no-file", "That file is gone.");

/** What the Files app may do to the files it lists (alto.files.*), given the shell's eraser and Share sheet. */
interface FilesOps {
  erase: Eraser;
  /** Opens the shell's Share sheet on a cloud file of an app on this device, a draft once it is saved. */
  share(appId: string, liveWorker: string, title: string): Promise<void>;
  /** Opens the shell's History sheet on a file the person owns, on a host that keeps its history. */
  history(appId: string, liveWorker: string, title: string): void;
  /** Opens a live file in its app's tab. */
  open(liveFile: string): void;
  /** Alto's own question to the file's owner before a copy of it goes into `fork`, a fork of its app. */
  askFork(fork: AppSummary, fileName: string): Promise<boolean>;
  /** Alto's own question before the app's delete of a file. */
  askGone: Ask;
}

/** A cloud file the user owns, which their Drive names and places; or the reason it isn't. */
function owned(f: HomeFile, what: string): string {
  if (f.host !== CLOUD || !f.liveWorker || f.workspace) throw new CloudError("unsupported", `Files on ${f.host === DEVICE ? "this device" : f.host} can't be ${what} yet.`);
  if (f.role !== "owner" || f.install) throw new CloudError("forbidden", `Only its owner can ${what === "moved" ? "move" : "rename"} ${f.title}.`);
  return f.liveWorker;
}

/**
 * alto.files.rename / move / delete / share / history / fork / trash / restore / emptyTrash / addToHome, and folders (mkdir, folder,
 * rmdir), for the Files app only. A file is named by the key alto.files.all() gave it. Throws a CloudError the app shows.
 * `own`: any other app, on one of its own files (src/lib/sandbox.ts gives its key): rename, move, delete and share alone.
 */
export async function filesChange(self: string, msg: Record<string, unknown>, ops: FilesOps, own = false): Promise<Record<string, unknown>> {
  const op = str(msg.op);
  // alto.files.purge, in SDKs up to 0.0.5: it named a file by its key alone, so not which deletion the person had seen.
  if (op === "purge") throw new CloudError("unsupported", "This version of the app can't delete from Trash any more. Nothing was deleted. Update the app, or use Trash in Alto's sidebar.");
  if (op === "trash" || op === "restore" || op === "empty") {
    // What changes Trash reads it afresh.
    const now = op === "trash" ? undefined : await loadFileTree([]);
    if (now?.states.has(CLOUD)) throw filesUnread();
    const { trash, sessionsUnread } = now ?? (await loadTrash());
    const unread = () => new CloudError("unreachable", SESSIONS_UNREAD);
    if (op === "trash") {
      const agents = trash.some((t) => t.session) ? await sessionIcon() : undefined;
      // `opens`: an agent session is read in Trash too, on its page in Agents. Read by Browse alone, in no SDK type yet.
      const list: (TrashedFile & { opens?: true })[] = trash
        .filter((t) => t.app.bundleId !== self)
        .map((t) => ({
          key: t.key,
          title: t.title,
          app: { did: t.app.bundleId, name: t.app.name, ...((t.session ? agents : t.app.icon) ? { icon: t.session ? agents : t.app.icon } : {}) },
          ...(t.session ? { opens: true as const } : {}),
          host: CLOUD,
          deleted: t.deleted,
          purgeAt: purgeAt(t.deleted),
        }));
      // Said with the list (alto.files.trash() gives the app this very array), in no SDK type yet: Browse and Files read it.
      return { files: sessionsUnread ? Object.assign(list, { sessionsUnread: SESSIONS_UNREAD }) : list };
    }
    if (op === "empty") {
      // Empty Trash: every file in it, for good. `files`: the ones the person was shown (key and when deleted); only
      // those go, and none when one of them changed since (restored, or deleted again).
      const all = trash.filter((t) => t.app.bundleId !== self);
      const shown = Array.isArray(msg.files) ? (msg.files as { key?: unknown; deleted?: unknown }[]) : undefined;
      if (shown && shown.some((s) => !all.some((t) => t.key === s?.key && t.deleted === s?.deleted))) {
        throw new CloudError("changed", "Trash changed since it was listed. Nothing was deleted.");
      }
      // All of it, by an app that doesn't say what it showed: not while some of it is unread.
      if (!shown && sessionsUnread) throw unread();
      await purgeFiles(shown ? all.filter((t) => shown.some((s) => s.key === t.key)) : all);
      return {};
    }
    const t = trash.find((x) => x.key === msg.key);
    if (!t) throw sessionsUnread ? unread() : gone();
    await restoreFile(t);
    return {};
  }
  if (op === "mkdir" || op === "folder" || op === "rmdir") {
    if (msg.host !== CLOUD) throw new CloudError("unsupported", "Only the Alto cloud keeps folders yet.");
    const look = { ...(str(msg.color) !== undefined ? { color: msg.color } : {}), ...(str(msg.icon) !== undefined ? { icon: msg.icon } : {}) };
    const r = await driveChange(
      op === "mkdir"
        ? { op, name: msg.name, parent: str(msg.parent) ?? "", ...look }
        : op === "folder"
          ? { op, id: msg.id, ...(msg.name !== undefined ? { name: msg.name } : {}), ...(str(msg.parent) !== undefined ? { parent: msg.parent } : {}), ...look }
          : { op, id: msg.id },
    );
    return r.folder ? { folder: { ...r.folder, host: CLOUD } } : {};
  }
  if (op === "home") {
    // Add to Home: an icon there for a file (by its key) or a folder (by its host and id), which opens it (apps.ts
    // HomePin). Home keeps its name and where it is, nothing of what is in it. `added`: false when it was there already.
    if (typeof msg.id === "string") {
      const host = str(msg.host) ?? CLOUD;
      const { hostFolders, unread } = await ownCloudTree(FOLDERS);
      if (unread) throw filesUnread([host]);
      const folder = hostFolders.find((d) => d.host === host && d.id === msg.id);
      if (!folder) throw new CloudError("no-folder", "That folder is gone.");
      return { added: await addHomePin({ kind: "folder", id: folder.id, host, name: folder.name, look: { color: folder.color, icon: folder.icon }, ...sizeAgain(`folder:${host}:${folder.id}`) }) };
    }
    const f = await findFile(msg.key);
    if (!f || f.app.bundleId === self) throw gone();
    return { added: await addHomePin({ kind: "file", id: f.key, name: savedName(f), app: f.app.bundleId, ...sizeAgain(`file:${f.key}`) }) };
  }
  if (op === "new") {
    // The shell's New dialog, at the Files app's host and folder; the user picks the app. Opens it in that app.
    const made = await createAnyFile({ host: str(msg.host) ?? CLOUD, folder: str(msg.folder) ?? "" });
    if (!made) throw new CloudError("cancelled", "No file was made.");
    ops.open(await liveFileForLiveWorker(made.app, made.id, "new", made.title));
    return {};
  }
  // The name the Files app showed is checked against the cloud's names now, not a listing from moments ago.
  if (typeof msg.from === "string") dropCloudTreeCache();
  const tree = await loadFileTree(hostsOf(msg.key), typeof msg.key === "string" ? [msg.key] : undefined);
  mustAnswer(tree, msg.key);
  const all = tree.files;
  const f = all.find((x) => x.key === msg.key && (x.app.bundleId === self) === own);
  if (!f) throw gone();
  // The Files app says what it showed: the name it asked about, and when the file was opened (a file on this device).
  // When that's no longer this file (renamed elsewhere, or a new file that took a deleted one's id), nothing happens.
  if (typeof msg.from === "string" && msg.from !== f.title) throw new CloudError("changed", `That file is called ${f.title} now. Nothing was done.`);
  if (typeof msg.at === "number" && !f.liveWorker && f.liveFile && f.liveFile.createdAt > msg.at) throw gone();
  switch (op) {
    case "rename": {
      if (!f.liveWorker && f.liveFile && !f.workspace) {
        // This device keeps no folders: a name unique among its files.
        const name = str(msg.name)?.replace(/\s+/g, " ").trim().slice(0, 120) ?? "";
        if (!name || /[/\\]/.test(name)) throw new CloudError("bad-name", 'Give it a name, without "/" or "\\".');
        const shown = fileName(name) ?? name;
        const taken = all.some((x) => x.host === DEVICE && x.key !== f.key && x.title.toLowerCase() === shown.toLowerCase());
        if (taken) throw new CloudError("name-taken", `There's already "${shown}" on this device.`);
        await updateLiveFile(f.liveFile.id, { title: name });
        return { title: name };
      }
      const id = owned(f, "renamed");
      // The Drive checks the name again as it writes, the saved one: another change may have landed since the read above.
      const r = await driveChange({ op, app: f.app.bundleId, id, name: msg.name, ...(typeof msg.from === "string" ? { from: savedName(f) } : {}) });
      // Its tab and Home show the new name too, and every list is read again: one never opened here has only those.
      if (f.liveFile && r.file) await updateLiveFile(f.liveFile.id, { title: r.file.name });
      else notifyLiveFilesChanged();
      return { title: r.file?.name };
    }
    case "move": {
      const id = owned(f, "moved");
      const r = await driveChange({ op, app: f.app.bundleId, id, folder: str(msg.folder) ?? "", ...(typeof msg.from === "string" ? { from: savedName(f) } : {}) });
      // A draft is saved there, maybe under the next free name.
      if (f.draft && f.liveFile && r.file) await updateLiveFile(f.liveFile.id, { title: r.file.name });
      return {};
    }
    case "delete": {
      // Owner: Trash in the cloud, for good elsewhere; anyone else: off their view here (the file stays).
      const kind = deleteKind(f);
      // `expect`: what the caller's own question said Delete does (the start page's; Files builds before Dec 18, 2026).
      // When that's no longer so, nothing happens. With none, the shell asks here, saying what it does to this file.
      if (msg.expect !== undefined && msg.expect !== kind) throw new CloudError("changed", `${f.title} changed: deleting it now ${DOES[kind]}. Nothing was done.`, { kind });
      if (msg.expect === undefined && !(await ops.askGone(deleteAsk([f])))) throw new CloudError("cancelled", "Nothing was deleted.");
      await deleteFile(f, ops.erase);
      return { kind };
    }
    case "share": {
      if (f.host !== CLOUD || !f.liveWorker || f.workspace || f.install) throw new CloudError("unsupported", "Only files in the Alto cloud are shared with people yet.");
      // Throws while the cloud can't say whether it is a draft. What then opens isn't waited for: the person takes their time.
      await isCloudDraft(f.liveWorker);
      void ops.share(f.app.id, f.liveWorker, savedName(f));
      return {};
    }
    case "history": {
      // The host holds to it too (workers/cloud/history.ts).
      if (!hasHistory(f) || !f.liveWorker) throw new CloudError("unsupported", `Alto shows you no history of ${f.title}.`);
      ops.history(f.app.id, f.liveWorker, f.title);
      return {};
    }
    case "fork": {
      // A copy on the file's host: a duplicate, or into an installed fork of its app once its owner says yes here.
      const plan = forkPlan(f, await listApps(), msg.into);
      if ("error" in plan) throw new CloudError(plan.error, plan.message);
      if (plan.into && !(await ops.askFork(plan.into, f.title))) throw new CloudError("cancelled", "Nothing was copied.");
      const copy = await forkFile(f.app.id, plan.liveWorker, plan.into?.id);
      dropCloudTreeCache();
      return { title: copy.title };
    }
  }
  throw new CloudError("bad-request", "Not something Files can do.");
}
