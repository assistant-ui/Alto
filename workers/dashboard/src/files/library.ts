// The Files app: a real app from
// the App Store, and with Browse (the same files as a file manager
// with a sidebar shows them) the only one that may list the user's files across
// apps. It sees where each file is (host, folder, app, name, size, when),
// never its data, which apps are here and what is on Home, and can ask the shell to open one in its own app, rename,
// move, share or delete it, and keep its host's folders and Trash. The
// capability is the shell's to give, by DID: no prompt, no grant in Settings.
// The DID is a did:web on Alto's own domain, so only Alto's key signs a
// bundle that passes as it.
import { saveName } from "alto-ui/save-name";
import { drawn } from "../runtime/sandbox/picture";
import { addHomePin, appOnHome, forgetFavorites, oldFavorites, removeHomePins } from "../shell/home/actions";
import { getApp, listApps } from "../apps/records/store";
import { getHomeLayout, getHomePins, PIN, pinKey, type HomePin, type SavedHome } from "../shell/home/layout";
import { sourceLabel, type AppSummary, type InstalledApp } from "../apps/records/model";
import { copiesOf, copyOf } from "../../app-moves";
import { accountsOf } from "../account/identity/host-accounts";
import { forkPlan } from "./file-fork";
import { forkFile, forkRefusal } from "../apps/fork/fork";
import { worksOutside } from "../../../../packages/protocol/src/works-outside";
import { appFileText, builtListing, builtFiles, type BuiltFile } from "../apps/bundles/contents";
import { DEPENDENCIES_PATH, parseDependencies, type Dependency } from "../../../../packages/app-bundle/src/swbn/dependency-list";
import { callByDid, fileCopy } from "../runtime/live-workers/calls";
import { backendApp } from "../runtime/backend/app";
import { fileTitle } from "../runtime/live-workers/files";
import { accountNow, loadAccount } from "../account/session";
import { CloudError } from "../platform/cloud/request";
import { cloudSignIn, liveWorkerHosts } from "../runtime/live-workers/hosts";
import { parseHostInput } from "../runtime/live-workers/host-client";
import { CLOUD, purgeAt } from "../../../../packages/protocol/src/live-workers";
import { addHost, loadHosts } from "../runtime/live-workers/saved-hosts";
import { listDevApps, promotedApp } from "../developer/dev-store";
import { deleteAsk, leaveAsk, type DeletePrompt } from "./trash/delete-question";
import { openApp } from "./opening/open-app";
import type { FileIndex, TrashedFile } from "../../../../packages/sdk/src/index.ts";
import type { ShellRequestOp, ShellRequestOpReply } from "../../../../packages/sdk/src/page/shell-request-shapes.ts";
import { createAnyFile, isCloudDraft, sandboxed, type Tried } from "./picker/picker";
import { pinBefore, pinnedId, pinOf, readPinned, setPinned } from "../shell/sidebar/pinned";
import { getLiveFile, notifyLiveFilesChanged, updateLiveFile } from "./livefile/records";
import { removeAppConfirm, removeAppsConfirm, type Eraser } from "./livefile/remove";
import { openWebTarget } from "./sharing/open-web-close.ts";
import { removalOf, removeSaid } from "../apps/records/remove-app";
import { triedInCloud } from "./trying/try-files";
import { isBrowseApp, mayListFiles, neverOnHome, slotKeys } from "../apps/catalog/public-apps";
import { AI_GATEWAY_DETAIL, atprotoDetail, CAPABILITIES, declaredBy, GITHUB_WRITE_DETAIL, grantsOf, isCapability, PROVIDERS, setGrant, type Capability, type Grant } from "../runtime/permissions/permissions";
import { loadCloudAi } from "../runtime/capabilities/ai-account";
import { limitOf, localSpent, setLimit } from "../runtime/capabilities/ai-budget";
import { formatLimit, formatMicros, LIMIT_PRESETS, MAX_LIMIT, parseLimit, type SpendLimit } from "../../../../packages/ai/src/limits";
import { loadRoles } from "../account/roles-account";
import { loadCloudConnections } from "../account/connections/connections-account";
import { pictureOf } from "../components/icon-set";
import { checkOther, PUBLISHER, listedAs, OTHER, otherBuild, otherLists, otherOnHome, otherSays, othersOf, type OtherApp } from "../apps/catalog/other-apps";
import { publisherLabel } from "../apps/catalog/publisher";
import { declares } from "../../../../packages/app-bundle/src/swbn/manifest";
import { PERMISSIONS } from "./permissions-key";
import { PERMISSIONS as RULES } from "../../../../packages/app-bundle/src/swbn/permissions";
import { say, sayWhile } from "../shell/panels/say";
import { fileName, quotedName } from "../../../../packages/protocol/src/shown-name";
import { mine } from "../apps/records/brought";
import { channelOptions, currentChannel, feedUrl, followedAddress, takesUpdates, updateMode, updateStatus } from "../apps/updates/feed";
import { checkForUpdate, setChannel, setUpdateMode } from "../apps/updates/check";
import { installUpdate } from "../apps/updates/now";
import { releaseLabel } from "../../../../packages/app-bundle/src/swbn/release";
import type { UpdateMode } from "../../../../packages/app-bundle/src/swbn/updates";
import { servesMcp } from "../apps/bundles/manifest";
import { DEVICE } from "./location";
import { savedName, type HomeFile } from "./listing/entries";
import { fileIndex } from "./listing/file-index";
import { liveFileForLiveWorker, openHomeFile } from "./opening/open-file";
import type { TrashFile } from "./trash/entries";
import { deleteFolder, type AskFolder } from "./trash/delete-folder";
import { canLeave, deleteFile, deleteFiles, leaveFile, notDeleted, purgeFiles, restoreFile } from "./trash/actions";
import { deleteKind } from "./trash/delete-kind";
import { filesSoFar, findFile, hostsOf, loadFileTree, loadTrash, SESSIONS_UNREAD, mustAnswer } from "./listing/tree";
import { filesUnread } from "./listing/unread";
import { cloudPeople, peopleComing } from "./listing/cloud-tree";
import { ownCloudFolders } from "./listing/own-cloud";
import { driveChange, dropCloudTreeCache } from "./listing/cloud-cache";
import { keptForm, nameKey, wholeCharacters } from "../../../../packages/protocol/src/file-names";

/**
 * The first build of Browse that lists again while a host is still being asked. An older one shows the first answer as
 * all there is, so it still gets the whole list, once every host has answered or been given up on.
 */
