// When each app was opened as an app (files/opening/open-app.ts openApp: from Home, Search, the App Store; its start
// page shown), the first time and the last, for the sidebar (shell/sidebar/nav-sidebar.tsx): the last is what Apps can be sorted by, the first
// the place in Recents of one that is only opened, which opening it again doesn't move. A file's own opening is
// its live file's (openedAt). Kept on this device, by the app's id here.
import { deviceStore } from "../platform/storage/device-store";

/** An app's first opening and its last (ms). */
export type Opened = { first: number; last: number };

const opened = deviceStore<Readonly<Record<string, Opened>>>("alto:opened-apps", (kept) =>
  kept && typeof kept === "object" && !Array.isArray(kept)
    ? Object.fromEntries(
        Object.entries(kept).flatMap(([id, v]): [string, Opened][] =>
          // A number: how it was kept at first, one time alone.
          typeof v === "number" ? [[id, { first: v, last: v }]] : v && typeof v.first === "number" && typeof v.last === "number" ? [[id, { first: v.first, last: v.last }]] : [],
        ),
      )
    : {},
);

/** When each app was first and last opened, by its id. */
export const useOpenedApps = opened.use;

/** The app was opened now. */
export const noteAppOpened = (appId: string) => {
  const now = Date.now();
  opened.change((was) => ({ ...was, [appId]: { first: was[appId]?.first ?? now, last: now } }));
};
