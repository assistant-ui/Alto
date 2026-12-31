import { CLOUD } from "../../../../../packages/protocol/src/live-workers";
import { homeIn, liveWorkerHosts, type LiveWorkerEntry, type LiveWorkerHost, type HostFile } from "../../runtime/live-workers/hosts";
import { getApp } from "../../apps/records/store";
import { sameInstall, type AppSummary } from "../../apps/records/model";
import { backendApp } from "../../runtime/backend/app";
import { listingCurrent } from "../../runtime/live-workers/cache";
import { workersOnHost, listTrash, type TrashEntry } from "../../runtime/live-workers/listing";
import { loadAccount } from "../../account/session";
import { saidNo } from "../../platform/cloud/refusal";
import { claimFiles, noteListed } from "../livefile/records";
import { noteHostApps, rememberHomes } from "../livefile/hosts";
import { withoutTryFiles } from "../trying/try-list";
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
  namesUnread?: boolean;
  trash: (readonly [string, TrashEntry[]])[];
  trashElsewhere: CloudTrashed[];
  sessions: TrashedSession[] | null;
  folders: HostFolder[];
  /** The apps, by DID, whose files and Trash aren't in it: their store is still being asked, or (`silent`) it didn't answer. */
  late: ReadonlySet<string>;
  silent: ReadonlySet<string>;
}

/** Runs `list` for each app that may have LiveWorkers (apps from a URL have none). */
const eachApp = (apps: AppSummary[], list: (app: AppSummary) => Promise<unknown>) => Promise.all(apps.filter((a) => !a.remote).map(list));

const NO_TREE: CloudTreeSoFar = { files: [], folders: [], trash: [], sessions: [], apps: new Set(), waiting: new Set(), silent: new Set() };

/**
 * Asks the cloud for every app's files. `now()`: what it has said so far, undefined until the person's folders are in;
 * `got` hears of each part. An app's files are in once its store has said which there are and the tree what they are called.
 */