export const BROWSE_ASKS_AGAIN = 10;
/** The first build of Browse that knows which of the cloud's apps are still being asked, and which didn't answer (`filesComing`, `silentDids`). To an older one the cloud isn't in until all are. */
export const BROWSE_PARTS = 52;

/** What the key of an app in alto.files.all() begins with, before its id here. */
const APP = "app:";
/** What Browse's New › App opens (alto.files.openInApp()): the shell's New app dialog. `newApp` in alto.files.all() says this shell has it. */
export const NEW_APP = "app:new";
/** What Browse's New › Location opens, before the address typed there. `newLocation` in alto.files.all() says this shell has it. */
export const NEW_LOCATION = "location:";
/** An app on this device, as alto.files.all() lists it. Read by Browse, and its name by Files, in no SDK type yet. */
interface ListedApp {
  /** What alto.files.openInApp() opens it by. */
  key: string;
  did: string;
  name: string;
  icon?: string;
  /** Who it is by, as App info says it. */
  by: string;
  description?: string;
  version?: string;
  /** Alto checked that its publisher signed it, and the publisher's name is proven (the publisher's `check`). */
  verified?: true;
  /** The host its build is read from, for one that isn't kept here whole. */
  servedBy?: string;
  /** Where it came from, as App info says it: a DID, else in words. */
  source: string;
  /** The store's category for it, null for an app the store doesn't list. Left out while the store's list can't be read. */
  category?: string | null;
  /** Where it is from: the store's catalog, the repository, a draft made here, a build pushed to here, a fork, a file or an address. Left out while the lists can't be read. */
  from?: From;
  added: number;
  /** It is on Home. A file or a folder that is says so too. */
  onHome?: true;
  /** Home has no icon for it, and none can be put there (neverOnHome). */
  tucked?: true;
  /** What takes it away: `REMOVE`. A file says so too where that isn't Delete: "leave" is `LEAVE`, "remove" its delete from this device alone. */
  drop: "remove";
  /** It can be forked (`FORK`). */
  forkable?: true;
  /** It works with an outside service, so its files' data can't be exported. As the build here says; the file's own has the last word. */
  noExport?: true;
  /** Whether it opens on a start page, where a file is picked or made. */
  startPage: boolean;
  /** It has a sandbox: its code, and a copy to try where it has one (`SANDBOX`). */
  sandbox?: true;
}

type From = "catalog" | "repo" | "draft" | "dev" | "fork" | "file" | "link";
/** Where an app that neither list has is from. */
const FROM: Readonly<Record<NonNullable<AppSummary["source"]>["kind"], From>> = { file: "file", push: "dev", dev: "dev", fork: "fork", url: "link", did: "link" };

/** What the key of a draft in alto.files.all() begins with, before its id: an app being made here. Its page opens it. */
export const DRAFT = "draft:";
/** A draft, as alto.files.all() lists it. Read by Browse alone, in no SDK type yet. */
interface ListedDraft {
  key: string;
  name: string;
  icon?: string;
  /** When it was last changed. */
  edited: number;
  /** It was added to Alto, so it is among the apps too. */
  added?: true;
}

/** The longest Browse shows no files for (Simon, Dec 24): what has answered by then shows, and Browse puts the rest after it. */
const BROWSE_WAIT_MS = 400;

/** How the apps here are listed: whether one's icon is on Home, its row in Library, and whether a draft was added as one of them. `read`: the lists that say where one is from. */
function appRows(apps: AppSummary[], home: SavedHome, read: Awaited<ReturnType<typeof otherLists>>["read"], drafts: Awaited<ReturnType<typeof listDevApps>> | undefined) {
  const installed = new Set(apps.map((a) => a.id));
  const promoted = new Map(drafts?.map((d) => [d, promotedApp(d, installed)]));
  const made = new Set(promoted.values());
  const listing = listedAs(read);
  const off = new Set(home.hidden);
  const slots = slotKeys(copiesOf(apps));
  const on = (a: AppSummary, never = neverOnHome(a)) => !never && ![a.id, slots.get(a.id)].some((key) => key && off.has(key));
  const fromOf = (a: AppSummary): Pick<ListedApp, "from" | "category"> => {
    const listed = listing(a);
    const from = listed?.from ?? (made.has(a.id) ? "draft" : listed && a.source && FROM[a.source.kind]);
    return { ...(from ? { from } : {}), ...(listed ? { category: listed.category } : {}) };
  };
  const row = (a: AppSummary): ListedApp => {
    const publisher = publisherLabel(a);
    const never = neverOnHome(a);
    return {
      key: APP + a.id,
      did: a.bundleId,
      name: a.name,
      by: publisher.text,
      // The ✓ in `by` as Alto says it, not as a name might: Browse draws it.
      ...(publisher.check ? { verified: true as const } : {}),
      ...(a.icon ? { icon: a.icon } : {}),
      ...(a.description ? { description: a.description } : {}),
      ...(a.version ? { version: a.version } : {}),
      ...(a.bundleUrl ? { servedBy: new URL(a.bundleUrl).host } : {}),
      source: sourceLabel(a),
      ...fromOf(a),
      added: a.addedAt,
      // A file-based one opens on its start page, any other on its file or itself (whereAppOpens).
      startPage: !!a.extension,
      ...(on(a, never) ? { onHome: true as const } : never ? { tucked: true as const } : {}),
      drop: "remove" as const,
      ...(forkRefusal(a) ? {} : { forkable: true as const }),
      ...(worksOutside(a) ? { noExport: true as const } : {}),
      // An app at its own address has no build to read.
      ...(a.remote ? {} : { sandbox: true as const }),
    };
  };
  return { on, row, promoted };
}

/**
 * The app `did` as Library lists it, here or not: what the panel beside Explore is about.
 * `coming`: the lists that say more of it are still being read. With no `app`, nothing here tells of it.
 */
export async function appRow(did: string): Promise<{ app?: ListedApp | (OtherApp & { away: true }); coming: boolean }> {
  const [apps, home, others, drafts] = await Promise.all([listApps(), getHomeLayout(), otherLists(), listDevApps()]);
  const here = mine(apps).filter((a) => !removalOf(a.id));
  const one = copyOf(here, did);
  const other = one ? undefined : othersOf(others.read, here, home).find((o) => o.did === did);
  return {
    ...(one ? { app: appRows(apps, home, others.read, drafts).row(one) } : other ? { app: { ...other, away: true as const } } : {}),
    coming: !!others.coming,
  };
}

