// Which page is open: the address's hash, so a page can be linked to and Back works.
import { useSyncExternalStore } from "react";

export const PAGES = { components: "Components", motion: "Motion", data: "Data", foundations: "Foundations", rules: "Rules", icons: "Icons", build: "Build" } as const;
export type Page = keyof typeof PAGES;

const now = (): Page => {
  const page = location.hash.slice(1);
  return page in PAGES ? (page as Page) : "components";
};
export const go = (page: Page) => void (location.hash = page);
export const usePage = () =>
  useSyncExternalStore((changed) => {
    addEventListener("hashchange", changed);
    return () => removeEventListener("hashchange", changed);
  }, now);