export function askCloud(apps: AppSummary[], got?: () => void): { now(): CloudListed | undefined; answer: Promise<CloudListed> } {
  const drops = cloudTreeDrops();
  const homes = new Map<string, string | undefined>();
  const installed = new Set(apps.map((a) => a.bundleId));
  const own = new Map<string, { entries: LiveWorkerEntry[]; trash: TrashEntry[]; unread: boolean }>();
  let tree: () => CloudTreeSoFar | undefined = () => undefined;
  /** The sign-in couldn't be read. */
  let unknown = false;
  let over = false;
  /** The apps whose own answer isn't here and couldn't be asked for, by id. */
  const unasked = new Set<string>();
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
      const unnamed = said.waiting.size > 0 && !said.apps.has(as) && !!its?.entries.some((e) => !said.files.some((f) => f.id === e.id));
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
      namesUnread: said.namesUnread,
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
  const filesByApp = new Map<string, HostFile[]>();
  const trashByApp = new Map<string, CloudTrashed[]>();
  let filesRead = 0;
  let trashRead = 0;
  function append<T extends { app: { did: string } }>(rows: T[], at: number, groups: Map<string, T[]>) {
    for (; at < rows.length; at++) {
      const row = rows[at]!;
      const group = groups.get(row.app.did);
      if (group) group.push(row);
      else groups.set(row.app.did, [row]);
    }
    return at;
  }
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
    filesRead = append(said.files, filesRead, filesByApp);
    trashRead = append(said.trash, trashRead, trashByApp);
    return { unread: false, entries: withoutTryFiles(filesByApp.get(as) ?? []), trash: trashByApp.get(as) ?? [] };
  };
  const answer = Promise.all([
    reading.then((read) => read?.whole.catch(() => {})),
    eachApp(apps, async (a) => {
      const there = await inTree(a.bundleId);
      if (there) {
        own.set(a.id, there);
        if (!there.unread) homes.set(a.bundleId, homeIn(there.entries));
        return got?.();
      }
      // One the tree doesn't have, or with no tree, is asked for by itself: that also has the cloud note it, for the tree to have it from then on.
      const record = listedTo && (await getApp(a.id));
      const full = record && record.bundleId === a.bundleId && sameInstall(record, a) && backendApp(record);
      if (!full) unasked.add(a.id);
      const [entries, trash] = full ? await Promise.all([workersOnHost(full, CLOUD), listTrash(full)]) : [[], []];
      own.set(a.id, { entries: entries ?? [], trash: trash ?? [], unread: !entries || !trash });
      got?.();
    }),
  ]).then(() => {
    over = true;
    const all = now()!;
    if (drops !== cloudTreeDrops()) return all;
    if (listedTo) {
      const user = listedTo;
      const current = listingCurrent(user);
      if (!current()) return all;
      if (homes.size) void rememberHomes(CLOUD, homes, current).catch(() => {});
      const listed = new Map([...all.files, ...all.actors.flatMap(([, list]) => list)].map((f) => [f.id, f.role !== "owner"]));
      void claimFiles(user, new Set(listed.keys()), current)
        .then(() => {
          // Read in part, from before a change, or as they signed out: a file missing from it says nothing.
          if (all.unread || !current()) return;
          // The person's own Trash: theirs still.
          for (const id of [...all.trash.flatMap(([, t]) => t.map((e) => e.id)), ...all.trashElsewhere.map((t) => t.id)]) listed.set(id, false);
          return noteListed(user, listed, new Set(all.actors.flatMap(([app]) => (unasked.has(app) ? [] : [app]))), current);
        })
        .catch(() => {});
    }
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
  const current = listingCurrent(host);
  const stop = new AbortController();
  let unread = false;
  const actors: [string, LiveWorkerEntry[]][] = [];
  const known = new Map<string, boolean>();
  let complete = true;
  // Each app is asked for, beside GET /files: that one can't say an app has no files there (host-client.ts, the wire).
  const asked = eachApp(apps, async (a) => {
    const list = await host.list({ did: a.bundleId }, stop.signal).catch((e: unknown) => {
      complete = false;
      const status = (e as { status?: number } | null)?.status;
      unread ||= !status || !saidNo(status);
    });
    if (list) known.set(a.bundleId, list.length > 0);
    actors.push([a.id, list ?? []]);
  });
  try {
    const files = await host.files(stop.signal);
    await asked;
    for (const file of files) known.set(file.app.did, true);
    await noteHostApps(host.id, known, complete, current).catch(() => {});
    return { files, actors, unread, host: host.id };
  } catch (e) {
    if ((e as { status?: unknown }).status === 404) {
      await asked;
      return { files: [], actors, unread, host: host.id };
    }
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
  first?: Promise<void>;
  whole: Promise<unknown>;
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
  let ready: () => void;
  const first = new Promise<void>((resolve) => (ready = resolve));
  const heard = (listed?: Listed) => {
    if (!r.first) return;
    const now = listed ?? cloud.now();
    if (!now?.files.length && !now?.actors.some(([, files]) => files.length)) return;
    // Only the first files wake a waiting page early. Its next read waits for the rest.
    r.first = undefined;
    ready();
  };
  const part = <T extends Listed>(host: FileHost, answer: Promise<T>): Part<T> => {
    const p: Part<T> = { host, answer };
    answer.then((value) => {
      p.value = value;
      p.over = true;
      heard(value);
    }, () => (p.over = true));
    return p;
  };
  const cloud = askCloud(apps, heard);
  const others = hosts.map((h) => part(h.id, listHost(h, apps)));
  const whole = Promise.allSettled([cloud.answer, ...others.map((h) => h.answer)]);
  const r: Round = { at, cloud: Object.assign(part(CLOUD, cloud.answer), { now: cloud.now }), hosts: others, first, whole };
  void whole.then(() => (r.ended = Date.now()));
  return (round = r);
}
