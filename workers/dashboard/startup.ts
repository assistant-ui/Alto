import { PAGE_NAMES } from "../../packages/protocol/src/shell-pages.ts";

declare global {
  interface Window {
    altoHome?: { session: Promise<Response>; store?: Promise<boolean>; changes?: BroadcastChannel };
    altoStarted?: boolean;
    altoFirstRoute?: "home" | "file";
    /** Set where the browser blocks localStorage or sessionStorage: a stand-in, gone with the page, is in its place. */
    altoNoStorage?: true;
  }
}

/** Only time the wait for session headers. An unanswered renewal is retried immediately (signedInFetch). */
export const SESSION_ANSWER_MS = 3_000;

/** Where the shell keeps its Light / Dark choice; none is System. */
export const THEME_KEY = "alto:theme";
export const EXPLORE_THEME_KEY = "alto:explore-theme";
/** Where the shell keeps Home's background; none is its default. */
export const BACKGROUND_KEY = "alto:background";

// The standalone docs and the shell each have their own saved theme. Apply it before the first paint.
function firstTheme(key: string) {
  return `{
  let theme = null;
  try {
    theme = localStorage.getItem(${JSON.stringify(key)});
  } catch {}
  document.documentElement.dataset.theme = theme === "light" || theme === "dark" ? theme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}`;
}

export const EXPLORE_THEME = firstTheme(EXPLORE_THEME_KEY);

// The build inlines this before the modules.
// Before all: where the browser blocks localStorage or sessionStorage (reading either throws), a stand-in that lasts as
// long as the page, so the shell opens (the shell's entry files it, and says that nothing is kept only where the database can't
// be opened either). Its entries are its own properties, as
// Storage's are: Object.keys lists them, and the permission decisions find a no by it.
// First, once (AUI-1105): localStorage and sessionStorage keys from before the Alto rename ("appos:…", "appos-…") move
// to their Alto names ("alto:…", "alto-…"), a key already set under the new name winning, then the old one goes.
// Idempotent, so tabs at once or a retry are harmless. The IndexedDB databases move separately. Remove after
// Mar 15, 2027.
// First the theme, so the first paint has it: <html data-theme> is the kept choice, else the system's. The CSP
// permits its exact hash.
// Start the session, which every page of the shell asks for, then on Home the Store access check once its cookies are renewed. Until the session code takes
// the account channel, a change of sign-in in another tab discards both answers.
// Check React only on reload or if the entry never ran. This also reaches installations still controlled by an
// older service worker. The browser can also reload from memory without asking the worker for React.
// Evict only damaged copies. The worker caches the integrity-checked replacement, even from the HTTP cache offline.
// Last, a stand-in for React DevTools' hook where it isn't there: react-dom reads the hook once, as it loads, and calls
// it on every commit, which the shell's slow-spot reports read. It keeps its renderers as
// DevTools' does: the dev server's Fast Refresh adds itself to a hook already there and reads them.
export const STARTUP = `for (const name of ["localStorage", "sessionStorage"]) {
  try {
    window[name].length;
  } catch {
    const kept = Object.create({
      get length() { return Object.keys(kept).length; },
      key: (i) => Object.keys(kept)[i] ?? null,
      getItem: (k) => Object.hasOwn(kept, k) ? kept[k] : null,
      setItem: (k, v) => void Object.defineProperty(kept, k, { value: String(v), configurable: true, enumerable: true, writable: true }),
      removeItem: (k) => void delete kept[k],
      clear: () => Object.keys(kept).forEach((k) => delete kept[k]),
    });
    Object.defineProperty(window, name, { configurable: true, value: kept });
    window.altoNoStorage = true;
  }
}
try {
  for (const s of [localStorage, sessionStorage]) {
    const old = [];
    for (let i = 0; i < s.length; i++) if (/^appos[:-]/.test(s.key(i))) old.push(s.key(i));
    for (const k of old) {
      const to = "alto" + k.slice(5);
      if (s.getItem(to) === null) s.setItem(to, s.getItem(k));
      if (s.getItem(to) !== null) s.removeItem(k);
    }
  }
} catch {}
${firstTheme(THEME_KEY)}
{
  const [page, name] = location.pathname.toLowerCase().split("/").filter(Boolean);
  const route = !page || page === "settings" || page === "accounts" ? "home" :
    name && (["apps", "f", "a"].includes(page) || !${JSON.stringify(PAGE_NAMES)}.includes(page)) ? "file" : undefined;
  const scripts = route && document.querySelector('meta[name="alto-' + route + '-scripts"]')?.content;
  if (scripts) window.altoFirstRoute = route;
  if (scripts && location.pathname !== "/") {
    for (const href of scripts.split(" ")) {
      const link = document.createElement("link");
      link.rel = "modulepreload";
      link.crossOrigin = "";
      link.fetchPriority = "high";
      link.href = href;
      document.head.append(link);
    }
  }
}
{
  const changes = typeof BroadcastChannel === "function" ? new BroadcastChannel("alto-account") : undefined;
  if (changes) changes.onmessage = () => {
    changes.close();
    delete window.altoHome;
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
  session.catch(() => {});
  // The store is asked of someone signed in only: signed out, the catalog is a 401 that ends up in the console.
  const store = location.pathname === "/" ? session.then(async (r) => window.altoHome?.session === session && (await r.clone().json()).user != null &&
    fetch("/apps/catalog.json", { method: "HEAD", cache: "no-cache" }).then(r => r.ok)
  ).catch(() => false) : undefined;
  window.altoHome = { session, store, changes };
}
let controlled = false;
try {
  controlled = !!navigator.serviceWorker?.controller;
} catch (error) {
  if (error.name !== "SecurityError" && error.name !== "NotAllowedError") throw error;
}
if (controlled) addEventListener("load", async () => {
  if (window.altoStarted && performance.getEntriesByType("navigation")[0]?.type !== "reload") return;
  async function repair() {
    const link = document.querySelector('link[rel="modulepreload"][integrity][href^="/assets/alto-react-"]');
    if (!link) return;
    const { href, integrity } = link;
    let damaged = false;
    for (const name of await caches.keys()) {
      if (!name.startsWith("alto-shell-")) continue;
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
  if (window.altoStarted || window.altoRetrying) return;
  if (repaired) location.reload();
  else window.altoSay("Couldn't start Alto. Reconnect and reload.");
}, { once: true });
if (!window.__REACT_DEVTOOLS_GLOBAL_HOOK__) {
  const renderers = new Map();
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers, supportsFiber: true, inject: (r) => (renderers.set(renderers.size + 1, r), renderers.size), onCommitFiberRoot() {}, onCommitFiberUnmount() {} };
}`;
