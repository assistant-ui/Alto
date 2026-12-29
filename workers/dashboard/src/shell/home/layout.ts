import { copyOf } from "../../../app-moves";
import { META, HOME_HIDDEN, req, transaction } from "../../lib/db";
import type { FolderLook } from "alto-ui/folder";
import { DRAW_ENTRY, STARTER, STARTERS, slotKeys, standInKeys, starterKey } from "../../lib/public-apps";
import { appIcon, type HomeApp } from "./home-records";
import { STORE_ID } from "../tabs/tab-ids";
import { movedFromOf, type AppSummary } from "../../apps/records/model";

/** Orders apps as Home has them: those never placed by when they came. */
export function sortApps(apps: AppSummary[], saved: SavedHome): AppSummary[] {
  const names = iconNames(apps.filter((a) => !a.brought));
  const byKey = new Map([...apps].sort((a, b) => a.addedAt - b.addedAt).map((a) => [names.get(a.id) ?? a.id, a]));
  return placed([...byKey.keys()], renamed(saved, names)).map((key) => byKey.get(key)!);
}

/**
 * The icons Home adds by itself, in this order, which stand at its end until the person moves them: the store, and two of the
 * store's apps, Browse and Alto examples. Browse is for everyone signed in (public-apps.ts BROWSE_ENTRY);
 * the other two are the store's members'. Agents, Developer and Settings have no icon on Home, in any view: Agents is in Settings,
 * Settings in the account's menu, Developer is Create's and Quick Open's.
 */
const LAST = [STORE_ID, "browse", "examples"];
/** What a saved layout may call the icons of these apps, to the key each has: one of SLOTS has the slot's, any other its id, and one placed before it was here has its name in the account (home-sync.ts), or was a starter's. */
export function iconNames(apps: readonly AppSummary[]): Map<string, string> {
  const slots = slotKeys(apps);
  const starters = STARTERS.flatMap((e) => {
    const here = copyOf(apps, e.id);
    return here ? [[starterKey(e.id), here.id] as const] : [];
  });
  return new Map([...slots, ...starters, ...apps.map((a) => [appIcon(a.bundleId, movedFromOf(a)), slots.get(a.id) ?? a.id] as const)]);
}

/**
 * Where Home's icons (`keys`) go: as last saved, then the ones never placed, then those of the dock, which Home had until
 * Dec 25, 2026 and a saved layout may still name, and those it began with (LAST). They are the grid's own once the person
 * moves an icon: nothing saved changes before that. The saved layout also places the icons hidden for now (the store's,
 * offline): each comes back where it was (withHidden).
 */
export function placed(keys: string[], saved: SavedHome): string[] {
  const known = new Set([...saved.order, ...(saved.dock ?? [])]);
  const last = [...(saved.dock ?? []), ...LAST.filter((k) => !known.has(k))].filter((k) => keys.includes(k));
  const rank = new Map(saved.order.map((k, i) => [k, i]));
  // A stable sort: icons never placed keep the order they came in, after the placed ones.
  return [...keys.filter((k) => !last.includes(k)).sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity)), ...last];
}

/** The saved layout with each icon by the key it has now (`names`: what it was saved by, to its key): the place saved by the old name, which is where it was last seen, over one saved by the new. */
export function renamed(saved: SavedHome, names: ReadonlyMap<string, string>): SavedHome {
  const lists = [saved.order, saved.dock ?? [], saved.hidden ?? []];
  if (!lists.some((l) => l.some((k) => names.has(k)))) return saved;
  const placed = new Set([...saved.order, ...(saved.dock ?? [])].flatMap((k) => names.get(k) ?? []));
  const at = (l: string[]) => l.filter((k) => !placed.has(k)).map((k) => names.get(k) ?? k);
  return { ...saved, order: at(saved.order), ...(saved.dock && { dock: at(saved.dock) }), ...(saved.hidden && { hidden: [...new Set(saved.hidden.map((k) => (k.startsWith(STARTER) ? k : (names.get(k) ?? k))))] }) };
}

export const ORDER_KEY = "home-order";

export const DOCK_KEY = "home-dock";
/** Named for Draw, the one app a Home started with at first: `true` there, from then, is Draw removed. */
const NO_STARTER_KEY = "home-no-draw";
const AWAY_KEY = "home-away";
/** Which of HOME_HIDDEN's a Remove took off, till home-sync.ts has noted it. An Alto from before Dec 26, 2026 doesn't know it. */
const REMOVED_KEY = "home-removed";
const removedStarters = (kept: unknown): string[] => (kept === true ? [DRAW_ENTRY.id] : Array.isArray(kept) ? (kept as string[]) : []);
/**
 * The icons off Home, by their keys. Until Dec 19, 2026 a starter that was removed was kept apart (NO_STARTER_KEY), and
 * gone for good: it is off Home as any other now, and the next change here keeps it with them.
 */
const hiddenKeys = (hidden: unknown, noStarter: unknown): string[] => [
  ...new Set([...(Array.isArray(hidden) ? (hidden as string[]) : []), ...removedStarters(noStarter).map((id) => STARTER + id)]),
];

/**
 * Home's saved layout: the ids of its icons (an app's id, or one of the shell's own: pages/dashboard.tsx SHELL_KEYS,
 * such as "store" or "browse") in the grid's order, and the ones in the dock in its order. Home had
 * the dock until Dec 25, 2026: one saved there stands after the grid's (placed), until the person
 * moves an icon.
 */
