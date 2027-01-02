import { pathTo } from "alto-ui/files";
import { CLOUD, parseLiveWorkerId, type Role } from "../../../../../packages/protocol/src/live-workers";
import type { LiveWorkerEntry, AppRef, HostFile } from "../../runtime/live-workers/hosts";
import type { AppSummary } from "../../apps/records/model";
import type { CloudFolder } from "./cloud-tree";
import type { LiveFile } from "../livefile/records";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { type FileHost, DEVICE } from "../location";

export interface HomeFile {
  /** Its LiveWorker's id, or its live file's id for a file on this device. */
  key: string;
  app: AppSummary;
  /** Its name as it shows (fileName), else its app's. */
  title: string;
  /** Its name as it is, when it has one: what saves it or sends it to its host uses this (savedName), not `title`. */
  saved?: string;
  host: FileHost;
  /** The LiveWorker it is, if it is one. */
  liveWorker?: string;
  /** The user's role in it, as its host lists it (unknown for one only this device remembers). */
  role?: Role;
  /** This device's live file for it, once opened here. */
  liveFile?: LiveFile;
  home?: true;
  /** A workspace: the LiveWorkers it names (Home shows it instead of them). */
  workspace?: string[];
  /** When it was last opened here (or made). */
  at?: number;
  /** Its app isn't on this device: `app` is a stand-in, and opening the file installs it from here first. */
  install?: AppRef;
  /** Its storage in bytes, when its host reports it. */
  size?: number;
  /** Open to the web: requests from anywhere reach it. */
  openWeb?: true;
  /** The room for its blobs its owner gave it past the 1 GB every file has, in bytes. */
  storage?: number;
  /** Someone besides its owner holds a role in it. */
  shared?: true;
  /** The user's own cloud file, with a share link that works now. */
  link?: true;
  /** The folder it is in on its host, by id (at the top when absent). */
  folder?: string;
  /** Its host hasn't said where it is, or what it is called: this is what the device knows of it. */
  unplaced?: true;
  /** Its address on its host, /<owner's handle>/<folders>/<name>. */
  path?: string;
  /** A cloud listing lacked the shared name or just its address. */
  nameGap?: "title" | "path";
  /** Unsaved draft: exists on its host, not placed in Drive yet. */
  draft?: true;
  /** A cloud file: somebody gave it that name, not its app's title or Alto's number. */
  named?: true;
  /** When it last changed, when its host says. */
  updated?: number;
}

/** A file's name as its host keeps it: for whatever saves it, or has its host compare it. `title` may leave letters out. */
export const savedName = (f: Pick<HomeFile, "title" | "saved">) => f.saved ?? f.title;

/** What a host says of a file besides its entry: its name there, its folder, its address, whether it is a draft, and whether a link to it works. */
export type HostName = Pick<HostFile, "title" | "folder" | "path" | "draft" | "link" | "named">;

/**
 * Home's list: each app's LiveWorkers (by app id) and this device's live files, one
 * entry per file, most recently opened first. A live file of a LiveWorker is that
 * LiveWorker's file; LiveWorkers no host lists any more still show from their live file,
 * but for someone else's that the cloud listed before (LiveFile.unlisted).
 * `others`: hosts' files of apps not on this device, shown with the app their
 * host names. `named`: each file's name and folder as its host keeps them (the
 * cloud's Drive); a host's name wins over this device's. `unread`: the hosts whose answer isn't whole.
 */
