// How Home shows its apps, picked in the View menu, which the account's menu opens (components/HeaderMenus.tsx), as
// aiellie.apps' Apps has it (apps/apps/src/apps.tsx View): as icons on the desktop or as a list, their order, and their icons' size; and
// by its first rows, one set as icons in Home's place: the library (all of the person's, the dock's too, and what they
// took off Home), or the App Store's, for its members. And whether Home's tips are on (Help's Tips, from the account's menu: components/Help.tsx; components/Tips.tsx).
// Kept per browser, as the theme is (theme.ts).
import { useMemo, useSyncExternalStore } from "react";
import { useStoreAccess } from "./catalog";

/** The library was one too, until it had a page of its own (pages/Library.tsx): one kept from then is dropped. */
export const HOME_SETS = ["store"] as const;
export type HomeSet = (typeof HOME_SETS)[number];
/** `sets`: the set shown, which takes Home over while there is one: one at a time, by the View menu's rows (HeaderMenus.tsx ViewRows). `tips`: Home's tips are on. */
export type HomeView = { show: "grid" | "list"; sets: HomeSet[]; sort: "manual" | "name"; size: "small" | "medium" | "large"; tips: boolean };

const KEY = "alto:home-view";
const listeners = new Set<() => void>();

function kept(): HomeView {
  let was: Partial<Record<keyof HomeView, unknown>> = {};
  try {
    was = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    // Unreadable, or no storage: as Home starts.
  }
  return { show: was.show === "list" ? "list" : "grid", sets: HOME_SETS.filter((set) => Array.isArray(was.sets) && was.sets.includes(set)).slice(0, 1), sort: was.sort === "name" ? "name" : "manual", size: was.size === "small" || was.size === "large" ? was.size : "medium", tips: was.tips === true };
}

let view = kept();

export function setHomeView(next: Partial<HomeView>) {
  view = { ...view, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(view));
  } catch {
    // It holds for this page.
  }
  for (const tell of listeners) tell();
}

const useKeptView = () =>
  useSyncExternalStore(
    (tell) => (listeners.add(tell), () => void listeners.delete(tell)),
    () => view,
  );

/**
 * Home's view as it is in effect: what this browser kept, less the store's set for anyone who can't see the store
 * (useStoreAccess), such as a member who signed out with it on. Home and its View menu both read this.
 */
export function useHomeView(): HomeView {
  const kept = useKeptView();
  const store = useStoreAccess();
  return useMemo(() => (store || !kept.sets.includes("store") ? kept : { ...kept, sets: kept.sets.filter((set) => set !== "store") }), [kept, store]);
}