export interface SavedHome {
  order: string[];
  dock?: string[];
  /**
   * The icons the person took off Home, by their keys: hidden (Hide from Home, which Browse's Add to Home undoes), or removed:
   * an app Home has an icon for by itself (lib/public-apps.ts standInKeys), or the store's own, which Home's
   * menu puts back. Ask Alto's is "chat". No update, catalog or sign-in takes one out again: only the person does.
   */
  hidden?: string[];
  /** Those of `hidden` the person pressed Remove for, till that is noted for their other devices (home-sync.ts show): every other one is only hidden. */
  removed?: string[];
  /** The apps on the person's Home that aren't here, by their icons' keys (home-sync.ts): the first open adds each. `off`: hidden, so Home doesn't show it. */
  away?: { key: string; off: boolean; app: HomeApp }[];
}

export async function getHomeLayout(): Promise<SavedHome> {
  const meta = (await transaction(META, "readonly")).objectStore(META);
  return homeIn(meta);
}
export async function homeIn(meta: IDBObjectStore): Promise<SavedHome> {
  const [order, dock, noStarter, hidden, removed, away] = await Promise.all([ORDER_KEY, DOCK_KEY, NO_STARTER_KEY, HOME_HIDDEN, REMOVED_KEY, AWAY_KEY].map((key) => req(meta.get(key))));
  const off = hiddenKeys(hidden, noStarter);
  return {
    order: Array.isArray(order) ? (order as string[]) : [],
    ...(Array.isArray(dock) ? { dock: dock as string[] } : {}),
    ...(off.length ? { hidden: off } : {}),
    ...(Array.isArray(removed) && removed.length ? { removed: removed as string[] } : {}),
    ...(Array.isArray(away) && away.length ? { away: away as SavedHome["away"] } : {}),
  };
}

/** This browser's Home, for home-sync.ts to read and write in one transaction, so no change made meanwhile is lost. */
export async function readHome(tx: IDBTransaction): Promise<SavedHome & { pins: HomePin[] }> {
  const meta = tx.objectStore(META);
  const [home, pins] = await Promise.all([homeIn(meta), req(meta.get(PINS_KEY))]);
  return { ...home, pins: pinsOf(pins) };
}
export function writeHome(tx: IDBTransaction, home: SavedHome & { pins: HomePin[] }): void {
  const meta = tx.objectStore(META);
  meta.put(home.order, ORDER_KEY);
  if (home.dock) meta.put(home.dock, DOCK_KEY);
  else meta.delete(DOCK_KEY);
  meta.put(home.hidden ?? [], HOME_HIDDEN);
  meta.delete(NO_STARTER_KEY);
  if (home.removed?.length) meta.put(home.removed, REMOVED_KEY);
  else meta.delete(REMOVED_KEY);
  meta.put(home.pins, PINS_KEY);
  if (home.away?.length) meta.put(home.away, AWAY_KEY);
  else meta.delete(AWAY_KEY);
}

/** The keys of the icons Home would have for an app that isn't here: its own (public-apps.ts), and the one the person's other devices put there (home-sync.ts). */
export const standInsOf = (app: Parameters<typeof movedFromOf>[0]): string[] => [...standInKeys(app.bundleId), appIcon(app.bundleId, movedFromOf(app))];

export async function putHidden(meta: IDBObjectStore, keys: string[], as: "shown" | "hidden" | "removed"): Promise<void> {
  if (!keys.length) return;
  const { hidden = [], removed = [], away } = await homeIn(meta);
  const others = (of: string[]) => of.filter((k) => !keys.includes(k));
  meta.put(as === "shown" ? others(hidden) : [...others(hidden), ...keys], HOME_HIDDEN);
  meta.put(as === "removed" ? [...others(removed), ...keys] : others(removed), REMOVED_KEY);
  // `off` tells an Alto from before REMOVED_KEY, in a tab still open, that it is only hidden; and what that one hides since says so past a mark it left (home-records.ts changes).
  if (away?.some((a) => keys.includes(a.key))) meta.put(away.map((a) => (keys.includes(a.key) ? { ...a, off: as === "hidden" } : a)), AWAY_KEY);
  meta.delete(NO_STARTER_KEY);
}

/**
 * A file or a folder on Home (Browse's Add to Home, files/library.ts): an icon among the apps', which a drag moves as
 * any other. It names what it stands for and never holds it: a file gone from its host opens nothing.
 */
export interface HomePin {
  /** Its icon's key on Home (pinKey). */
  key: string;
  kind: "file" | "folder";
  /** A file: its key among the person's files (files/listing/entries.ts HomeFile), or its live file's id here. A folder: its id on `host`. */
  id: string;
  /** A folder's host. */
  host?: string;
  /** Its name when it was put here, and a folder's look (alto-ui/folder): shown until its host says. */
  name: string;
  look?: FolderLook;
  /** A file's app, by its DID. */
  app?: string;
  /**
   * How Home shows it: as an icon (when absent), or as a widget of this size, which is the file itself, live, or what a
   * folder holds: small (two of Home's cells by two), medium (four by two) or large (four by four).
   */
  view?: "small" | "medium" | "large";
}

export const PINS_KEY = "home-pins";
/** What the key of a file's or a folder's icon on Home begins with. */
export const PIN = "pin:";
export const pinKey = (pin: Pick<HomePin, "kind" | "id" | "host">) => (pin.kind === "file" ? `${PIN}file:${pin.id}` : `${PIN}folder:${pin.host}:${pin.id}`);
/** The id of Welcome, a Canvas board (apps/canvas/src/welcome.ts) a signed-out Home started with until Dec 28, 2026 (unwelcomeHome). */
export const WELCOME_FILE = "welcome";

export const pinsOf = (kept: unknown): HomePin[] => (Array.isArray(kept) ? (kept as HomePin[]) : []);

export async function getHomePins(): Promise<HomePin[]> {
  return pinsOf(await req((await transaction(META, "readonly")).objectStore(META).get(PINS_KEY)));
}
