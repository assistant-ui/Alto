// How Home shows its apps, picked in the View menu, which the account's menu opens (components/HeaderMenus.tsx), as
// aiellie.apps' Apps has it (apps/apps/src/apps.tsx View): as icons on the desktop or as a list, their order, and their icons' size.
// And whether Home's tips are on (Help's Tips, from the account's menu: components/Help.tsx; components/Tips.tsx).
// Kept per browser, as the theme is (theme.ts); signed in, the person's other devices get the order, the look and the size too (home-sync.ts).
import { useSyncExternalStore } from "react";

/** `tips`: Home's tips are on. */
export type HomeView = { show: "grid" | "list"; sort: "manual" | "name"; size: "small" | "medium" | "large"; tips: boolean };

const KEY = "alto:home-view";
const listeners = new Set<() => void>();

function kept(): HomeView {
  let was: Partial<Record<keyof HomeView, unknown>> = {};
  try {
    was = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    // Unreadable, or no storage: as Home starts.
  }
  return { show: was.show === "list" ? "list" : "grid", sort: was.sort === "name" ? "name" : "manual", size: was.size === "small" || was.size === "large" ? was.size : "medium", tips: was.tips === true };
}

let view = kept();

const pickedListeners = new Set<() => void>();
/** Calls `fn` each time the person picks how Home shows, here (home-sync.ts keeps it for their other devices). */
export const onHomeViewPicked = (fn: () => void): void => void pickedListeners.add(fn);
export const viewNow = (): HomeView => view;

if (typeof addEventListener === "function")
  addEventListener("storage", (e: StorageEvent) => {
    if (e.key !== KEY) return;
    // How Home shows is the browser's; its tips are the tab's.
    const { show, sort, size } = kept();
    view = { ...view, show, sort, size };
    for (const tell of listeners) tell();
  });

/** `picked`: by the person here, rather than on another device. */
export function setHomeView(next: Partial<HomeView>, picked = true) {
  view = { ...view, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(view));
  } catch {
    // It holds for this page.
  }
  for (const tell of listeners) tell();
  if (picked) for (const tell of pickedListeners) tell();
}

/** Home's view, as this browser kept it. */
export const useHomeView = (): HomeView =>
  useSyncExternalStore(
    (tell) => (listeners.add(tell), () => void listeners.delete(tell)),
    () => view,
  );
