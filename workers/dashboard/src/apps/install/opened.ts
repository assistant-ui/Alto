import { copyOf } from "../../../app-moves";
import type { InstalledApp } from "../records/model";
import { type SavedHome, getHomeLayout } from "../../shell/home/layout";
import { getApp, updateApp } from "../records/store";

/** Why an app comes here that the person doesn't add: a "link" or a shared file brings it (first-open.ts), another app does, which this names (app-install.ts), or it is a "try" of one of the store's (other-apps.ts openedOther). */
export type Opened = "link" | "try" | { name: string; did: string };
/** Whether it is on the person's Home from another device, hidden there or not, in what this browser has of that (home-sync.ts). Not one they just removed. */
export const fromOtherDevice = ({ away = [], removed = [] }: Pick<SavedHome, "away" | "removed">, did: string): boolean => away.some(({ key, app }) => !removed.includes(key) && copyOf([{ bundleId: app.did }], did));
/**
 * The marks of one that comes so (first-open.ts, brought.ts), also where it is here already (`had`): what it is never
 * hangs on which came first. One the person has stays theirs, and a link to one on their Home from another device opens
 * theirs. A try never adds it here, nor takes it from a link that opened it.
 */
export function broughtMarks(home: SavedHome, did: string, opened: Opened, had?: Pick<InstalledApp, "brought">): Pick<InstalledApp, "fromLink" | "brought"> {
  if (had && (!had.brought || opened === "try")) return {};
  const theirs = opened !== "try" && fromOtherDevice(home, did);
  return { ...(!had && { fromLink: "new" as const }), brought: theirs ? undefined : { at: Date.now(), ...had?.brought, as: opened === "try" ? opened : "link", by: typeof opened === "object" ? opened : undefined } };
}
/** A link or another app opens an app that is here already, with no build of it to get: its marks as for one it brings. */
export async function openedHere(id: string, opened: Exclude<Opened, "try">): Promise<void> {
  const [app, home] = await Promise.all([getApp(id), getHomeLayout()]);
  if (app?.brought) await updateApp(id, broughtMarks(home, app.bundleId, opened, app), { notify: true, when: (a) => !!a.brought });
}
