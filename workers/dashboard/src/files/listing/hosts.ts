import { CLOUD } from "../../lib/live-workers/model";
import { liveWorkerHosts, type LiveWorkerEntry, type LiveWorkerHost, type HostFile } from "../../runtime/live-workers/hosts";
import { getApp } from "../../apps/records/store";
import type { AppSummary } from "../../apps/records/model";
import { backendApp } from "../../runtime/backend/app";
import { listLiveWorkers, listTrash, type TrashEntry } from "../../runtime/live-workers/listing";
import { loadAccount } from "../../account/session";
import { claimFiles } from "../livefile/records";
import { noteHostApps, rememberHome } from "../livefile/hosts";
import { withoutTryFiles } from "../../lib/try-list";
import type { FileHost } from "../location";
import type { HostName, HostFolder } from "./entries";
import { rememberTrash } from "../trash/entries";
import { appIn, cloudTreeSoFar, filesOfApp, type CloudTrashed, type CloudTreeSoFar, type TrashedSession } from "./cloud-tree";
import { cloudTreeDrops } from "./cloud-cache";

/** One host's part of a listing, or the cloud's. `unread`: it couldn't be asked, so an empty list says nothing. */
export interface Listed {
  files: HostFile[];
  /** Each installed app's LiveWorkers there, by app id. */
  actors: (readonly [string, LiveWorkerEntry[]])[];
  unread?: boolean;
  host: FileHost;
}
export interface CloudListed extends Listed {
  trash: (readonly [string, TrashEntry[]])[];
  trashElsewhere: CloudTrashed[];
  sessions: TrashedSession[] | null;
  folders: HostFolder[];
  /** The apps, by DID, whose files and Trash aren't in it: their store is still being asked, or (`silent`) it didn't answer. */
  late: ReadonlySet<string>;
  silent: ReadonlySet<string>;
}

/** Runs `list` for each app that may have LiveWorkers (apps from a URL have none). */
const eachApp = (apps: AppSummary[], list: (app: AppSummary, full: ReturnType<typeof backendApp> | undefined) => Promise<unknown>) =>
  Promise.all(
    apps
      .filter((a) => !a.remote)
      .map(async (a) => {
        const full = await getApp(a.id);
        await list(a, full && backendApp(full));
      }),
  );

const NO_TREE: CloudTreeSoFar = { files: [], folders: [], trash: [], sessions: [], apps: new Set(), waiting: new Set(), silent: new Set() };

/**
 * Asks the cloud for every app's files. `now()`: what it has said so far, undefined until the person's folders are in;
 * `got` hears of each part. An app's files are in once its store has said which there are and the tree what they are called.
 */
