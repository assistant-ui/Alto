// When the person added each app themselves (first-open.ts addedByPerson: Explore's "Add to your apps", Apps,
// Library, an install question), so the sidebar's Apps can be kept to those (shell/sidebar/nav-sidebar.tsx). Not
// the apps Alto came with. Kept on this device, by the app's id here.
import { deviceStore } from "../../platform/storage/device-store";

const added = deviceStore<Readonly<Record<string, number>>>("alto:added-apps", (kept) =>
  kept && typeof kept === "object" && !Array.isArray(kept) ? Object.fromEntries(Object.entries(kept).filter((e): e is [string, number] => typeof e[1] === "number")) : {},
);

/** When each app was added, by its id. */
export const useAddedApps = added.use;

/** The person added the app: now, or when they first did. */
export const noteAppAdded = (appId: string) => added.change((was) => (was[appId] ? was : { ...was, [appId]: Date.now() }));
