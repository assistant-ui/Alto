// The dashboard's service worker (production builds only; see
// scripts/pwa.ts, which fills in VERSION and PRECACHE). It makes appOS open
// offline. It is not the sandbox worker: that one runs on the apps origins
// and serves app bundles.
//
// - The app shell (index.html, the hashed assets, icons, manifest) is
//   precached at install, in one cache per build.
// - Navigations: network first, the precached index.html when offline.
// - /assets/* (hashed, immutable): cache first.
// - /__appos/* and other origins: never touched.
//
// Updates: a new build installs in the background, and the page posts
// SKIP_WAITING at once and reloads into it (src/lib/pwa.ts), as app updates
// apply at once. If that doesn't take, the page shows "Update available";
// otherwise it takes over once every appOS window has closed.

const VERSION = self.__APPOS_VERSION__;
const PRECACHE = self.__APPOS_PRECACHE__;
const CACHE = `appos-shell-${VERSION}`;
// "/" rather than "/index.html": Workers static assets redirect the latter.
const INDEX = "/";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      cache.addAll(PRECACHE.map((url) => new Request(url, { cache: "reload" }))),
    ),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith("appos-shell-") && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  if (event.data?.type === "VERSION") event.ports[0]?.postMessage(VERSION);
});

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
          return await fetch(request);
        } catch (error) {
          const cached = await caches.match(INDEX, { cacheName: CACHE, ignoreVary: true });
          if (cached) return cached;
          throw error;
        }
      })(),
    );
    return;
  }

  const precached = url.pathname !== INDEX && PRECACHE.includes(url.pathname);
  if (!precached && !url.pathname.startsWith("/assets/")) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // ignoreVary: servers may send Vary: Origin (vite preview does), and module scripts carry an
      // Origin header the precache requests did not.
      const hit = await cache.match(request, { ignoreSearch: precached, ignoreVary: true });
      if (hit) return hit;
      const res = await fetch(request);
      if (res.ok && url.pathname.startsWith("/assets/")) await cache.put(request, res.clone());
      return res;
    })(),
  );
});
