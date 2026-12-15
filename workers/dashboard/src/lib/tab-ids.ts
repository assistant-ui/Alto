// The ids of the shell's built-in tabs (start pages), beside app tabs, which are live files.

/** appOS Desktop's Terminal and Browser tabs ("terminal-…", "browser-…"), which a tab list saved before Desktop went
 * (Dec 12, 2026) may still hold: dropped as it is read. This can go Jan 12, 2027. So may the App Store's tab ("store"),
 * from before the store moved to Home (Dec 14, 2026): that can go Jan 14, 2027. */
export const isRetiredId = (id: string) => /^(terminal|browser)-|^store$/.test(id);

/** A file-based app's start page (src/start): the shell's tab for an app opened without a file, until a file is picked. */
const START_PREFIX = "start-";

/** A start page's tab: shell UI, not a live file. */
export const isStartId = (id: string) => id.startsWith(START_PREFIX);

/** The start page tab of the app with id `appId`. */
export const startId = (appId: string) => `${START_PREFIX}${appId}`;

/** The app a start page tab is of. */
export const startAppId = (id: string) => id.slice(START_PREFIX.length);
