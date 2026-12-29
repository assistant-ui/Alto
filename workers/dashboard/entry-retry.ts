declare global {
  interface Window {
    /** Set once a stylesheet of the page's failed and was asked for again (ENTRY_RETRY). */
    altoSheetFailed?: true;
    /** Set while the page is about to load itself again because one of its files wasn't there (ENTRY_RETRY). */
    altoRetrying?: boolean;
    /** Says `text` with Reload in a page that drew nothing (ENTRY_RETRY). */
    altoSay?: (text: string) => void;
  }
}

/**
 * The tab's tries (sessionStorage): how many, when the last was, and when the first page began. Each page clears them as it
 * starts, so none is taken for the other's. The shell files them first, else nobody would hear of the wait: each try is a
 * page of its own (src/lib/error-filing.ts tellEntryTries).
 */
export const ENTRY_TRIES = "alto:entry-retry";
/** The tries' pauses, in ms: 15.5 s in all. */
const PAUSES = [500, 1000, 2000, 4000, 8000];
/** How long a page whose stylesheet failed shows nothing, in ms: long enough for the first try. */
const HOLD_MS = 1_500;
/** How long the page may stay blank before it says so. */
const SLOW_MS = 8_000;

// Inlined first in both pages (index.html, explore/index.html); csp.ts permits its exact hash. For some seconds after a
// deploy, and after a rollback, some of Cloudflare's machines still run the other version: one answers the page and
// another, which doesn't have its files, answers 404 for its script or stylesheet.
// - Its script: the page would stay blank, so it loads itself again after a pause: from either version, a page whose
//   files are there. Never once something is drawn. Tries over a minute old don't count; without sessionStorage (or with
//   startup.ts's stand-in, which a reload empties) nothing counts them, so there are none.
// - Its stylesheet: the scripts run without it, so the sheet alone is asked for again, never the page. Drawn
//   without its styles the page is a heap of links, so an animation hides it for HOLD_MS: it ends by itself, whatever
//   becomes of the scripts. Home in the page itself has its own styles, and stays.
// - Its script takes long, or ran and drew nothing: after some seconds the page says so, with Reload, unless it says something
//   already. It stays until the page draws.
// Only what the page's HTML names, until the page has loaded: a lazy chunk is asked for again on its own
// (src/lib/chunk-retry.ts).
export const ENTRY_RETRY = `{
  const KEY = "${ENTRY_TRIES}", PAUSES = ${JSON.stringify(PAUSES)};
  const say = (text) => {
    const show = () => {
      const root = document.getElementById("root");
      if (!root || drawn()) return;
      const box = document.createElement("div"), button = document.createElement("button");
      box.dataset.waits = "";
      box.setAttribute("role", "status");
      box.style.cssText = "height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;font:14px/20px -apple-system,system-ui,sans-serif";
      button.style.cssText = "padding:6px 14px;border:0;border-radius:99px;font:inherit;background:CanvasText;color:Canvas;cursor:pointer";
      button.textContent = "Reload";
      button.onclick = () => location.reload();
      box.append(text, button);
      // The Home the page may have in itself (src/first-home-page.ts) would be over it, and nothing on it works.
      document.getElementById("first")?.remove();
      // Beside the root, not in it: React empties the root as it starts, and the page may still be long in coming.
      document.querySelector("body > [data-waits]")?.remove();
      root.before(box);
      const seen = new MutationObserver(() => { if (drawn()) { seen.disconnect(); box.remove(); } });
      seen.observe(root, { childList: true });
    };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", show, { once: true });
    else show();
  };
  const drawn = () => !!document.querySelector("#root > *");
  const sheet = (link, tries, hold) => {
    if (tries >= PAUSES.length) return;
    setTimeout(() => {
      const again = link.cloneNode(), url = new URL(link.href);
      url.searchParams.set("again", tries + 1);
      again.href = url.href;
      again.onload = () => { link.remove(); hold.remove(); };
      again.onerror = () => { again.remove(); sheet(link, tries + 1, hold); };
      link.after(again);
    }, PAUSES[tries]);
  };
  const failed = ({ target: t }) => {
    if (!new URL(t.src || t.href || "/", location.href).pathname.includes("/assets/")) return;
    if (t instanceof HTMLLinkElement && t.rel === "stylesheet" && !t.onerror) {
      window.altoSheetFailed = true;
      const hold = document.createElement("style");
      hold.textContent = "@keyframes alto-hold{from,to{visibility:hidden}}body:not(:has(#first)){animation:alto-hold ${HOLD_MS}ms}";
      document.head.append(hold);
      return sheet(t, 0, hold);
    }
    if (window.altoRetrying || !(t instanceof HTMLScriptElement && t.type === "module")) return;
    let tries = PAUSES.length;
    try {
      if (window.altoNoStorage) throw 0;
      const last = JSON.parse(sessionStorage.getItem(KEY) || "{}");
      tries = Date.now() - last.at < 60000 ? last.tries : 0;
      sessionStorage.setItem(KEY, JSON.stringify({ tries: tries + 1, at: Date.now(), since: tries ? last.since : performance.timeOrigin }));
    } catch {}
    if (tries >= PAUSES.length) return say("Alto couldn't load. Reload in a moment.");
    window.altoRetrying = true;
    if (tries) say("Loading Alto…");
    setTimeout(() => { if (!drawn()) location.reload(); }, PAUSES[tries]);
  };
  addEventListener("error", failed, true);
  window.altoSay = say;
  setTimeout(() => { if (!window.altoRetrying && !document.querySelector("[data-waits]")) say("Alto is taking long to load."); }, ${SLOW_MS});
  addEventListener("load", () => removeEventListener("error", failed, true), { once: true });
}`;
