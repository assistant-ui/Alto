// The person's store: the app that holds the "store" role (app-roles.ts), picked in Settings under Roles. It opens from
// Explore's places: a new tab, Home's menu, Search and /explore (pages/store-open.tsx). It alone may ask Alto to
// add an app by its address, and hear which of the apps it names are here (app-install.ts). With none picked it is Explore,
// which comes with Alto (public-apps.ts EXPLORE_ENTRY); while that is switched off, and for someone signed out, it is the
// shell's own page (pages/explore.tsx), which is there at once and which a search engine can read.
import { fileShellCount } from "./error-filing";
import { EXPLORE_ENTRY } from "./public-apps";
import { roleHolder } from "./role-holder";
import { STORE } from "../shell/tabs/tab-ids";

export const storeRole = roleHolder("store", () => EXPLORE_ENTRY, { guests: false });

/** The store's app can't open, or stays empty: the shell's own page is the store until the page is loaded again. */
export function giveUpStore() {
  fileShellCount("store/gave-up", 1);
  storeRole.giveUp();
}

/** How long the store's app has to open, and Explore to draw its list. Past it the shell's own page takes its place (giveUpStore), so nobody is left with an empty one. */
export const STORE_WAIT_MS = 8000;

const OWN_PAGE = { ...STORE, ours: true };

/**
 * The store as the shell names it and shows it, wherever it is opened from: the app that holds the role, or the shell's own page.
 * `did`: that app's, whose one place is the store's: it has no icon or row of its own beside it. None for the page.
 * `ours`: Explore, Alto's own, whose name is a word like any other; a picked app's is a name.
 */
export function useStorePlace(): { name: string; icon: string | undefined; appKey: string; did?: string; ours: boolean } {
  const holder = storeRole.use();
  if (!holder) return OWN_PAGE;
  // Explore isn't here before its first open: it has the same picture as the page's icon.
  return { name: holder.name, did: holder.did, ours: !!holder.own, ...(holder.app && !holder.own ? { icon: holder.app.icon, appKey: holder.app.key } : { icon: STORE.icon, appKey: STORE.appKey }) };
}
