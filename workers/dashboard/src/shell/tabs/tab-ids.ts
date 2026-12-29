// The ids of the shell's built-in tabs (start pages, and the new tab's page), beside app tabs, which are live files. And the ids of its pages, the store's among them, which are no tabs.
import { STORE_NAME } from "../../name";

/**
 * The store: its icon's key on Home, and what Browse's Open names. It had a tab with this id until Dec 24, 2026, so one
 * may still be kept (tabs.ts), and /apps/store may be linked (main.tsx): both are its page now.
 */
export const STORE_ID = "store";
/** Its page (src/pages/explore.tsx). */
export const STORE_PATH = "/explore";
/** Its icon on Home and in search. */
export const STORE = { name: STORE_NAME, icon: "/icons/store.svg", appKey: STORE_ID };

/** A file-based app's start page (src/apps/start): the shell's tab for an app opened without a file, until a file is picked. */
const START_PREFIX = "start-";

export const isStartId = (id: string) => id.startsWith(START_PREFIX);

/** The start page tab of the app with id `appId`. */
export const startId = (appId: string) => `${START_PREFIX}${appId}`;

/** The app a start page tab is of. */
export const startAppId = (id: string) => id.slice(START_PREFIX.length);

/** A draft's id (dev-store.ts): no tab, but the side window shows one beside the assistant (layout.tsx). */
export const isDraftId = (id: string) => id.startsWith("dev-");

/** The new tab's page (src/shell/tabs/new-tab-pane.tsx): the tab the strip's plus opens, one at a time, until something is picked there. */
export const NEW_TAB_ID = "new-tab";

/** Every app there is (src/pages/apps.tsx). What is under it are the open tabs, each its own. */
export const APPS_PATH = "/apps";

/** Home, as one of the shell's pages. */
export const HOME_ID = "page-home";
/**
 * The shell's own pages, named to the assistant and, but for Agents and Apps, pictured in the sidebar, each by its id, and its address. They
 * are the route's, and no tabs: the strip has what is open, and the sidebar where to go. Explore and Agents were tabs until
 * Dec 29, 2026, so theirs may still be kept (tabs.ts).
 */
export const PAGE_PATHS: Readonly<Record<string, string>> = { [HOME_ID]: "/", "page-agents": "/agents", "page-explore": STORE_PATH, "page-apps": APPS_PATH };
/** Library's address, which opens the app that it is (src/pages/browse-open.tsx). */
export const LIBRARY_PATH = "/library";
/** Its tab, until Dec 26, 2026, so one may still be kept (tabs.ts). */
export const LIBRARY_ID = "page-library";
export const isPageId = (id: string) => Object.hasOwn(PAGE_PATHS, id);
/** The page an address is of: the page's own address, or one under it, but for a tab's. */
export const pageIdAt = (pathname: string) => Object.keys(PAGE_PATHS).find((id) => pathname === PAGE_PATHS[id] || (PAGE_PATHS[id] !== APPS_PATH && pathname.startsWith(`${PAGE_PATHS[id]}/`)));

/** A tab's pane that is a page of the shell's, over Home's wallpaper: a new tab's, and an app's start page. */
export const isPagePane = (id: string) => isStartId(id) || id === NEW_TAB_ID;

/** Built-in tabs: shell UI, not live files. Start pages, and the new tab's page. */
export const isBuiltinId = isPagePane;
