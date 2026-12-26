// The ids of the shell's built-in tabs (start pages), beside app tabs, which are live files. And the store's, which is a page.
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

/** Built-in tabs: shell UI, not live files. Start pages are the only ones. */
export const isBuiltinId = isStartId;
