// The ids of the shell's built-in tabs (the App Store, start pages), beside app tabs, which are live files.

/** appOS Desktop's Terminal and Browser tabs ("terminal-…", "browser-…"), which a tab list saved before Desktop went
 * (Dec 12, 2026) may still hold: dropped as it is read. This can go Jan 12, 2027. */
export const isRetiredId = (id: string) => /^(terminal|browser)-/.test(id);

/** The App Store's one tab (src/store), for the store's members. */
export const STORE_ID = "store";

export const isStoreId = (id: string) => id === STORE_ID;

/** A file-based app's start page (src/start): the shell's tab for an app opened without a file, until a file is picked. */
const START_PREFIX = "start-";

export const isStartId = (id: string) => id.startsWith(START_PREFIX);

/** The start page tab of the app with id `appId`. */
export const startId = (appId: string) => `${START_PREFIX}${appId}`;

/** The app a start page tab is of. */
export const startAppId = (id: string) => id.slice(START_PREFIX.length);

/** Built-in tabs (the App Store, start pages): shell UI, not live files. */
export const isBuiltinId = (id: string) => isStoreId(id) || isStartId(id);

/** The built-in apps' name, icon and app key: their tabs, tiles and windows. */
export const BUILTIN_APPS = {
  store: { name: "App Store", icon: "/icons/store.svg", appKey: "store" },
} as const;
