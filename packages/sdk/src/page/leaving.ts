// Whether this page is going, or may be (hidden). backend.fetch then sends what still has to get out with keepalive, as
// long as nothing is waited for before it (backend-direct.ts lastCall). No export of the package.

import { hiddenByBrowser } from "./hidden-by-browser.ts";

export const leaving = {
  /**
   * From pagehide on, until the page is shown again. And while the page hears that it is hidden: as a tab closes, Firefox
   * says that before pagehide, and a phone may say nothing else. What an app saves then is all it sends.
   */
  now: false,
};

if (typeof window !== "undefined") {
  let gone = false;
  // Before every handler of the app's own: this module is loaded first, and the window hears of it before the document.
  addEventListener("pagehide", () => void (gone = leaving.now = true), true);
  addEventListener("pageshow", () => void (gone = leaving.now = false), true);
  addEventListener(
    "visibilitychange",
    () => {
      if (!hiddenByBrowser()) return;
      leaving.now = true;
      setTimeout(() => (leaving.now = gone));
    },
    true,
  );
}
