// A page loaded before a deploy can ask for a lazy chunk by a hash the new deploy no longer has. The deploy keeps old
// chunks for a day (scripts/deploy-dashboard.mjs), so this is rare. When a chunk fails to load, the shell asks for it
// once more: gone (404) means a newer appOS is live, and the page reloads onto it, the URL holding the person's place.
// An error that names no chunk (WebKit's) asks the page instead: another build there means the same. Then the page
// reloads; or, while an app is open (its unsaved work is the app's, not the shell's), a notice
// offers the reload. A chunk that answers is a real error, filed as one; a request that fails is the network, and
// nothing is filed or reloaded. A reload done in the last 10 minutes refuses another, so it can't loop.

const KEY = "appos:stale-chunk-reload";
const WINDOW_MS = 10 * 60_000;

/**
 * A failed dynamic import or module preload, in Chromium's, WebKit's or Firefox's words, or Vite's; or WebKit's for a
 * chunk answered with a page (a deploy from before the dashboard Worker answered 404).
 */
export function isStaleChunk(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|'text\/html' is not a valid JavaScript MIME type/i.test(
    message,
  );
}

let report: (message: string) => void = () => {};
let noticed = false;

/** Reloads unless the page reloaded for this in the last 10 minutes; true if it does. */
function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY));
    if (last && Date.now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return false;
  }
  location.reload();
  return true;
}

/**
 * Reloads, or with an app open (its unsaved work is the app's) or a reload just done, shows the notice instead; true
 * if it reloads.
 */
export function reloadOrNotice(): boolean {
  if (!document.querySelector("iframe.app-frame") && reloadOnce()) return true;
  showNotice();
  return false;
}

/**
 * "appOS updated." with a Reload button, once, at the bottom of the page. Styled only here, inline: it also shows when
 * styles.css didn't load (shell-styles.ts). It looks like the shell's other notices (styles.css .ai-limit-notice).
 */
function showNotice() {
  if (noticed) return;
  noticed = true;
  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:50;" +
    "display:flex;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 32px);padding:8px 8px 8px 14px;" +
    "border:1px solid var(--border, GrayText);border-radius:10px;background:var(--bg, Canvas);color:var(--fg, CanvasText);" +
    "font:13px -apple-system, system-ui, sans-serif;box-shadow:0 4px 16px rgb(0 0 0 / 0.12)";
  box.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = "appOS updated. Reload to get the new version.";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Reload";
  button.onclick = () => location.reload();
  box.append(text, button);
  document.body.append(box);
}

/** The build this page runs (the deployed commit in index.html, vite.config.ts), or "dev". */
const BUILD_META = /<meta name="appos-build" content="([^"]*)"/;
const thisBuild = () => document.querySelector<HTMLMetaElement>('meta[name="appos-build"]')?.content || "dev";

/**
 * Whether the chunk an error names (a URL, or Vite's path) is gone from this origin: true, false (it answers), or
 * undefined (no answer). An error that names none: whether the page now serves another build.
 */
async function chunkGone(error: unknown): Promise<boolean | undefined> {
  const message = error instanceof Error ? error.message : String(error);
  const named = /(?:https?:\/\/[^\s'"]+?|\/assets\/[^\s'"]+?)\.(?:js|css)\b/.exec(message)?.[0];
  try {
    if (!named) {
      const page = await fetch("/", { cache: "no-store" });
      if (!page.ok) return undefined;
      const live = BUILD_META.exec(await page.text())?.[1];
      return live === undefined ? undefined : live !== thisBuild();
    }
    const url = new URL(named, location.href);
    if (url.origin !== location.origin) return undefined;
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (res.status === 404) return true;
    return res.ok ? false : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Takes a chunk that failed to load: true when `error` is one (the caller then neither shows nor files it as its own);
 * what follows is decided once the chunk is asked for again.
 */
export function handleStaleChunk(error: unknown): boolean {
  if (!isStaleChunk(error)) return false;
  void chunkGone(error).then((gone) => {
    if (gone === undefined) return;
    if (!gone) return report(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    reloadOrNotice();
  });
  return true;
}

/** A dynamic import's rejection that nothing caught; `fileError` files a chunk that is there but failed anyway. */
export function watchStaleChunks(fileError: (message: string) => void): void {
  report = fileError;
  window.addEventListener("unhandledrejection", (e) => {
    if (handleStaleChunk(e.reason)) e.preventDefault();
  });
}
