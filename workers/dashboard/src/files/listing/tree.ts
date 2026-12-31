import { silentAppNames } from "alto-ui/files";
import { CLOUD, parseLiveWorkerId } from "../../../../../packages/protocol/src/live-workers";
import { hostsToList, signedOutOf } from "../../runtime/live-workers/saved-hosts";
import { listApps } from "../../apps/records/store";
import type { AppSummary } from "../../apps/records/model";
import { dropCloudTreeCache } from "./cloud-cache";
import { getLiveFile, hiddenLiveWorkers, listLiveFiles } from "../livefile/records";
import { wentFromHere } from "../livefile/remove";
import { SO_FAR_MS } from "./partial-results";
import type { FileHost } from "../location";
import { type HomeFile, homeFiles, keepingNames, lastOpenedFirst, type HostFolder } from "./entries";
import { type TrashFile, trashFiles } from "../trash/entries";
import { type Listed, type CloudListed, askCloud, cloudWith, listHost, together, roundOf, goingRound, currentRound } from "./hosts";
import { filesUnread } from "./unread";

/** A host whose files aren't all in a listing: still being asked, or it couldn't be. */
export type ListingState = "loading" | "unreachable" | "signed-out";

/** What a listing doesn't have. */
interface Missing {
  namesUnread?: boolean;
  /** The hosts whose files aren't all in it: unreachable, or still being asked (filesSoFar). */
  states: ReadonlyMap<FileHost, ListingState>;
  /** Of the cloud's, only these apps' files aren't in it, by DID: still being asked, or (`silent`) their store didn't answer. Unset while none of the cloud's are. */
  late?: ReadonlySet<string>;
  silent?: ReadonlySet<string>;
  /** The silent apps, in words: "Canvas and 1 other app". */
  silentApps?: string;
}
export interface FileTree extends Missing {
  files: HomeFile[];
  folders: HostFolder[];
  trash: TrashFile[];
  /** The agent sessions in Trash couldn't be read, and aren't in `trash`. */
  sessionsUnread?: true;
}

/** What isn't in a listing: `cloud` and `hosts` as they have answered, each `over` once it has or was given up on. */
function missingOf(apps: AppSummary[], parts: { host: FileHost; value?: Listed; over?: boolean }[], cloud: CloudListed | undefined): Missing {
  const states = new Map<FileHost, ListingState>();
  for (const { host, value, over } of parts) if (!over || !value || value.unread) states.set(host, !over ? "loading" : signedOutOf(host) ? "signed-out" : "unreachable");
  if (!cloud || !states.has(CLOUD) || (states.get(CLOUD) === "unreachable" && !cloud.silent.size)) return { states, namesUnread: cloud?.namesUnread };
  const silentApps = silentAppNames([...cloud.silent], apps.map((a) => ({ did: a.bundleId, name: a.name })));
  return { states, namesUnread: cloud.namesUnread, late: cloud.late, silent: cloud.silent, ...(silentApps ? { silentApps } : {}) };
}

async function treeOf(all: ReturnType<typeof together>, missing: Missing): Promise<FileTree> {
  // The apps as they were asked for: a file of one added since is among `others`, and with that app here it would be nowhere.
  const { apps } = all;
  const [liveFiles, hidden] = await Promise.all([listLiveFiles(), hiddenLiveWorkers()]);
  const trash = trashFiles(apps, all.trash, all.trashElsewhere, all.sessions ?? []);
  return { ...missing, files: homeFiles(apps, liveFiles, all.actors, { hidden, trashed: new Set(trash.map((t) => t.key)), unread: missing.states }, all.others, all.named), folders: all.folders, trash, ...(all.sessions ? {} : { sessionsUnread: true as const }) };
}

/**
 * Every file, as the Files app lists them: this device's live files and every host's LiveWorkers, without Trash and what was
 * removed from Files; with the hosts' folders and Trash. `only`: the hosts to ask besides the cloud, by id; every one without it. `keys`: only these
 * files matter, so it waits for none of the cloud's apps but theirs.
 */
export async function loadFileTree(only?: readonly string[], keys?: readonly string[]): Promise<FileTree> {
  const [apps, all] = await Promise.all([listApps(), hostsToList()]);
  const hosts = only ? all.filter((h) => only.includes(h.id)) : all;
  const inCloud = keys?.filter((key) => parseLiveWorkerId(key)?.host === CLOUD);
  const [cloud, ...others] = await Promise.all([inCloud ? (inCloud.length ? cloudWith(inCloud, apps) : undefined) : askCloud(apps).answer, ...hosts.map((h) => listHost(h, apps))]);
  const parts = [...(cloud ? [cloud] : []), ...others].map((value) => ({ host: value.host, value, over: value !== cloud || !cloud.late.size }));
  return treeOf(together(apps, cloud, others), missingOf(apps, parts, cloud));
}

/** What the hosts have said within a moment, `wait`. `parts`: with the files of the cloud's apps that are in, while others are asked. */
export async function listedSoFar(parts = true, wait = SO_FAR_MS): Promise<{ listed: ReturnType<typeof together> } & Missing> {
  // With the saved hosts in: a listing without one would take its files for gone.
  const [apps] = await Promise.all([listApps(), hostsToList()]);
  const { cloud, hosts, ended, first, whole } = currentRound(apps);
  const all = [cloud, ...hosts];
  if (ended === undefined && wait > 0) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((done) => (timer = setTimeout(done, wait)));
    await Promise.race(parts && first ? [whole, first, limit] : [whole, limit]).finally(() => clearTimeout(timer));
  }
  const now = cloud.value ?? (parts ? cloud.now() : undefined);
  return { listed: together(apps, now, hosts.flatMap((h) => h.value ?? [])), ...missingOf(apps, all, now) };
}

