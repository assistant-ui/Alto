// Grains: the user's files on this device (decision 19). A grain is one
// instance of an app: a file on this device, or an actor on one of the
// user's hosts that this device has opened. It references the app's code
// (the signed bundle in `apps`). Home lists every file (src/lib/files.ts):
// these, and the actors every host lists.
//
// Every grain of an app runs on the app's one origin (label(DID)), so local
// grains share its storage. Apps keep them apart with appos.grain().id; the
// app's first grain (`primary`) owns what the origin held before grains.
import { listApps, removeApp, type AppSummary, type InstalledApp } from "./apps";
import { GRAINS, META, req, store } from "./db";

export interface Grain {
  id: string;
  /** The app record (`apps` store) holding its code. */
  app: string;
  /** The app's DID. */
  did: string;
  /** "local": on this device only. "cloud": an actor, on any host (its id names it). */
  kind: "local" | "cloud";
  /** Cloud grains: the actor's id. */
  actor?: string;
  /** A workspace (apps with appos.multiple): the actors it names, on any hosts. Home shows it instead of them. */
  actors?: string[];
  /** Local grains made from a file link (/a/<did>/<name>#d=…): the link's name. */
  link?: string;
  /**
   * A live file in the appOS cloud (/f/<id>#k=<key>): its data lives there and
   * syncs with everyone who has the link. No owner; the key is the capability.
   */
  live?: { id: string; key: string };
  /** Shown on Home and in the tab; the app's name when missing. */
  title?: string;
  /** How it got here. */
  from: "home" | "link" | "file" | "new";
  /** The app's first grain: it owns the origin's data from before grains. */
  primary?: boolean;
  createdAt: number;
  openedAt?: number;
  /** SHA-512 of the build it last ran (the inner .wbn, like share links). */
  hash?: string;
}

const REMOVED_PREFIX = "grains-removed:";
const HIDDEN = "home-hidden";
const CHANGED = "appos:grains-changed";

export function notifyGrainsChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGED));
}

/** Calls `fn` whenever grains or Home change. */
export function onGrainsChanged(fn: () => void): () => void {
  window.addEventListener(CHANGED, fn);
  return () => window.removeEventListener(CHANGED, fn);
}

async function allGrains(): Promise<Grain[]> {
  return (await req((await store("readonly", GRAINS)).getAll())) as Grain[];
}

async function putGrain(g: Grain) {
  await req((await store("readwrite", GRAINS)).put(g));
}

export function listGrains(): Promise<Grain[]> {
  return allGrains();
}

export async function getGrain(id: string): Promise<Grain | undefined> {
  return req((await store("readonly", GRAINS)).get(id));
}

/** An app's grains, most recently opened first. */
export async function grainsOf(appId: string): Promise<Grain[]> {
  return sortRecent((await listGrains()).filter((g) => g.app === appId));
}

export function sortRecent(grains: Grain[]): Grain[] {
  return [...grains].sort((a, b) => (b.openedAt ?? b.createdAt) - (a.openedAt ?? a.createdAt));
}

/** The title to show: the grain's own, else the app's name. */
export function grainTitle(g: Pick<Grain, "title">, app: Pick<AppSummary, "name"> | undefined): string {
  return g.title || app?.name || "Untitled";
}

/** Makes a grain of `app`. The first grain of an app takes the app's id. */
export async function createGrain(
  app: Pick<InstalledApp, "id" | "bundleId" | "name">,
  opts: {
    kind?: "local" | "cloud";
    actor?: string;
    actors?: string[];
    link?: string;
    live?: { id: string; key: string };
    from: Grain["from"];
    title?: string;
  },
): Promise<Grain> {
  const existing = (await listGrains()).filter((g) => g.app === app.id);
  const first = existing.length === 0 && !(await getGrain(app.id));
  const kind = opts.kind ?? "local";
  const grain: Grain = {
    id: first ? app.id : crypto.randomUUID(),
    app: app.id,
    did: app.bundleId,
    kind,
    ...(kind === "cloud" ? (opts.actors ? { actors: [...opts.actors] } : { actor: opts.actor }) : opts.link ? { link: opts.link } : {}),
    ...(kind === "local" && opts.live ? { live: { id: opts.live.id, key: opts.live.key } } : {}),
    ...(opts.title ? { title: opts.title } : !first && opts.from === "new" ? { title: `${app.name} ${existing.length + 1}` } : {}),
    from: opts.from,
    ...(first ? { primary: true } : {}),
    createdAt: Date.now(),
  };
  await putGrain(grain);
  // Opened again (a share link, the picker): back on Home.
  if (grain.actor) await unhide(grain.actor);
  notifyGrainsChanged();
  return grain;
}

/** The app's grain for an actor, if this device has one. */
export async function findActorGrain(appId: string, actor: string): Promise<Grain | undefined> {
  return (await listGrains()).find((g) => g.app === appId && g.kind === "cloud" && g.actor === actor);
}

