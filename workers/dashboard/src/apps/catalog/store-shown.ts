// The app whose info is beside Explore, the app. Explore names it by its DID
// (alto:store-show), and hears whose is open only while it is one it asked for: the panel goes on to other apps of the
// person's too, which Explore isn't told of. And the menu of an app of the person's in its list (alto:store-menu), which
// Alto draws over the page, where the row's button is.
import { isExploreApp } from "./public-apps";
import { CloudError } from "../../platform/cloud/request";
import type { InstalledApp } from "../records/model";
import { mine } from "../records/brought";
import { listApps } from "../records/store";
import { copiesOf } from "../../../app-moves";
import { storeRole } from "./store-role";
import { parseDid } from "../../../../../packages/app-bundle/src/swbn/identity";
import { sideNow } from "../../shell/windows/windows";
import { OPEN_PAGE } from "../../shell/shell-actions";

export interface StoreShown {
  /** The tab Explore is in. */
  tab: string;
  did: string;
  /** Explore asked for it. */
  asked?: true;
}

/** An app's menu, at a point of the window: the bottom right corner of its button in Explore. */
export interface StoreMenu {
  tab: string;
  did: string;
  x: number;
  y: number;
}

const KEY = "alto:store-shown";
/** As Explore's page keeps its own: a reload finds the panel open, but for a phone's sheet (NARROW). */
function kept(): StoreShown | undefined {
  try {
    if (matchMedia("(max-width: 760px)").matches) return undefined;
    const was = JSON.parse(localStorage.getItem(KEY) ?? "null") as StoreShown | null;
    return typeof was?.tab === "string" && typeof was.did === "string" ? was : undefined;
  } catch {
    return undefined;
  }
}

let shown = kept();
const listeners = new Set<() => void>();

export const storeShown = () => shown;
let menu: StoreMenu | undefined;
export const storeMenu = () => menu;
/** What Explore in tab `tab` may hear of it: the app its panel shows, and the one whose menu is up. */
export const toldTo = (tab: string | undefined) => ({ did: shown?.tab === tab && shown?.asked ? shown.did : undefined, menu: menu?.tab === tab ? menu?.did : undefined });

export function showInStore(next: StoreShown | undefined) {
  shown = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Kept for this visit only.
  }
  for (const fn of listeners) fn();
}

export function setStoreMenu(next: StoreMenu | undefined) {
  menu = next;
  for (const fn of listeners) fn();
}

export function onStoreShown(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function mustBeTheStore(asker: InstalledApp): void {
  if (!isExploreApp(asker.bundleId) || storeRole.now()?.did !== asker.bundleId) throw new CloudError("forbidden", "Only Explore, while it is the person's store, asks this.");
}

/**
 * alto:store-show, on the person's press in tab `tab`: the info of the app `did` beside it, which Alto draws. Refused in
 * the side window, which has no room for it, and once Explore has stopped waiting (`until`) and shows its own sheet.
 */
export function showFor(asker: InstalledApp, { did, until }: { did?: unknown; until?: unknown }, tab: string | undefined): void {
  mustBeTheStore(asker);
  if (!tab || typeof did !== "string" || !parseDid(did)) throw new CloudError("bad-request", "Name the app by its DID.");
  if (sideNow() === tab) throw new CloudError("no-room", "There is no room beside this window.");
  if (typeof until === "number" && Date.now() > until) throw new CloudError("late", "It took too long.");
  showInStore({ tab, did, asked: true });
}

/** alto:store-menu, on the person's press in tab `tab`: the menu of their app `did`, at a point of Explore's frame (`x`, `y`), kept inside it. Refused as showFor refuses, and for an app they don't have. */
export async function menuFor(asker: InstalledApp, { did, x, y, until }: { did?: unknown; x?: unknown; y?: unknown; until?: unknown }, tab: string | undefined, frame: DOMRect): Promise<void> {
  mustBeTheStore(asker);
  if (!tab || typeof did !== "string" || !parseDid(did) || typeof x !== "number" || typeof y !== "number") throw new CloudError("bad-request", "Name the app by its DID, and where its button is.");
  if (sideNow() === tab) throw new CloudError("no-room", "There is no room over this window.");
  if (!copiesOf(mine(await listApps()))(did)) throw new CloudError("no-app", "The person doesn't have this app.");
  if (typeof until === "number" && Date.now() > until) throw new CloudError("late", "It took too long.");
  const within = (at: number, size: number) => Math.min(Math.max(at || 0, 0), size);
  setStoreMenu({ tab, did, x: frame.left + within(x, frame.width), y: frame.top + within(y, frame.height) });
}

/** The pages of Alto's that Explore's own links go to. */
const PAGES = /^\/(?:docs(?:\/[\w-]+)?|chat|explore)$/;

/** alto:store-page, on the person's press: the page of Alto's at `path`, in this window, as a link on Alto's own page goes there. Not once Explore has stopped waiting (`until`) and opens it in a tab of the browser. */
export function pageFor(asker: InstalledApp, { path, until }: { path?: unknown; until?: unknown }): void {
  mustBeTheStore(asker);
  if (typeof path !== "string" || !PAGES.test(path)) throw new CloudError("bad-request", "Explore has no link to that page.");
  if (typeof until === "number" && Date.now() > until) throw new CloudError("late", "It took too long.");
  window.dispatchEvent(new CustomEvent(OPEN_PAGE, { detail: path }));
}