/** loadFileTree as far as it is known within a moment (listedSoFar): `states` has each host whose files aren't all in it. Ask again for those. */
export async function filesSoFar(parts = true, wait?: number): Promise<FileTree> {
  const { listed, ...missing } = await listedSoFar(parts, wait);
  return treeOf(listed, missing);
}

/** Whether an app's files on a host are still being asked for. */
export const stillComing = (tree: Missing, host: FileHost, did: string): boolean => tree.states.get(host) === "loading" && (host !== CLOUD || !tree.late || tree.late.has(did));

/** Whether an app's files on a host couldn't be read: the host or the app's store didn't answer. */
const unanswered = (tree: Missing, host: FileHost, did: string): boolean => tree.states.get(host) === "unreachable" && (host !== CLOUD || !tree.silent || tree.silent.has(did));

/**
 * `next`, with what was listed before (`was`) and isn't in it, being asked for again or unanswered: it stays where it was, by its name
 * and in its folder, until its host says otherwise, unless it went from here since. What this device knows of it is the newer.
 */
export function keepingFiles(next: FileTree, was: FileTree | undefined): FileTree {
  const shown = keepingNames(next.files, was?.files);
  if (shown !== next.files) next = { ...next, files: shown };
  const now = new Map(next.files.map((f) => [f.key, f]));
  const files = (was?.files ?? []).flatMap((f): HomeFile[] => {
    const did = f.app.bundleId;
    const here = now.get(f.key);
    if ((here && (!here.unplaced || here.nameGap)) || wentFromHere(f.liveWorker) || !(stillComing(next, f.host, did) || unanswered(next, f.host, did))) return [];
    return [here ? { ...f, app: here.app, install: here.install, liveFile: here.liveFile, at: here.at } : f];
  });
  const folders = (was?.folders ?? []).filter((d) => ["loading", "unreachable"].includes(next.states.get(d.host) ?? "") && !(d.host === CLOUD && next.late));
  if (!files.length && !folders.length) return next;
  const kept = new Set(files.map((f) => f.key));
  return { ...next, files: [...next.files.filter((f) => !kept.has(f.key)), ...files].sort(lastOpenedFirst), folders: [...next.folders, ...folders] };
}

/** What to say of the files a tree couldn't be given: the hosts out of reach, and the cloud's apps that didn't answer. Undefined when none. `did`: of this app's alone. */
export function unlisted(tree: Missing | undefined, did?: string): string | undefined {
  const hosts = [...(tree?.states ?? [])].flatMap(([host, state]) => (state !== "loading" && !(host === CLOUD && tree!.silent?.size) ? [host] : []));
  const apps = did === undefined ? tree?.silentApps : tree?.silent?.has(did) && "this app";
  return [hosts.length && filesUnread(hosts).message, apps && `Alto couldn't list the files of ${apps}.`].filter(Boolean).join(" ") || undefined;
}

/** Said with what is in Trash when the agent sessions there couldn't be read. */
export const SESSIONS_UNREAD = "Alto couldn't read your agent sessions in Trash. Try again in a moment.";

/**
 * The cloud's Trash, from the round filesSoFar has going, else from the cloud alone: no other host keeps one.
 * `sessionsUnread`: the agent sessions in it couldn't be read, and only its files are here.
 */
export async function loadTrash(): Promise<Pick<FileTree, "trash" | "sessionsUnread">> {
  const apps = await listApps();
  const { trash, trashElsewhere, sessions, unread } = await (goingRound(roundOf(apps))?.cloud ?? askCloud(apps)).answer;
  if (unread) throw filesUnread();
  // The next read asks for them again, and isn't the listing kept for a moment.
  if (!sessions) dropCloudTreeCache();
  return { trash: trashFiles(apps, new Map(trash), trashElsewhere, sessions ?? []), ...(sessions ? {} : { sessionsUnread: true as const }) };
}

/**
 * The file with this key, asking only the cloud and the host the key names: another that is slow or off isn't waited for.
 * Throws filesUnread when it isn't found and its host didn't answer.
 */
export async function findFile(named: unknown): Promise<HomeFile | undefined> {
  // One that was on this device alone when it was listed may have moved to a host since: its live file here says where.
  const key = (typeof named === "string" && !parseLiveWorkerId(named) && (await getLiveFile(named))?.actor) || named;
  const tree = await loadFileTree(hostsOf(key), typeof key === "string" ? [key] : undefined);
  const file = tree.files.find((f) => f.key === key);
  if (!file) mustAnswer(tree, key);
  return file;
}

/** Throws filesUnread while the host of the file `key` names didn't answer for it: what it is now isn't known. */
export function mustAnswer(tree: FileTree, key: unknown): void {
  const host = typeof key === "string" ? parseLiveWorkerId(key)?.host : undefined;
  if (!host || !tree.states.has(host)) return;
  const app = host === CLOUD && tree.late ? tree.files.find((f) => f.key === key)?.app.bundleId : undefined;
  if (!app || tree.late!.has(app) || tree.silent!.has(app)) throw filesUnread([host]);
}

/** The host a file's key names, if it is one besides the cloud. */
export function hostsOf(key: unknown): string[] {
  const host = typeof key === "string" ? parseLiveWorkerId(key)?.host : undefined;
  return host && host !== CLOUD ? [host] : [];
}
