// The ids of the shell's built-in tabs (start pages, the new tab's page, and the shell's own pages that open as tabs), beside app tabs, which are live files. And the store's, which is a page.
import { STORE_NAME } from "../name";

/**
 * The store: its icon's key on Home, and what Browse's Open names. It had a tab with this id until Dec 24, 2026, so one
 * may still be kept (tabs.ts), and /apps/store may be linked (main.tsx): both are its page now.
 */
export const STORE_ID = "store";
/** Its page (src/pages/Explore.tsx). */
export const STORE_PATH = "/explore";
/** Its icon on Home and in search. */
export const STORE = { name: STORE_NAME, icon: "/icons/store.svg", appKey: STORE_ID };

/** A file-based app's start page (src/start): the shell's tab for an app opened without a file, until a file is picked. */
const START_PREFIX = "start-";

export const isStartId = (id: string) => id.startsWith(START_PREFIX);

/** The start page tab of the app with id `appId`. */
export const startId = (appId: string) => `${START_PREFIX}${appId}`;

/** The app a start page tab is of. */
export const startAppId = (id: string) => id.slice(START_PREFIX.length);

/** The new tab's page (src/start/NewTabPane.tsx): the tab the strip's plus opens, one at a time, until something is picked there. */
export const NEW_TAB_ID = "new-tab";

/**
 * The shell's pages that open as tabs, each by its tab's id, and its address: the tab is in the strip while the person
 * has the page open, and its link is the page's address, not /apps/<id>. The page itself is the route's, as ever.
 */
export const PAGE_TABS: Readonly<Record<string, string>> = { "page-agents": "/agents", "page-explore": STORE_PATH, "page-library": "/library" };
export const isPageTabId = (id: string) => Object.hasOwn(PAGE_TABS, id);
/**
 * Home, as a tab: the first in the strip, always there, with no Close (Layout.tsx HomeTab). It is not among the open tabs
 * (tabs.ts), which can be closed and moved.
 */
export const HOME_TAB_ID = "page-home";
/** A tab that is one of the shell's pages, Home among them. */
export const isPageId = (id: string) => id === HOME_TAB_ID || isPageTabId(id);
/** The page tab an address is of: the page's own address, or one under it. */
export const pageTabAt = (pathname: string) => Object.keys(PAGE_TABS).find((id) => pathname === PAGE_TABS[id] || pathname.startsWith(`${PAGE_TABS[id]}/`));

/** Built-in tabs: shell UI, not live files. Start pages, the new tab's page, and the pages that open as tabs. */
export const isBuiltinId = (id: string) => isStartId(id) || id === NEW_TAB_ID || isPageTabId(id);