export function askCloud(apps: AppSummary[], got?: () => void): { now(): CloudListed | undefined; answer: Promise<CloudListed> } {
  const installed = new Set(apps.map((a) => a.bundleId));
  const own = new Map<string, { entries: LiveWorkerEntry[]; trash: TrashEntry[]; unread: boolean }>();
  let tree: () => CloudTreeSoFar | undefined = () => undefined;
  /** The sign-in couldn't be read. */
  let unknown = false;
  let over = false;
  /** Who it lists them to. */
  let listedTo: string | undefined;
  const now = (): CloudListed | undefined => {
    const said = tree() ?? (over ? NO_TREE : undefined);
    if (!said) return undefined;
    // With the tree cut off on its way, what it hadn't said yet isn't known.
    const late = new Set(over ? [] : said.waiting);
    const silent = new Set([...said.silent, ...(over ? said.waiting : [])]);
    const actors: [string, LiveWorkerEntry[]][] = [];
    const trash: [string, TrashEntry[]][] = [];
    /** Files, and apps by the DID the tree has them by, of apps here that aren't in: never shown as an app's that isn't here. */
    const heldIds = new Set<string>();
    const heldApps = new Set<string>();
    for (const { id, bundleId: did } of apps.filter((a) => !a.remote)) {
      const its = own.get(id);
      // An app that moved is in the tree by its newest DID, while this device may still run it as the one before.
      const as = appIn(said, did) ?? did;
      // An app the tree doesn't have yet: its files wait for their names while the tree is still coming, or go with it where it was cut off. With no tree at all, they show as this device knows them.
      const unnamed = !!tree() && !!its?.entries.some((e) => !said.files.some((f) => f.id === e.id)) && !said.apps.has(as) && said.waiting.size > 0;
      // By the DID it has here.
      if (as !== did && late.delete(as)) late.add(did);
      if (as !== did && silent.delete(as)) silent.add(did);
      if (its && (its.unread || (unnamed && over))) silent.add(did);
      if (!its || (unnamed && !silent.has(did))) late.add(did);
      if (!its || unnamed) {
        heldApps.add(as);
        for (const e of its?.entries ?? []) heldIds.add(e.id);
        continue;
      }
      actors.push([id, its.entries]);
      trash.push([id, its.trash]);
    }
    const unread = unknown || (over && !tree());
    return {
      files: withoutTryFiles(said.files).filter((f) => !heldApps.has(f.app.did) && !heldIds.has(f.id)),
      actors,
      trash,
      trashElsewhere: said.trash.filter((t) => !installed.has(t.app.did)),
      sessions: said.sessions,
      folders: said.folders.map((f) => ({ ...f, host: CLOUD })),
      late,
      // None of it is known then, whatever the apps' stores said.
      silent: unread ? new Set() : silent,
      unread: unread || silent.size > 0,
      host: CLOUD,
    };
  };
  const reading = loadAccount()
    .catch(() => ({ status: "unavailable" as const, unreachable: true as const }))
    .then((account) => {
      if (account.status !== "signed-in") {
        unknown = account.status === "unavailable" && !!account.unreachable;
        tree = () => NO_TREE;
        return undefined;
      }
      listedTo = account.user.id;
      const read = cloudTreeSoFar(account.user.id, got);
      tree = read.now;
      return read;
    });
  /**
   * What the tree says of an app that is in it: the same as its store would, asked by itself. One whose store didn't answer the
   * tree isn't asked again: its files have no names then, and aren't listed. Undefined where it has to be asked.
   */
  const inTree = async (did: string) => {
    const has = filesOfApp(did);
    const read = await reading;
    await read?.enough((t) => has(t) || t.silent.has(appIn(t, did) ?? "")).catch(() => {});
    const said = read?.now();
    const as = said && appIn(said, did);
    if (!as) return undefined;
    if (!has(said)) return { entries: [], trash: [], unread: true };
    return { unread: false, entries: withoutTryFiles(said.files.filter((f) => f.app.did === as)), trash: said.trash.filter((t) => t.app.did === as) };
  };
  const answer = Promise.all([
    reading.then((read) => read?.whole.catch(() => {})),
    eachApp(apps, async (a, full) => {
      const there = full && (await inTree(a.bundleId));
      if (there) {
        own.set(a.id, there);
        if (!there.unread) void rememberHome(a.bundleId, CLOUD, there.entries.find((e) => e.home)?.id).catch(() => {});
        return got?.();
      }
      // One the tree doesn't have, or with no tree, is asked for by itself: that also has the cloud note it, for the tree to have it from then on.
      const [listed, trash] = full ? await Promise.all([listLiveWorkers(full, []), listTrash(full)]) : [{ entries: [], missing: [] }, []];
      own.set(a.id, { entries: listed.entries, trash: trash ?? [], unread: listed.missing.length > 0 || !trash });
      got?.();
    }),
  ]).then(() => {
    over = true;
    const all = now()!;
    if (listedTo) void claimFiles(listedTo, new Set([...all.files.map((f) => f.id), ...all.actors.flatMap(([, list]) => list.map((e) => e.id))])).catch(() => {});
    // What was in Trash stays known while part of it can't be read.
    rememberTrash([...all.trash.flatMap(([, t]) => t.map((e) => e.id)), ...all.trashElsewhere.map((t) => t.id)], !!all.unread);
    return all;
  });
  return { now, answer };
}

/** The cloud's files once those of these keys are among them, or all are in. */
export function cloudWith(keys: readonly string[], apps: AppSummary[]): Promise<CloudListed> {
  return new Promise((resolve, reject) => {
    const look = () => {
      const now = asked.now();
      if (now && keys.every((key) => now.actors.some(([, list]) => list.some((e) => e.id === key)) || now.files.some((f) => f.id === key))) resolve(now);
    };
    const asked = askCloud(apps, look);
    asked.answer.then(resolve, reject);
  });
}

