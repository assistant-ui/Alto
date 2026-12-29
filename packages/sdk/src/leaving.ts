// Whether this page is going (pagehide). backend.fetch then sends what still has to get out with keepalive, as long as
// nothing is waited for before it (index.ts lastCall). No export of the package.

export const leaving = { /** From pagehide on, until the page is shown again. */ now: false };

if (typeof window !== "undefined") {
  // Before every handler of the app's own: this module is loaded first.
  addEventListener("pagehide", () => void (leaving.now = true), true);
  addEventListener("pageshow", () => void (leaving.now = false), true);
}