/** What Library, and the panel beside Explore, ask of one app: a key that says what, before the app's own. Undefined for any other key. `pressed`: by the person's own press. */
export async function appSays(key: string, pressed: boolean): Promise<object | undefined> {
  const of = (what: string) => (key.startsWith(what) ? key.slice(what.length) : undefined);
  const says: [string, (of: string) => Promise<object>][] = [
    [TOOLS, toolsOf],
    [UPDATES, updatesOf],
    [PERMISSIONS, (asked) => permissionsOf(asked, pressed)],
    [CONNECTIONS, connectionsOf],
    [DEPENDENCIES, dependenciesOf],
    [PUBLISHER, checkOther],
    [SANDBOX, sandboxOf],
    [CODE, codeOf],
  ];
  for (const [what, answer] of says) {
    const app = of(what);
    if (app !== undefined) return answer(app);
  }
  return undefined;
}

/**
 * alto.files.all(): every file on every host and the hosts' folders, read-only (a draft's `location` says it is one); not
 * the file apps' own (the caller's, `self`, and the other's). With them, the apps here but Browse while it is on Home, which of it all is
 * on Home, and what of it is pinned. `soFar`: what is known within a moment,
 * each host still being asked or out of reach marked. Browse's also has the drafts, and names who is in the shared cloud files (cloudPeople);
 * until that is known `peopleComing` says so, and Browse lists again. The cloud's state stays its files' own: Browse keeps
 * what it had of a host still being asked, so a rename or a delete wouldn't show. So `parts` doesn't call the cloud loading
 * once some of its apps' files are in: `filesComing` has the apps, by DID, whose store is still being asked, and
 * `silentDids` the ones whose store didn't answer.
 */
