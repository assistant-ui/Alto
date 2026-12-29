// The app whose info is beside Explore, the app (apps/catalog/store-info.tsx). Explore names it by its DID (sandbox.ts
// alto:store-show), and hears whose is open only while it is one it asked for: the panel goes on to other apps of the
// person's too, which Explore isn't told of.
import { isExploreApp } from "./public-apps";
import { CloudError } from "../platform/cloud/request";
import type { InstalledApp } from "../apps/records/model";
import { storeRole } from "./store-role";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { sideNow } from "../shell/windows/windows";

export interface StoreShown {
  /** The tab Explore is in. */
  tab: string;
  did: string;
  /** Explore asked for it. */
  asked?: true;
}

const KEY = "alto:store-shown";
/** As Explore's page keeps its own: a reload finds the panel open, but for a phone's sheet (panels.tsx NARROW). */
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
/** What Explore in tab `tab` may hear of it. */
export const toldTo = (tab: string | undefined) => (shown?.tab === tab && shown?.asked ? shown.did : undefined);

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

export function onStoreShown(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/**
 * alto:store-show, on the person's press in tab `tab`: the info of the app `did` beside it, which Alto draws. Refused in
 * the side window, which has no room for it, and once Explore has stopped waiting (`until`) and shows its own sheet.
 */
export function showFor(asker: InstalledApp, { did, until }: { did?: unknown; until?: unknown }, tab: string | undefined): void {
  if (!isExploreApp(asker.bundleId) || storeRole.now()?.did !== asker.bundleId) throw new CloudError("forbidden", "Only Explore, while it is the person's store, asks this.");
  if (!tab || typeof did !== "string" || !parseDid(did)) throw new CloudError("bad-request", "Name the app by its DID.");
  if (sideNow() === tab) throw new CloudError("no-room", "There is no room beside this window.");
  if (typeof until === "number" && Date.now() > until) throw new CloudError("late", "It took too long.");
  showInStore({ tab, did, asked: true });
}