/** The app's local grain made from the file link named `link`, if this device has one. */
export async function findLinkGrain(appId: string, link: string): Promise<Grain | undefined> {
  return (await listGrains()).find((g) => g.app === appId && g.kind === "local" && g.link === link);
}

/** The app's grain for a live file, if this device has one. */
export async function findLiveGrain(appId: string, fileId: string): Promise<Grain | undefined> {
  return (await listGrains()).find((g) => g.app === appId && g.live?.id === fileId);
}

export async function updateGrain(id: string, patch: Partial<Pick<Grain, "title" | "openedAt" | "hash" | "live">>) {
  const g = await getGrain(id);
  if (!g) return;
  await putGrain({ ...g, ...patch });
  // Home sorts by when a file was opened.
  notifyGrainsChanged();
}

/** A new file on this device. New (on Home, or appos.newGrain()) makes an actor instead when the app has them (src/lib/files.ts). */
export function newGrain(app: Pick<InstalledApp, "id" | "bundleId" | "name">) {
  return createGrain(app, { from: "new" });
}

// --- Removing

/** Erases an app origin's own data (localStorage, IndexedDB, caches, OPFS). */
export type Eraser = (app: AppSummary) => Promise<void>;

/**
 * Deletes a grain and its data. Local data: when it was the app's last local
 * grain, the app origin's storage is erased; otherwise the app is told at its
 * next launch (appos.onGrainRemoved), since grains share the origin. A cloud
 * grain leaves this device; the actor stays on its host.
 */
export async function deleteGrain(id: string, erase: Eraser): Promise<void> {
  const g = await getGrain(id);
  if (!g) return;
  await req((await store("readwrite", GRAINS)).delete(id));
  const rest = (await listGrains()).filter((o) => o.app === g.app);
  const app = (await listApps()).find((a) => a.id === g.app);
  if (g.kind === "local" && app) {
    if (rest.some((o) => o.kind === "local")) await noteRemoved(g.app, g.id);
    else await erase(app).catch((e) => console.warn("[appos] could not erase", app.name, e));
  }
  notifyGrainsChanged();
}

/**
 * Separates a workspace: each actor it names becomes a file of its own on this
 * device (the one there is, or a new one), and the workspace goes. Nothing
 * changes on the actors' hosts. Answers the actors.
 */
export async function separateWorkspace(id: string, erase: Eraser): Promise<string[]> {
  const ws = await getGrain(id);
  if (!ws?.actors) throw new Error("That file isn't a workspace.");
  const app = (await listApps()).find((a) => a.id === ws.app);
  for (const actor of ws.actors) {
    if (!(await findActorGrain(ws.app, actor))) await createGrain({ id: ws.app, bundleId: ws.did, name: app?.name ?? "" }, { kind: "cloud", actor, from: "file" });
  }
  await deleteGrain(ws.id, erase);
  return ws.actors;
}

/** Removes an app (Apps → Remove): its files on this device, their data and its code. Actors stay on their hosts. */
export async function removeAppWithFiles(appId: string, erase: Eraser): Promise<void> {
  for (const g of await grainsOf(appId)) await deleteGrain(g.id, erase);
  const app = (await listApps()).find((a) => a.id === appId);
  if (app) {
    await erase(app).catch(() => {});
    await removeApp(appId);
  }
  notifyGrainsChanged();
}

/** Actors removed from Home on this device (Remove from Home: shared files the user doesn't own). */
export async function hiddenActors(): Promise<Set<string>> {
  return new Set(((await req((await store("readonly", META)).get(HIDDEN))) as string[] | undefined) ?? []);
}

/** Remove from Home: the actor stays on its host for its owner and members; this device stops showing it. */
export async function hideActor(actor: string, erase: Eraser): Promise<void> {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HIDDEN))) as string[] | undefined) ?? [];
  await req(s.put([...new Set([...list, actor])].slice(-1000), HIDDEN));
  await deleteActorGrains(actor, erase);
}

async function unhide(actor: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(HIDDEN))) as string[] | undefined) ?? [];
  if (list.includes(actor)) await req(s.put(list.filter((a) => a !== actor), HIDDEN));
}

/** Deletes this device's grains of an actor (it was deleted on its host, or removed from Home). */
export async function deleteActorGrains(actor: string, erase: Eraser): Promise<void> {
  for (const g of await listGrains()) if (g.actor === actor) await deleteGrain(g.id, erase);
  notifyGrainsChanged();
}

async function noteRemoved(appId: string, grainId: string) {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  await req(s.put([...new Set([...list, grainId])].slice(-200), REMOVED_PREFIX + appId));
}

/** Grains of this app deleted since it last ran; cleared once the app has them. */
export async function takeRemoved(appId: string): Promise<string[]> {
  const s = await store("readwrite", META);
  const list = ((await req(s.get(REMOVED_PREFIX + appId))) as string[] | undefined) ?? [];
  if (list.length) await req(s.delete(REMOVED_PREFIX + appId));
  return list;
}
