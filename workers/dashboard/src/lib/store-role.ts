// The person's store: the app that holds the "store" role (roles.ts), picked in Settings under Roles. It opens from
// Explore's places: the sidebar, the dock, Home's menu, Search and /explore (pages/StoreOpen.tsx). It alone may ask Alto to
// add an app by its address, and hear which of the apps it names are here (app-install.ts). With none picked it is Explore,
// which comes with Alto (public-apps.ts EXPLORE_ENTRY); while that is switched off, and for someone signed out, it is the
// shell's own page (pages/Explore.tsx), which is there at once and which a search engine can read.
import { EXPLORE_ENTRY } from "./public-apps";
import { roleHolder } from "./role-holder";
import { STORE } from "./tab-ids";

export const storeRole = roleHolder("store", () => EXPLORE_ENTRY, { guests: false });

/**
 * The store as the shell names it and shows it, wherever it is opened from: the app that holds the role, or the shell's own page.
 * `did`: that app's, whose one place is the store's: it has no icon or row of its own beside it. None for the page.
 */
export function useStorePlace(): { name: string; icon: string | undefined; appKey: string; did?: string } {
  const holder = storeRole.use();
  if (!holder) return STORE;
  // Explore isn't here before its first open: it has the same picture as the page's icon.
  return { name: holder.name, did: holder.did, ...(holder.app && !holder.own ? { icon: holder.app.icon, appKey: holder.app.key } : { icon: STORE.icon, appKey: STORE.appKey }) };
}