/** A host that doesn't answer lists nothing, and one that doesn't for one app isn't all read; one that predates GET /files still lists each app's. */
export async function listHost(host: LiveWorkerHost, apps: AppSummary[]): Promise<Listed> {
  const stop = new AbortController();
  let unread = false;
  const actors: [string, LiveWorkerEntry[]][] = [];
  const asked = eachApp(apps, async (a, full) => {
    const list = await (full ? host.list(full, stop.signal) : Promise.resolve([])).catch((e: unknown) => {
      // A refusal is an answer (its status); no answer isn't.
      unread ||= typeof (e as { status?: unknown }).status !== "number";
      return [];
    });
    actors.push([a.id, list]);
  });
  const read = async (files: HostFile[]): Promise<Listed> => (await asked, { files, actors, unread, host: host.id });
  try {
    const all = await read(await host.files(stop.signal));
    const dids = new Map(apps.map((a) => [a.id, a.bundleId]));
    await noteHostApps(host.id, [...all.files.map((f) => f.app.did), ...all.actors.flatMap(([id, list]) => (list.length ? [dids.get(id)!] : []))]).catch(() => {});
    return all;
  } catch (e) {
    if ((e as { status?: unknown }).status === 404) return read([]);
    // What is still being asked of it ends too.
    stop.abort();
    await asked;
    return { files: [], actors, unread: true, host: host.id };
  }
}

export function together(apps: AppSummary[], cloud: CloudListed | undefined, hosts: Listed[]) {
  const installed = new Set(apps.map((a) => a.bundleId));
  const all = [...(cloud ? [cloud] : []), ...hosts];
  const files = all.flatMap((x) => x.files);
  const actors = new Map<string, LiveWorkerEntry[]>();
  for (const [id, entries] of all.flatMap((x) => x.actors)) actors.set(id, [...(actors.get(id) ?? []), ...entries]);
  return {
    apps,
    actors,
    trash: new Map(cloud?.trash),
    trashElsewhere: cloud?.trashElsewhere ?? [],
    sessions: cloud ? cloud.sessions : [],
    others: files.filter((f) => !installed.has(f.app.did)),
    named: new Map<string, HostName>(files.filter((f) => f.title || f.folder || f.path).map((f) => [f.id, { title: f.title, folder: f.folder, path: f.path, draft: f.draft, link: f.link, named: f.named }])),
    // Other hosts keep no folders yet.
    folders: cloud?.folders ?? [],
  };
}

/** How long a round's answers are kept once all are in. */
const KEPT_MS = 2_000;

/** One host's part of a round, as it comes. */
interface Part<T> {
  host: FileHost;
  answer: Promise<T>;
  /** Unset with `over`: it failed. */
  value?: T;
  over?: boolean;
}
/** One asking of every host, which filesSoFar's calls join until each has answered. */
interface Round {
  at: unknown[];
  cloud: Part<CloudListed> & { now(): CloudListed | undefined };
  hosts: Part<Listed>[];
  ended?: number;
}
let round: Round | undefined;

/** What a round is of: it is another once a file, the apps or the hosts changed. */
export const roundOf = (apps: AppSummary[]): unknown[] => [cloudTreeDrops(), ...liveWorkerHosts(), ...apps.map((a) => a.id)];

/** The round going on now or just ended, if nothing changed since it began. */
export function goingRound(at: unknown[]): Round | undefined {
  const had = round;
  return had && had.at.length === at.length && had.at.every((x, i) => x === at[i]) && (had.ended === undefined || Date.now() - had.ended < KEPT_MS) ? had : undefined;
}

/** That round, or a new one. */
export function currentRound(apps: AppSummary[]): Round {
  const at = roundOf(apps);
  const had = goingRound(at);
  if (had) return had;
  const hosts = liveWorkerHosts();
  const part = <T extends Listed>(host: FileHost, answer: Promise<T>): Part<T> => {
    const p: Part<T> = { host, answer };
    answer.then((value) => (p.value = value)).catch(() => {}).finally(() => (p.over = true));
    return p;
  };
  const cloud = askCloud(apps);
  const r: Round = { at, cloud: Object.assign(part(CLOUD, cloud.answer), { now: cloud.now }), hosts: hosts.map((h) => part(h.id, listHost(h, apps))) };
  void Promise.allSettled([r.cloud.answer, ...r.hosts.map((h) => h.answer)]).then(() => (r.ended = Date.now()));
  return (round = r);
}
