import { useSyncExternalStore } from "react";

/** `before`: run as the answer changes, while the page is still drawn for the old one. */
export function useMediaQuery(query: string, before?: () => void): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      const change = () => (before?.(), onChange());
      list.addEventListener("change", change);
      return () => list.removeEventListener("change", change);
    },
    () => window.matchMedia(query).matches,
  );
}
