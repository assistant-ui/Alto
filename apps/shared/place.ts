// Real paths inside one page, so Alto's address bar shows where it is and a reload or copied link lands there again.
import { useSyncExternalStore } from "react";

/** A step in history to `url` (a path and query), and the popstate the page reads its place from, as Back and Forward give. */
export function goTo(url: string): void {
  if (url === location.pathname + location.search) return;
  history.pushState(null, "", url);
  dispatchEvent(new PopStateEvent("popstate"));
}

// A click on one of the page's own links moves it in place, to the top of what it opens; a new tab or window (a modifier, a middle click) as usual.
window.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a") : null;
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.origin !== location.origin) return;
  e.preventDefault();
  goTo(a.pathname + a.search);
  scrollTo(0, 0);
});

export function usePlace<T>(placeOf: (pathname: string, search: string) => T): T {
  const url = useSyncExternalStore(
    (listen) => (addEventListener("popstate", listen), () => removeEventListener("popstate", listen)),
    () => location.pathname + location.search,
  );
  const at = new URL(url, location.origin);
  return placeOf(at.pathname, at.search);
}