export async function allFiles(self: string, soFar = false, parts = false): Promise<FileIndex & { apps: ListedApp[]; newApp: true; newLocation: true; offHome: true; downloads: true; tools: true; updates: true; permissions: true; connections: true; dependencies: true; publisher: true; uploads: true; opensHere: true; previews: true; pictures: true; brings: true; picturesSay: true; picturesUnder: true; notDrawn?: string[]; several: true; appless: true; favorites: string[]; peopleComing?: true; filesComing?: string[]; silentDids?: string[]; appsHome: true; drafts?: ListedDraft[]; otherAppsComing?: true; account?: { name: string; image?: string; host: string } | null }> {
  // Who is signed in isn't waited for: until that is read the cloud is still being asked too.
  const people = () => {
    const account = accountNow();
    return isBrowseApp(self) && account.status === "signed-in" ? cloudPeople(account.user.id) : undefined;
  };
  // Asked for beside the listing, and read once that is here.
  people();
  const files = soFar ? filesSoFar(parts, isBrowseApp(self) ? BROWSE_WAIT_MS : undefined) : loadFileTree();
  const [t, apps, home, pins, saved, , drafts, others] = await Promise.all([files, listApps(), getHomeLayout(), getHomePins(), loadHosts(), keepFavorites(), isBrowseApp(self) ? listDevApps() : undefined, isBrowseApp(self) ? otherLists(files) : undefined]);
  const account = accountNow();
  // Not another host's while the cloud's sign-in is unread.
  const first = account.status === "loading" ? undefined : accountsOf(account, saved)[0];
  const named = people();
  const coming = !!named && peopleComing(named) && t.files.some((f) => f.host === CLOUD && f.shared);
  // Of the cloud, only these apps' files aren't in it.
  const late = parts ? t.late : undefined;
  const states = late ? new Map([...t.states].filter(([host]) => host !== CLOUD)) : t.states;
  const index = fileIndex(t.files.filter((f) => f.app.bundleId !== self && !mayListFiles(f.app.bundleId) && !(f.host === DEVICE && removalOf(f.app.id))), liveWorkerHosts().map((h) => h.id), t.folders, apps, states, named?.files);
  const off = new Set(home.hidden);
  const pinned = new Set(pins.map((p) => p.key).filter((key) => !off.has(key)));
  // A pin names a file by its key, or by its live file here.
  const filesOn = new Set(t.files.filter((f) => [f.key, f.liveFile?.id].some((id) => id && pinned.has(pinKey({ kind: "file", id })))).map((f) => f.key));
  // What takes a file away, where that isn't Delete.
  const drops = new Map(t.files.map((f) => [f.key, canLeave(f) ? ("leave" as const) : deleteKind(f) === "remove" ? ("remove" as const) : undefined]));
  // And so may a file open in Browse: its key was that until it moved to a host.
  const was = new Map(t.files.flatMap((f) => (f.liveFile && f.liveFile.id !== f.key ? [[f.key, f.liveFile.id] as const] : [])));
  const rows = appRows(apps, home, others?.read, drafts);
  const onHome = { onHome: true as const };
  const theirs = mine(apps);
  const elsewhere = others && othersOf(others.read, theirs, home);
  // A file has its app's icon, also while that isn't here.
  const icons = new Map(elsewhere?.map((a) => [a.did, a.icon]));
  const pictured = await pictureOf();
  const withIcon = <T extends { did: string; icon?: string }>(app: T): T => {
    const icon = pictured(app.did, app.icon ?? icons.get(app.did));
    return icon ? { ...app, icon } : app;
  };
  const still = [...new Set(index.files.map((f) => f.app.did))].filter((did) => !drawn(did));
  return {
    ...index,
    newApp: true,
    newLocation: true,
    offHome: true,
    downloads: true,
    tools: true,
    updates: true,
    permissions: true,
    connections: true,
    dependencies: true,
    publisher: true,
    uploads: true,
    opensHere: true,
    previews: true,
    pictures: true,
    // Those two bring the app of a file of the person's own that isn't here (fileShown).
    brings: true,
    // How each picture is doing is told as it changes (alto:picture).
    picturesSay: true,
    // And they can be behind Library's page (UNDER), so its cards' buttons are over them.
    picturesUnder: true,
    // The apps, by DID, whose files have neither (`drawn`).
    ...(still.length ? { notDrawn: still } : {}),
    several: true,
    // The person's own files whose app isn't here can be renamed, moved, shared, copied and deleted (alto-ui/files ownsFile).
    appless: true,
    appsHome: true,
    ...(drafts
      ? {
          drafts: drafts.map((d) => ({
            key: DRAFT + d.id,
            name: d.name,
            ...(d.icon ? { icon: d.icon } : {}),
            edited: d.updatedAt,
            ...(rows.promoted.get(d) ? { added: true as const } : {}),
          })),
        }
      : {}),
    // The lists that say where the apps here are from (`from`) are still being read.
    ...(others?.coming ? { otherAppsComing: true as const } : {}),
    // What is pinned, the oldest first.
    favorites: readPinned().map(pinnedId),
    ...(coming ? { peopleComing: true as const } : {}),
    ...(late?.size ? { filesComing: [...late] } : {}),
    // At once, whatever is still being asked: an app is coming, silent, or in, never neither.
    ...(late ? { silentDids: [...t.silent!] } : {}),
    // Who the foot of Browse's sidebar names, as the header's menu does: null for a guest, signed in nowhere. `host`: where they are that. Left out while the cloud can't say.
    ...(first ? { account: { name: first.label, host: first.host, ...(first.image ? { image: first.image } : {}) } } : account.status === "signed-out" ? { account: null } : {}),
    files: index.files.map((f) => ({ ...f, app: withIcon(f.app), ...(filesOn.has(f.key) ? onHome : {}), ...(drops.get(f.key) ? { drop: drops.get(f.key) } : {}), ...(was.has(f.key) ? { was: was.get(f.key) } : {}) })),
    folders: index.folders.map((d) => ({ ...d, ...(pinned.has(pinKey({ kind: "folder", ...d })) ? onHome : {}) })),
    apps: theirs
      // Browse lists itself only while it is off Home: this is where it is put back.
      .filter((a) => !(isBrowseApp(a.bundleId) && rows.on(a)) && !removalOf(a.id))
      .map((a) => withIcon(rows.row(a))),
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

/** What Browse's Add to Home and Remove from Home open for an app, before its key. `appsHome` in alto.files.all() says this shell has them. */
export const APP_ON_HOME = "app-on-home:";
export const APP_OFF_HOME = "app-off-home:";
/** Puts the icon of an app that Library lists on Home, or takes it off. */
export async function listedOnHome(key: string, on: boolean): Promise<void> {
  if (key.startsWith(OTHER)) return otherOnHome(key, on);
  const app = (await listApps()).find((a) => APP + a.id === key);
  if (!app) throw new CloudError("no-app", "That app is gone.");
  await appOnHome(app.id, on);
}

/** What Library's Pin and Unpin open, before the thing's id there. `favorites` in alto.files.all(), as pins were called there first, says this shell has them. */
export const PIN_IT = "favorite:";
export const UNPIN_IT = "unfavorite:";
export async function pinListed(id: string, on: boolean): Promise<void> {
  const pin = pinOf(id);
  // A file listed on this device may have moved to a host since, and its pin with it.
  setPinned(pin === id ? pin : ((await getLiveFile(pin))?.actor ?? pin), on);
}
/**
 * Library's Favorites, from when it kept its own, become pins, once. The old list goes once the pins are stored, and until
 * then stays for the next visit; not for the next listing, which would pin again what the person took off since.
 */
let favoritesTried = false;
async function keepFavorites(): Promise<void> {
  const were = await oldFavorites();
  if (!were.length) return;
  const pins = await Promise.all(were.map(async (id) => (id.startsWith("file:") ? ((await getLiveFile(pinOf(id)))?.actor ?? pinOf(id)) : id)));
  if (favoritesTried) return;
  favoritesTried = true;
  pinBefore(pins, () => void forgetFavorites());
}

/** What Browse's Leave opens, before the file's key. `drop: "leave"` on a file in alto.files.all() says it can be left. */
export const LEAVE = "leave:";
/** Alto's own question before something goes, naming the app that asks. */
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
  void removeSaid([{ id: app.id, local, install: app.install }]);
}

/** What Browse's Delete and Remove open for several things at once, before their keys as JSON: files alone, or apps alone. `several` in alto.files.all() says this shell has it. */
export const DROP = "drop:";
/** Deletes files, or removes apps, once the person says yes here to one question for them all. Says which couldn't be, or for which no answer came, and all of their keys (`still`): the others went. */
export async function dropListed(list: string, ask: Ask, erase: Eraser): Promise<void> {
  const keys: unknown = JSON.parse(list);
  if (!Array.isArray(keys) || !keys.length || !keys.every((k) => typeof k === "string")) throw new CloudError("bad-request", "Name what to delete.");
  if (keys.some((k: string) => k.startsWith(APP))) {
    const apps = (await listApps()).filter((a) => keys.includes(APP + a.id));
    if (apps.length !== keys.length) throw new CloudError("changed", "One of them is gone. Nothing was removed.");
    const { local, ...question } = await removeAppsConfirm(apps);
    if (!(await ask(question))) throw new CloudError("cancelled", "Nothing was removed.");
    void removeSaid(apps.map((a, i) => ({ id: a.id, local: local[i]!, install: a.install })));
    return;
  }
  dropCloudTreeCache();
  const tree = await loadFileTree(undefined, keys);
  for (const key of keys) mustAnswer(tree, key);
  const files = tree.files.filter((f) => keys.includes(f.key) && !mayListFiles(f.app.bundleId));
  if (files.length !== keys.length) throw new CloudError("changed", "One of them is gone. Nothing was deleted.");
  if (!(await ask(deleteAsk(files)))) throw new CloudError("cancelled", "Nothing was deleted.");
  const left = await deleteFiles(files, erase);
  const said = notDeleted(left);
  if (said) throw new CloudError("failed", said, { still: [...left.still, ...left.unsure].map((f) => f.key) });
}

/** What Browse's Fork opens, before the app's key. `forkable` on an app in alto.files.all() says it can be. */
export const FORK = "fork:";
/** Forks an app by the shell's one fork flow (`flow`: false when the person says no), which asks first and opens the fork. */
export async function forkListed(key: string, flow: (app: AppSummary) => Promise<boolean>): Promise<void> {
  const app = key.startsWith(APP) ? (await listApps()).find((a) => a.id === key.slice(APP.length)) : undefined;
  if (!app) throw new CloudError("no-app", "That app is gone.");
  if (!(await flow(app))) throw new CloudError("cancelled", "Nothing was forked.");
}

/** What Browse's Export data opens, before the file's key. `downloads` in alto.files.all() says this shell has it. */
export const DOWNLOAD = "download:";
/** The exports under way, by their file's key: asked for again, a file's starts over, as its host does (#exportCall). */
const copying = new Map<string, AbortController>();
/**
 * Saves the data of the person's own cloud file to this device, as a .zip that needs no Alto to read and that none opens as a file.
 * Answers once it is under way: a large one takes minutes, longer than Browse waits, so Alto itself says so meanwhile, and how it ended.
 */
export async function downloadListed(key: string): Promise<void> {
  const stop = new AbortController();
  // Finding the file can be slow too: a click never goes unanswered.
  let found = () => {};
  const slow = setTimeout(() => (found = sayWhile("Preparing the export…", () => (stop.abort(), found()))), 500);
  const f = await findFile(key).finally(() => (clearTimeout(slow), found()));
  if (stop.signal.aborted) return;
  if (!f) throw gone();
  if (f.host !== CLOUD || !f.liveWorker) throw new CloudError("unsupported", "Only files in the Alto cloud can be exported yet.");
  copying.get(key)?.abort();
  copying.set(key, stop);
  void saveCopy(f.app.bundleId, f.liveWorker, f.title, stop).finally(() => copying.get(key) === stop && copying.delete(key));
}
async function saveCopy(did: string, id: string, title: string, stop: AbortController): Promise<void> {
  const over = sayWhile(`Exporting ${title}…`, () => stop.abort());
  stop.signal.addEventListener("abort", over);
  try {
    const copy = await fileCopy(did, id, stop.signal);
    const zip = await copy.blob().catch(() => undefined);
    // One cut off by a restart of the file's host ends like a whole one: only a whole .zip ends in its closing record.
    const end = zip && new DataView(await zip.slice(-22).arrayBuffer());
    if (stop.signal.aborted) return;
    if (!zip || !end || end.byteLength < 22 || end.getUint32(0) !== 0x504b0506) return say(`The export of ${title} was cut off. Try again.`, true);
    saveAs(zip, title);
    // Whether the browser asks first, and what the person answers, no page can know.
    say(`Your browser is saving the data of ${title}.`);
  } catch (e) {
    if (!stop.signal.aborted) say(`Couldn't export ${title}. ${e instanceof CloudError ? e.message : "Alto's cloud didn't answer. Try again."}`, true);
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
  a.download = saveName(title, ".zip", "File");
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
/** The tools and events the app's build lists (alto.mcpListing): none for an app that serves none. Read from the build, so it starts no file. `unlisted`: it serves tools, and its build doesn't say which. */
async function toolsOf(key: string): Promise<{ tools: ListedTool[]; events: { name: string; description?: string }[]; unlisted?: true; startPage?: boolean }> {
  const other = key.startsWith(OTHER) ? await otherSays(key) : undefined;
  const app = key.startsWith(APP) ? await getApp(key.slice(APP.length)) : undefined;
  const listing = other ? other.listing : app && (await builtListing(app));
  return {
    // What only its build says of an app that isn't here.
    ...(other ? { startPage: !!other.manifest?.extension } : {}),
    ...(!listing && (other ? other.manifest?.mcp === true : app && servesMcp(app)) ? { unlisted: true as const } : {}),
    events: (listing?.events ?? []).map(({ name, description }) => ({ name, ...(description ? { description } : {}) })),
    tools: (listing?.tools ?? []).map(({ name, title, description, annotations: a }) => ({
      name,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      ...(a?.readOnlyHint ? { does: "reads" as const } : a?.destructiveHint ? { does: "destroys" as const } : {}),
    })),
  };
}

/** What Browse's Info panel opens for an app's updates, before what is to be done, a colon and the app's key: "read", "check", "install", a mode to install them by, "channel=" and a channel's name, or "feed=" and a custom feed's URL, each URI-encoded. `updates` in alto.files.all() says this shell has it. */
const UPDATES = "updates:";
/** How an app gets its updates, as App info shows it. */
interface ListedUpdates {
  /** Undefined for an app that follows no feed: nothing else is said of it but `address`. */
  mode?: UpdateMode;
  /** The address it follows instead, for an app opened by URL: it is the build served there. */
  address?: string;
  /** What needs the person's attention, in Alto's words. */
  status?: string;
  /** Why the last check or install failed. With nothing else to say, it is the `status` too. */
  error?: string;
  /** The build there is to install. */
  available?: string;
  lastCheck?: number;
  /** The last update installed. */
  updated?: { to: string; from?: string; at: number };
  feed?: string;
  /** The channel followed, "custom" for a feed of the person's own, and the ones there are. */
  channel?: string;
  channels?: string[];
}
/** Does what Browse's Info panel asks, then says how the app's updates stand. */
async function updatesOf(asked: string): Promise<{ updates: ListedUpdates }> {
  const [, op, key] = /^(read|check|install|auto|ask|off|(?:channel|feed)=[^:]+):(.+)$/.exec(asked) ?? [];
  const id = key?.startsWith(APP) ? key.slice(APP.length) : undefined;
  if (!op || !id || !(await getApp(id))) throw new CloudError("no-app", "That app is gone.");
  if (op === "check") await checkForUpdate(id, { manual: true });
  else if (op === "install") await installUpdate(id);
  else if (op.startsWith("channel=")) await setChannel(id, { channel: decodeURIComponent(op.slice("channel=".length)) });
  else if (op.startsWith("feed=")) {
    const url = decodeURIComponent(op.slice("feed=".length));
    const followed = await setChannel(id, { customFeed: url });
    // One that can't be followed is said where it was typed.
    if (followed.status === "failed" && (await getApp(id))?.updates?.customFeed !== URL.parse(url.trim())?.href) throw new CloudError("bad-request", followed.error);
  } else if (op !== "read") await setUpdateMode(id, op as UpdateMode);
  const app = await getApp(id);
  if (!app || !takesUpdates(app)) {
    const address = app && followedAddress(app);
    return { updates: address ? { address } : {} };
  }
  const u = app.updates;
  const status = updateStatus(app);
  const feed = feedUrl(app);
  return {
    updates: {
      mode: updateMode(app),
      ...(status ? { status } : {}),
      ...(u?.lastError ? { error: u.lastError } : {}),
      ...(u?.available ? { available: releaseLabel(u.available) } : {}),
      ...(u?.lastCheck ? { lastCheck: u.lastCheck } : {}),
      ...(u?.updated ? { updated: { to: releaseLabel(u.updated), ...(u.updated.from || u.updated.fromBuild !== undefined ? { from: releaseLabel({ version: u.updated.from, build: u.updated.fromBuild }) } : {}), at: u.updated.at } } : {}),
      ...(feed ? { feed } : {}),
      channel: currentChannel(app),
      channels: channelOptions(app).map((c) => c.name),
    },
  };
}

/** Something an app may use, as Browse shows it. */
interface ListedPermission {
  cap: Capability;
  name: string;
  detail: string;
  /** "asks": the app's first use of it asks the person. "unread": the account that holds the answer couldn't be read. */
  state: Grant | "asks" | "unread";
  /** AI's, once allowed: its daily limit (null: none), what it spent today, unless that couldn't be read, and the limits there are to pick beside an amount of one's own. */
  spend?: { limit: SpendLimit; label: string; spent?: string; choices: { limit: SpendLimit; label: string }[] };
}
/** An app's AI spend, as Settings has it. Undefined while the account that holds its limit can't be read. */
async function spendOf(did: string, brief: boolean): Promise<ListedPermission["spend"]> {
  const [limit, cloud] = await Promise.all([limitOf(did), !brief && accountNow().status === "signed-in" ? loadCloudAi(true) : undefined]);
  if (limit === "unread") return undefined;
  const spent = brief ? null : cloud === undefined ? await localSpent(did) : cloud && (cloud.apps[did]?.spent ?? 0);
  return {
    limit,
    label: formatLimit(limit),
    ...(spent === null ? {} : { spent: formatMicros(spent) }),
    choices: [...LIMIT_PRESETS, null].map((c) => ({ limit: c, label: formatLimit(c) })),
  };
}
/** The app Browse listed by this key. */
export async function listedApp(key = "") {
  const app = key.startsWith(APP) ? await getApp(key.slice(APP.length)) : undefined;
  if (!app) throw new CloudError("no-app", "That app is gone.");
  return app;
}
/** What an app asks for: from its record here, or for one that isn't here from its build's manifest. */
async function asksOf(key: string): Promise<Pick<InstalledApp, "bundleId" | "apis" | "permissions" | "connections" | "network" | "shows" | "remote">> {
  if (!key.startsWith(OTHER)) return listedApp(key);
  const { apis, permissions, connections, network } = (await otherSays(key)).manifest ?? {};
  return { bundleId: key.slice(OTHER.length), apis, permissions, connections, network };
}
/** Takes one back, or sets the AI limit, where that is asked, then says what the app may use: what its manifest names, and what it was ever answered. */
async function permissionsOf(asked: string, pressed: boolean): Promise<{ permissions: ListedPermission[] }> {
  const [, op, cap, key = ""] = /^(?:read|brief|(off|ask|limit)=([^:]+)):(.+)$/.exec(asked) ?? [];
  const app = op ? await listedApp(key) : await asksOf(key);
  const did = app.bundleId;
  if (op === "limit") {
    const to = cap === "none" ? null : parseLimit(Number(cap));
    if (to === undefined) throw new CloudError("bad-request", `Enter an amount from $0.01 to $${MAX_LIMIT.toLocaleString("en-US")}.`);
    // The person's money: their own press, and only for an app they allowed AI.
    if (!pressed || (await grantsOf(did)).ai !== "granted") throw new CloudError("forbidden", "That limit can't be changed here.");
    await setLimit(did, to);
  } else if (op) {
    if (!isCapability(cap)) throw new CloudError("bad-request", "Alto has no such permission.");
    // One listening now stops, as a Turn off in Settings does.
    if (cap === "microphone") void import("../runtime/capabilities/voice").then((voice) => voice.stopVoice(did));
    await setGrant(did, cap, op === "off" ? "denied" : undefined);
  }
  const [answers, roles] = await Promise.all([grantsOf(did), loadRoles()]);
  // The person's AI gateway app serves the calls then, under its own keys and limits.
  const gateway = !!roles?.holders["ai-gateway"];
  const spend = answers.ai === "granted" && !gateway ? await spendOf(did, asked.startsWith("brief:")) : undefined;
  const { github, atproto } = app.connections ?? {};
  // An app from a URL has no manifest Alto reads: it has what it was answered.
  // An answer that can't be read says nothing of an app whose manifest doesn't name it. What only one API's call asks
  // for (names) shows once it was answered: an app that lists "files" may never ask.
  const may = (c: Capability): boolean => !app.remote && RULES[c].field !== "api" && declaredBy(app, c);
  const detailOf = (c: Capability) => (c === "ai" && gateway ? AI_GATEWAY_DETAIL : c === "github" && github?.scopes.includes("write") ? GITHUB_WRITE_DETAIL : c === "atproto" && atproto ? atprotoDetail(atproto.scopes) : CAPABILITIES[c].detail);
  return {
    permissions: [
      ...(Object.keys(CAPABILITIES) as Capability[]).filter((c) => may(c) || (answers[c] && (app.remote || answers[c] !== "unread"))).map((c) => ({ cap: c, name: CAPABILITIES[c].label, detail: detailOf(c), state: answers[c] ?? ("asks" as const), ...(c === "ai" && spend ? { spend } : {}) })),
    ],
  };
}

/** What Browse's Info panel opens for what an app connects to, before the app's key. */
const CONNECTIONS = "connections:";
/** Something outside itself that an app uses, as Browse shows it. */
interface ListedConnection {
  kind: "app" | "github" | "atproto" | "server" | "site";
  name: string;
  /** What it is to the app, or whose account it is. */
  detail: string;
  /** An app's: what alto.files.all() lists it by, and its icon. */
  key?: string;
  icon?: string;
}
/** The other apps it uses, as far as this device saw or the person chose, then the accounts, servers and websites its manifest names. */
async function connectionsOf(key: string): Promise<{ connections: ListedConnection[] }> {
  const app = await asksOf(key);
  const [apps, roles, cloud, pictured] = await Promise.all([listApps(), loadRoles(), loadCloudConnections(), pictureOf()]);
  // Null is nobody's account signed out, and one that can't be read otherwise.
  const unread = !cloud && accountNow().status !== "signed-out";
  const theApp = (did: string, detail: string): ListedConnection[] => {
    const a = apps.find((other) => other.bundleId === did && other.bundleId !== app.bundleId);
    return a ? [{ kind: "app", name: a.name, detail, key: APP + a.id, icon: pictured(did, a.icon) }] : [];
  };
  const gateway = roles?.holders["ai-gateway"];
  const { github, atproto, custom } = app.connections ?? {};
  const account = (kind: "github" | "atproto"): ListedConnection => {
    const who = cloud?.providers[kind]?.connected?.login;
    return { kind, name: PROVIDERS[kind].title, detail: who ? `@${who}` : unread ? "Not known" : "Not connected" };
  };
  const servers = cloud?.custom.filter((c) => c.app === app.bundleId) ?? [];
  return {
    connections: [
      ...(app.shows ?? []).flatMap((did) => theApp(did, "Shown inside it")),
      ...(gateway && !app.remote && declares(app.apis, "ai") ? theApp(gateway, "Runs its AI") : []),
      ...(github ? [account("github")] : []),
      ...(atproto ? [account("atproto")] : []),
      ...servers.map((c) => ({ kind: "server" as const, name: c.label, detail: new URL(c.url).host })),
      ...(custom && !servers.length ? [{ kind: "server" as const, name: "Servers you add", detail: unread ? "Not known" : "None yet" }] : []),
      ...(app.network === "public" ? ["Any public website"] : (app.network ?? [])).map((name) => ({ kind: "site" as const, name, detail: "Website" })),
    ],
  };
}

/** What Browse's Info panel opens for what an app is built with, before the app's key. */
const DEPENDENCIES = "dependencies:";
/** The packages the app's build lists. None said for a build with no list. */
async function dependenciesOf(key: string): Promise<{ dependencies?: Dependency[] }> {
  const app = key.startsWith(OTHER) ? { ...(await otherBuild(key)), remote: undefined } : await listedApp(key);
  const text = app.remote ? undefined : await appFileText(app, `/${DEPENDENCIES_PATH}`);
  const dependencies = text === undefined ? undefined : parseDependencies(text);
  return dependencies ? { dependencies } : {};
}

/** What Browse's Sandbox opens, before the app's key: whether there is a copy to try, and the files of its build. `sandbox` on an app in alto.files.all() says it has one. */
const SANDBOX = "sandbox:";
const CODE = "code:";
/** What says how it is tried: its record here, or for one that isn't here its build's manifest. */
async function triedOf(key: string): Promise<Tried> {
  if (!key.startsWith(OTHER)) return listedApp(key);
  const { manifest } = await otherSays(key);
  return { bundleId: key.slice(OTHER.length), remote: undefined, movesIn: manifest?.movesIn, needsAccount: manifest?.needsAccount, placement: manifest?.placement, manifest, bundle: new ArrayBuffer(0) };
}
/** `cloud`: the copy is a temporary file in the cloud, which is someone's, so there is one once they are signed in (`signIn`). */
async function sandboxOf(key: string): Promise<{ preview: boolean; cloud?: true; signIn?: string }> {
  const app = await triedOf(key);
  if (sandboxed(app)) return { preview: true };
  if (!triedInCloud(app)) return { preview: false };
  return (await loadAccount()).status === "signed-in" ? { preview: true, cloud: true } : { preview: false, signIn: cloudSignIn() };
}
const codeOf = async (key: string): Promise<{ files: BuiltFile[] }> => ({ files: await builtFiles(await (key.startsWith(OTHER) ? otherBuild(key) : listedApp(key))) });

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
  if (target !== "closed") await callByDid(target.did, target.liveWorker, "_openweb", { open: false }, "POST", "this file may still be open to the web").finally(dropCloudTreeCache);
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

/** An app's start page can show the file's own title while its host still lists the app's name or a numbered copy. */
async function deleteTitle(f: HomeFile): Promise<string> {
  if (!f.liveWorker || f.named || f.liveFile?.named) return f.title;
  if (f.title !== f.app.name && f.title.replace(/ \(\d+\)$/, "") !== f.app.name) return f.title;
  const app = await getApp(f.app.id).catch(() => undefined);
  return (app && fileName(await fileTitle(backendApp(app), f.liveWorker))) || f.title;
}

/** What the Files app may do to the files it lists (alto.files.*), given the shell's eraser and Share sheet. */
interface FilesOps {
  erase: Eraser;
  /** Opens the shell's Share sheet on a cloud file, a draft once it is saved. */
  share(app: AppSummary, liveWorker: string, title: string): Promise<void>;
  /** Opens a live file in its app's tab. */
  open(liveFile: string): void;
  /** Alto's own question to the file's owner before a copy of it goes into `fork`, a fork of its app. */
  askFork(fork: AppSummary, fileName: string): Promise<boolean>;
  /** Alto's own question before the app's delete of a file. */
  askGone: Ask;
  /** And of a folder that isn't empty, with the files in it. */
  askFolder: AskFolder;
}

/** A cloud file the user owns, which their Drive names and places; or the reason it isn't. */
function owned(f: HomeFile, what: string): string {
  if (f.host !== CLOUD || !f.liveWorker || f.workspace) throw new CloudError("unsupported", `Files on ${f.host === DEVICE ? "this device" : f.host} can't be ${what} yet.`);
  if (f.role !== "owner") throw new CloudError("forbidden", `Only its owner can ${what === "moved" ? "move" : "rename"} ${f.title}.`);
  return f.liveWorker;
}

type Did<O extends ShellRequestOp<"alto:files-do">> = ShellRequestOpReply<"alto:files-do", O>;

/**
 * alto.files.rename / move / delete / share / fork / trash / restore / emptyTrash / addToHome, and folders (mkdir, folder,
 * rmdir), for the Files app only. A file is named by the key alto.files.all() gave it. Throws a CloudError the app shows.
 * `own`: any other app, on one of its own files (the SDK handler gives its key): rename, move, delete and share alone.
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
      const pictured = await pictureOf();
      // `opens`: an agent session is read in Trash too, on its page in Agents. Read by Browse alone, in no SDK type yet.
      // So are `people` and `link` (TrashFile), which Browse and Files say by Put back, and `othersWork` and `onHost`, which they say before it goes for good.
      const list: (TrashedFile & Pick<TrashFile, "people" | "link" | "othersWork" | "onHost"> & { opens?: true })[] = trash
        .filter((t) => t.app.bundleId !== self)
        .map((t) => ({
          key: t.key,
          title: t.title,
          app: { did: t.app.bundleId, name: t.app.name, icon: t.session ? agents : pictured(t.app.bundleId, t.app.icon) },
          ...(t.session ? { opens: true as const } : {}),
          ...(t.onHost !== undefined ? { onHost: t.onHost } : {}),
          host: CLOUD,
          deleted: t.deleted,
          purgeAt: purgeAt(t.deleted),
          people: t.people,
          link: t.link,
          ...(t.othersWork ? { othersWork: t.othersWork } : {}),
        }));
      // Said with the list (alto.files.trash() gives the app this very array), in no SDK type yet: Browse and Files read it.
      return { files: sessionsUnread ? Object.assign(list, { sessionsUnread: SESSIONS_UNREAD }) : list } satisfies Did<"trash">;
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
      return {} satisfies Did<"empty">;
    }
    const t = trash.find((x) => x.key === msg.key);
    if (!t) throw sessionsUnread ? unread() : gone();
    return { title: await restoreFile(t) } satisfies Did<"restore">;
  }
  // SDKs up to Dec 29, 2026 send a folder's id as the message's own, which every other message has too: a file's says its key.
  const folderId = str(msg.folder) ?? (msg.key === undefined ? str(msg.id) : undefined);
  if (op === "mkdir" || op === "folder" || op === "rmdir") {
    if (msg.host !== CLOUD) throw new CloudError("unsupported", "Only the Alto cloud keeps folders yet.");
    if (op === "rmdir") {
      await deleteFolder(folderId ?? "", ops.askFolder, ops.erase);
      return {} satisfies Did<"rmdir">;
    }
    const look = { ...(str(msg.color) !== undefined ? { color: msg.color } : {}), ...(str(msg.icon) !== undefined ? { icon: msg.icon } : {}) };
    const r = await driveChange(
      op === "mkdir"
        ? { op, name: msg.name, parent: str(msg.parent) ?? "", ...look }
        : { op, id: folderId, ...(msg.name !== undefined ? { name: msg.name } : {}), ...(str(msg.parent) !== undefined ? { parent: msg.parent } : {}), ...look },
    );
    return { folder: { ...r.folder, host: CLOUD } } satisfies Did<"mkdir">;
  }
  if (op === "home") {
    // Add to Home: an icon there for a file (by its key) or a folder (by its host and id), which opens it
    // (HomePin). Home keeps its name and where it is, nothing of what is in it. `added`: false when it was there already.
    if (msg.key === undefined && folderId !== undefined) {
      const host = str(msg.host) ?? CLOUD;
      const { hostFolders, unread } = await ownCloudFolders();
      if (unread) throw filesUnread([host]);
      const folder = hostFolders.find((d) => d.host === host && d.id === folderId);
      if (!folder) throw new CloudError("no-folder", "That folder is gone.");
      return { added: await addHomePin({ kind: "folder", id: folder.id, host, name: folder.name, look: { color: folder.color, icon: folder.icon }, ...sizeAgain(`folder:${host}:${folder.id}`) }) } satisfies Did<"home">;
    }
    const f = await findFile(msg.key);
    if (!f || f.app.bundleId === self) throw gone();
    return { added: await addHomePin({ kind: "file", id: f.key, name: savedName(f), app: f.app.bundleId, ...sizeAgain(`file:${f.key}`) }) } satisfies Did<"home">;
  }
  if (op === "new") {
    // The shell's New dialog, at the Files app's host and folder; the user picks the app. Opens it in that app.
    const made = await createAnyFile({ host: str(msg.host) ?? CLOUD, folder: str(msg.folder) ?? "" });
    if (!made) throw new CloudError("cancelled", "No file was made.");
    ops.open(await liveFileForLiveWorker(made.app, made.id, "new", made.title, made.who));
    return {} satisfies Did<"new">;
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
  if (typeof msg.from === "string" && msg.from !== f.title) {
    notifyLiveFilesChanged();
    throw new CloudError("changed", `That file is called ${f.title} now. Nothing was done.`);
  }
  if (typeof msg.at === "number" && !f.liveWorker && f.liveFile && f.liveFile.createdAt > msg.at) throw gone();
  switch (op) {
    case "rename": {
      if (!f.liveWorker && f.liveFile && !f.workspace) {
        // This device keeps no folders: a name unique among its files.
        const name = wholeCharacters(keptForm(str(msg.name) ?? "").replace(/\s+/g, " ").trim().slice(0, 120)).trim();
        if (!name || /[/\\]/.test(name)) throw new CloudError("bad-name", 'Give it a name, without "/" or "\\".');
        const shown = fileName(name) ?? name;
        const taken = all.some((x) => x.host === DEVICE && x.key !== f.key && nameKey(x.title) === nameKey(shown));
        if (taken) throw new CloudError("name-taken", `There's already ${quotedName(shown, 120)} on this device.`);
        await updateLiveFile(f.liveFile.id, { title: name, named: true });
        return { title: name } satisfies Did<"rename">;
      }
      const id = owned(f, "renamed");
      // The Drive checks the name again as it writes, the saved one: another change may have landed since the read above.
      const r = await driveChange({ op, app: f.app.bundleId, id, name: msg.name, ...(typeof msg.from === "string" ? { from: savedName(f) } : {}) });
      // Its tab and Home show the new name too.
      if (f.liveFile) await updateLiveFile(f.liveFile.id, { title: r.file.name });
      return { title: r.file.name } satisfies Did<"rename">;
    }
    case "move": {
      const id = owned(f, "moved");
      const r = await driveChange({ op, app: f.app.bundleId, id, folder: str(msg.folder) ?? "", ...(typeof msg.from === "string" ? { from: savedName(f) } : {}) });
      // A draft is saved there, maybe under the next free name.
      if (f.draft && f.liveFile) await updateLiveFile(f.liveFile.id, { title: r.file.name });
      return {} satisfies Did<"move">;
    }
    case "delete": {
      // Owner: Trash in the cloud, for good elsewhere; anyone else: off their view here (the file stays).
      const kind = deleteKind(f);
      // `expect`: what the caller's own question said Delete does (the start page's; Files builds before Dec 18, 2026).
      // When that's no longer so, nothing happens. With none, the shell asks here, saying what it does to this file.
      if (msg.expect !== undefined && msg.expect !== kind) throw new CloudError("changed", `${f.title} changed: deleting it now ${DOES[kind]}. Nothing was done.`, { kind });
      if (msg.expect === undefined) {
        const title = own ? await deleteTitle(f) : f.title;
        if (!(await ops.askGone(deleteAsk([{ ...f, title }])))) throw new CloudError("cancelled", "Nothing was deleted.");
      }
      await deleteFile(f, ops.erase);
      return { kind } satisfies Did<"delete">;
    }
    case "share": {
      if (f.liveFile?.live) throw new CloudError("unsupported", "This file is shared by its own link. Open it to copy the link.");
      if (f.host !== CLOUD || !f.liveWorker || f.workspace || (f.install && f.role !== "owner")) throw new CloudError("unsupported", "Only files in the Alto cloud are shared with people yet.");
      // Throws while the cloud can't say whether it is a draft. What then opens isn't waited for: the person takes their time.
      await isCloudDraft(f.liveWorker);
      void ops.share(f.app, f.liveWorker, savedName(f));
      return {} satisfies Did<"share">;
    }
    case "fork": {
      // A copy on the file's host: a duplicate, or into an installed fork of its app once its owner says yes here.
      const plan = forkPlan(f, await listApps(), msg.into);
      if ("error" in plan) throw new CloudError(plan.error, plan.message);
      if (plan.into && !(await ops.askFork(plan.into, f.title))) throw new CloudError("cancelled", "Nothing was copied.");
      // Every list is read again though it failed: the answer may be lost and the copy made.
      const copy = await forkFile(f.app, plan.liveWorker, plan.into?.id).finally(() => {
        dropCloudTreeCache();
        notifyLiveFilesChanged();
      });
      return { title: copy.title } satisfies Did<"fork">;
    }
  }
  throw new CloudError("bad-request", "Not something Files can do.");
}
