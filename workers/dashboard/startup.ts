declare global {
  interface Window {
    apposHome?: { session: Promise<Response>; store: Promise<boolean>; changes?: BroadcastChannel };
    apposStarted?: boolean;
  }
}

/** Only time the wait for session headers. An unanswered renewal is retried immediately (cloud.ts signedInFetch). */
export const SESSION_ANSWER_MS = 3_000;

/** Where the shell keeps its Light / Dark choice (src/lib/theme.ts); none is System. */
export const THEME_KEY = "appos:theme";

// The build inlines this before the modules.
// First the theme, so the first paint has it: <html data-theme> is the kept choice, else the system's. csp.ts permits its exact hash.
// On Home start the session, then the Store access check once its cookies are renewed. Until cloud.ts takes
// the account channel, a change of sign-in in another tab discards both answers.
// Check React only on reload or if the entry never ran. This also reaches installations still controlled by an
// older service worker. The browser can also reload from memory without asking the worker for React.
// Evict only damaged copies. The worker caches the integrity-checked replacement, even from the HTTP cache offline.
export const STARTUP = `{
  let theme = null;
  try {
    theme = localStorage.getItem(${JSON.stringify(THEME_KEY)});
  } catch {}
  document.documentElement.dataset.theme = theme === "light" || theme === "dark" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
if (location.pathname === "/" && !("apposDesktop" in window)) {
  const changes = typeof BroadcastChannel === "function" ? new BroadcastChannel("appos-account") : undefined;
  if (changes) changes.onmessage = () => {
    changes.close();
    delete window.apposHome;
  };
  const once = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ${SESSION_ANSWER_MS});
    try {
      return await fetch("/api/auth/session", { cache: "no-store", signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  const session = once().catch(once);
  const store = session.then(() => window.apposHome?.session === session &&
    fetch("/apps/catalog.json", { method: "HEAD", cache: "no-cache" }).then(r => r.ok)
  ).catch(() => false);
  window.apposHome = { session, store, changes };
}
if (navigator.serviceWorker?.controller) addEventListener("load", async () => {
  if (window.apposStarted && performance.getEntriesByType("navigation")[0]?.type !== "reload") return;
  async function repair() {
    const link = document.querySelector('link[rel="modulepreload"][integrity][href^="/assets/appos-react-"]');
    if (!link) return;
    const { href, integrity } = link;
    let damaged = false;
    for (const name of await caches.keys()) {
      if (!name.startsWith("appos-shell-")) continue;
      const cache = await caches.open(name);
      const hit = await cache.match(href, { ignoreVary: true });
      if (!hit) continue;
      const hash = await hit.arrayBuffer().then(bytes => crypto.subtle.digest("SHA-256", bytes), () => null);
      if (hash && "sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash))) === integrity) continue;
      await cache.delete(href, { ignoreVary: true });
      damaged = true;
    }
    if (!damaged) return false;
    const fetchCopy = cache => fetch(href, { cache, integrity });
    const fresh = await fetchCopy("force-cache").catch(() => fetchCopy("reload"));
    return fresh.ok;
  }
  const repaired = await repair().catch(() => false);
  if (window.apposStarted) return;
  if (repaired) location.reload();
  else document.getElementById("root").textContent = "Couldn't start appOS. Reconnect and reload.";
}, { once: true });`;