export function homeFiles(
  apps: AppSummary[],
  liveFiles: LiveFile[],
  liveWorkers: Map<string, LiveWorkerEntry[]>,
  { hidden, trashed, unread }: { hidden?: ReadonlySet<string>; trashed?: ReadonlySet<string>; unread?: { has(host: FileHost): boolean } } = {},
  others: HostFile[] = [],
  named: ReadonlyMap<string, HostName> = new Map(),
): HomeFile[] {
  const byId = new Map(apps.map((a) => [a.id, a]));
  const out = new Map<string, HomeFile>();
  const installed = new Set(apps.map((a) => a.bundleId));
  for (const f of others) {
    const ref = parseLiveWorkerId(f.id);
    if (!ref || installed.has(f.app.did)) continue;
    const app = { id: "", key: f.app.did, bundleId: f.app.did, name: f.app.name ?? f.name, size: 0, addedAt: 0 } as AppSummary;
    out.set(f.id, { key: f.id, app, ...titled(f.title || f.initialTitle, app), host: ref.host, liveWorker: f.id, role: f.role, ...(f.home ? { home: true as const } : {}), install: f.app, ...hostFacts(f), ...placed(f) });
  }
  for (const g of liveFiles) {
    const app = byId.get(g.app);
    if (!app) continue;
    const host = g.actor ? (parseLiveWorkerId(g.actor)?.host ?? CLOUD) : g.live ? CLOUD : DEVICE;
    const key = g.actor ?? g.id;
    // Two live files of one LiveWorker: the most recent wins.
    const at = g.openedAt ?? g.createdAt;
    const had = out.get(key);
    if (had && (had.at ?? 0) >= at) continue;
    // A draft made without an account: only this browser knows of it (guest.ts), so what its host would say is said here.
    out.set(key, { key, app, ...titled(g.title, app), host, ...(g.actor ? { liveWorker: g.actor, ...(g.guest ? {} : { unplaced: true as const }) } : {}), ...(g.guest ? { role: "owner" as const, draft: true as const } : {}), ...(g.actors ? { workspace: g.actors } : {}), liveFile: g, at });
  }
  for (const [appId, entries] of liveWorkers) {
    const app = byId.get(appId);
    if (!app) continue;
    for (const e of entries) {
      const ref = parseLiveWorkerId(e.id);
      if (!ref) continue;
      const had = out.get(e.id);
      const n = named.get(e.id);
      out.set(e.id, {
        key: e.id,
        app,
        ...titled(n?.title || had?.liveFile?.title || e.initialTitle, app),
        host: ref.host,
        liveWorker: e.id,
        role: e.role,
        ...(had?.liveFile ? { liveFile: had.liveFile, at: had.at } : {}),
        // Its host keeps the mark of an app that has no home file any more.
        ...(e.home && app.home ? { home: true as const } : {}),
        ...hostFacts(e),
        // The cloud says it later (its tree). Another host has said all it will, unless its answer isn't whole: then what was known of the file stays (keepingFiles).
        ...(n ? placed(n) : ref.host === CLOUD || unread?.has(ref.host) ? { unplaced: true as const } : {}),
      });
    }
  }
  // A workspace's LiveWorkers show as the workspace.
  const inWorkspace = new Set(liveFiles.filter((g) => g.actors && byId.has(g.app)).flatMap((g) => g.actors!));
  // Known here alone, and not the person's to open any more; in the cloud's Trash, or someone else's removed from Files here. A device may have a mark of the person's own from before: it counts no more.
  return [...out.values()].filter((f) => !f.liveWorker || (!(f.liveFile?.unlisted && !f.role) && !inWorkspace.has(f.liveWorker) && !trashed?.has(f.liveWorker) && (f.role === "owner" || !hidden?.has(f.liveWorker)))).sort(lastOpenedFirst);
}
/** Carry only display data from a confirmed shared row. Roles and membership always come from the new list. */
export function keepingNames(files: HomeFile[], before: HomeFile[] | undefined): HomeFile[] {
  if (!before || !files.some((f) => f.nameGap)) return files;
  const known = new Map(before.map((f) => [f.key, f]));
  return files.map((f) => {
    if (!f.nameGap || f.host !== CLOUD || !f.shared || !f.role || f.role === "owner") return f;
    const old = known.get(f.key);
    if (!old?.shared || old.host !== f.host || old.app.bundleId !== f.app.bundleId || old.role === "owner" || !old.saved) return f;
    if (f.nameGap === "path" && f.saved !== old.saved) return f;
    return { ...f, title: old.title, saved: old.saved, path: f.path ?? old.path };
  }).sort(lastOpenedFirst);
}

/** A file's name, as it shows and as it is. */
export const titled = (saved: string | undefined, app: Pick<AppSummary, "name">, none = app.name): Pick<HomeFile, "title" | "saved"> => ({ title: fileName(saved) ?? none, ...(saved ? { saved } : {}) });
export const lastOpenedFirst = (a: HomeFile, b: HomeFile) => (b.at ?? 0) - (a.at ?? 0) || a.title.localeCompare(b.title) || a.key.localeCompare(b.key);

/** What a host says of a file's storage, sharing and changes, whether or not its app is on this device. */
const hostFacts = (e: LiveWorkerEntry): Pick<HomeFile, "nameGap" | "size" | "openWeb" | "storage" | "shared" | "updated"> => ({
  ...("nameGap" in e && (e.nameGap === "title" || e.nameGap === "path") && { nameGap: e.nameGap }),
  ...(typeof e.size === "number" ? { size: e.size } : {}),
  ...(e.openWeb ? { openWeb: true as const } : {}),
  ...(typeof e.storage === "number" ? { storage: e.storage } : {}),
  ...(e.shared ? { shared: true as const } : {}),
  ...(typeof e.updated === "number" ? { updated: e.updated } : {}),
});

const placed = (f: HostName): Pick<HomeFile, "folder" | "path" | "draft" | "link" | "named"> => ({
  ...(f.folder ? { folder: f.folder } : {}),
  ...(f.path ? { path: f.path } : {}),
  ...(f.draft ? { draft: true as const } : {}),
  ...(f.link ? { link: true as const } : {}),
  ...(f.named ? { named: true as const } : {}),
});

/** A folder on a host (the cloud's Drive). */
export interface HostFolder extends CloudFolder {
  host: FileHost;
}

/** A folder's names from its host's top (["Work", "Plans"]): none at the top or for a folder it doesn't know. */
export function folderNames(folders: readonly HostFolder[], id: string | undefined, host: FileHost = CLOUD): string[] {
  return id ? pathTo({ folders }, host, id).map((f) => f.name) : [];
}
