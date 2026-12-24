// When each app was opened as an app (lib/files.ts openApp: from Home, the dock, Search, the App Store; its start
// page shown), the first time and the last, so the sidebar's Recents has it (components/NavSidebar.tsx): the last says
// that it was used lately, the first is its place there, which opening it again doesn't move. A file's own opening is
// its live file's (openedAt). Kept on this device, by the app's id here.
import { useSyncExternalStore } from "react";

const KEY = "alto:opened-apps";
/** An app's first opening and its last (ms). */
export type Opened = { first: number; last: number };
const listeners = new Set<() => void>();
let opened: Readonly<Record<string, Opened>> | undefined;

function read(): Readonly<Record<string, Opened>> {
  if (opened) return opened;
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    opened =
      kept && typeof kept === "object" && !Array.isArray(kept)
        ? Object.fromEntries(
            Object.entries(kept).flatMap(([id, v]): [string, Opened][] =>
              // A number: how it was kept at first, one time alone.
              typeof v === "number" ? [[id, { first: v, last: v }]] : v && typeof v.first === "number" && typeof v.last === "number" ? [[id, { first: v.first, last: v.last }]] : [],
            ),
          )
        : {};
  } catch {
    opened = {};
  }
  return opened;
}

function subscribe(fn: () => void): () => void {
  // Another window's open shows here too.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    opened = undefined;
    fn();
  };
  listeners.add(fn);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** When each app was first and last opened, by its id. */
export const useOpenedApps = (): Readonly<Record<string, Opened>> => useSyncExternalStore(subscribe, read);

/** The app was opened now. */
export function noteAppOpened(appId: string) {
  const now = Date.now();
  opened = { ...read(), [appId]: { first: read()[appId]?.first ?? now, last: now } };
  try {
    localStorage.setItem(KEY, JSON.stringify(opened));
  } catch {
    // Kept for this visit only.
  }
  for (const fn of listeners) fn();
}
