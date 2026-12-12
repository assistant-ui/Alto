// The dashboard's service worker (production builds only; see
// scripts/pwa.ts, which fills in the version and file lists). It makes appOS open
// offline. It is not the sandbox worker: that one runs on the apps origins
// and serves app bundles.
//
// - Install the shell first. Fill in lazy features when the app has opened
//   or the page is quiet. An upgrade keeps the old worker until both succeed.
// - Navigations: network first, the precached index.html when offline.
// - /assets/* (hashed, immutable): cache first.
// - /__appos/* and other origins: never touched.
//
// Updates: a new build installs in the background. Then each page posts
// SKIP_WAITING and reloads into it (src/lib/pwa.ts): at once when no app is open
// or opening and nothing was just clicked, else when the page is next hidden,
// showing "Update available" meanwhile. Otherwise it takes over once every
// appOS window has closed.

const VERSION = self.__APPOS_VERSION__;
const PRECACHE = self.__APPOS_PRECACHE__;
const LAZY = self.__APPOS_LAZY__;
const RUNTIME = self.__APPOS_RUNTIME__;
const CACHE = `appos-shell-${VERSION}`;
// "/" rather than "/index.html": Workers static assets redirect the latter.
const INDEX = "/";

// CPU idle can come while the Store is still loading. Give the first click
// a head start, and pause between requests during an open (bounded if the tab closes).
let pause, resume, timer;
function defer(ms) {
  pause ??= new Promise((resolve) => { resume = resolve; });
  clearTimeout(timer);
  timer = setTimeout(proceed, ms);
}
function proceed() {
  clearTimeout(timer);
  resume?.();
  pause = resume = undefined;
}

let filling;
async function fill(cache) {
  const present = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  const queue = LAZY.filter((path) => !present.has(path));
  while (queue.length) {
    if (pause) await pause;
    await cache.addAll(queue.splice(0, 2).map((path) => new Request(path, { priority: "low" })));
  }
}

// The end of an upgrade's install is what makes each open tab reload into it (src/lib/pwa.ts), so only a first
// install, which reloads nothing, gives the Store's first click its head start.
self.addEventListener("install", (event) => {
  if (!self.registration.active) defer(2500);
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Hashed paths reuse the HTTP cache. Always refresh the page and public files.
    await cache.addAll(PRECACHE.map((url) => new Request(url, {
      cache: url.startsWith("/assets/") ? "default" : "reload",
      integrity: url === RUNTIME?.path ? RUNTIME.integrity : "",
      priority: "low",
    })));
    if (self.registration.active) await fill(cache);
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("appos-shell-") && key !== CACHE) await caches.delete(key);
      }
      await self.registration.navigationPreload?.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "VERSION") event.ports[0]?.postMessage(VERSION);
  if (event.data?.type === "APP_OPENING") defer(10000);
  if (event.data?.type === "APP_VISIBLE") proceed();
  if (event.data?.type === "CACHE_LAZY") {
    // First install, or a retry after a lost connection. Tabs share one queue.
    filling ??= caches.open(CACHE).then(fill).finally(() => { filling = undefined; });
    event.waitUntil(filling.catch(() => {}));
  }
});

// A damaged local copy is a cache miss for app installs. Repair it on the
// dashboard's next load too, before it can break the shell's own module graph.
async function intact(response) {
  const hash = await crypto.subtle.digest("SHA-256", await response.clone().arrayBuffer());
  return "sha256-" + btoa(String.fromCharCode(...new Uint8Array(hash))) === RUNTIME.integrity;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Sign-in and the cloud always go to the network.
  if (url.pathname.startsWith("/__appos/") || url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          return (await event.preloadResponse) ?? (await fetch(request));
        } catch (error) {
          const cached = await caches.match(INDEX, { cacheName: CACHE, ignoreVary: true });
          if (cached) return cached;
          throw error;
        }
      })(),
    );
    return;
  }

  const precached = url.pathname !== INDEX && (PRECACHE.includes(url.pathname) || LAZY.includes(url.pathname));
  if (!precached && !url.pathname.startsWith("/assets/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // ignoreVary: servers may send Vary: Origin (vite preview does), and module scripts carry an
      // Origin header the precache requests did not.
      const hit = await cache.match(request, { ignoreSearch: precached, ignoreVary: true });
      const runtime = url.pathname === RUNTIME?.path;
      if (hit && (!runtime || await intact(hit).catch(() => false))) return hit;
      // The HTTP cache can still hold an intact copy when offline.
      const res = runtime
        ? await fetch(request, { integrity: RUNTIME.integrity, cache: "force-cache" })
        : await fetch(request);
      if (res.ok && url.pathname.startsWith("/assets/")) await cache.put(precached ? url.pathname : request, res.clone());
      return res;
    })(),
  );
});
