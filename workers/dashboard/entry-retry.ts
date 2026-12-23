declare global {
  interface Window {
    /** Set while the page is about to load itself again because one of its files wasn't there (ENTRY_RETRY). */
    altoRetrying?: boolean;
  }
}

/** The tries' pauses, in ms: 15.5 s in all. */
const PAUSES = [500, 1000, 2000, 4000, 8000];

// Inlined first in both pages (index.html, explore/index.html); csp.ts permits its exact hash. For some seconds after a
// deploy, and after a rollback, some of Cloudflare's machines still run the other version: one answers the page and
// another, which doesn't have its files, answers 404 for its script or stylesheet.
// - Its script: the page would stay blank, so it loads itself again after a pause: from either version, a page whose
//   files are there. Never once something is drawn. Tries over a minute old don't count; without sessionStorage (or with
//   startup.ts's stand-in, which a reload empties) nothing counts them, so there are none.
// - Its stylesheet: the page draws without it, so the sheet alone is asked for again, never the page.
// Only what the page's HTML names, until the page has loaded: a lazy chunk is asked for again on its own
// (src/lib/chunk-retry.ts).
export const ENTRY_RETRY = `{
  const KEY = "alto:entry-retry", PAUSES = ${JSON.stringify(PAUSES)};
  const say = (text) => {
    const show = () => { const root = document.getElementById("root"); if (root && !drawn()) root.textContent = text; };
    if (document.readyState === "loading") addEventListener("DOMContentLoaded", show, { once: true });
    else show();
  };
  const drawn = () => !!document.getElementById("root")?.childElementCount;
  const sheet = (link, tries) => {
    if (tries >= PAUSES.length) return;
    setTimeout(() => {
      const again = link.cloneNode(), url = new URL(link.href);
      url.searchParams.set("again", tries + 1);
      again.href = url.href;
      again.onload = () => link.remove();
      again.onerror = () => { again.remove(); sheet(link, tries + 1); };
      link.after(again);
    }, PAUSES[tries]);
  };
  const failed = ({ target: t }) => {
    if (!new URL(t.src || t.href || "/", location.href).pathname.includes("/assets/")) return;
    if (t instanceof HTMLLinkElement && t.rel === "stylesheet" && !t.onerror) return sheet(t, 0);
    if (window.altoRetrying || !(t instanceof HTMLScriptElement && t.type === "module")) return;
    let tries = PAUSES.length;
    try {
      if (window.altoNoStorage) throw 0;
      const last = JSON.parse(sessionStorage.getItem(KEY) || "{}");
      tries = Date.now() - last.at < 60000 ? last.tries : 0;
      sessionStorage.setItem(KEY, JSON.stringify({ tries: tries + 1, at: Date.now() }));
    } catch {}
    if (tries >= PAUSES.length) return say("Alto couldn't load. Reload in a moment.");
    window.altoRetrying = true;
    if (tries) say("Loading Alto…");
    setTimeout(() => { if (!drawn()) location.reload(); }, PAUSES[tries]);
  };
  addEventListener("error", failed, true);
  addEventListener("load", () => removeEventListener("error", failed, true), { once: true });
}`;
