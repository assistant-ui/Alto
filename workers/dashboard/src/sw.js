// The dashboard's service worker (production builds only; see
// scripts/build/pwa.ts, which fills in the version and file lists). It makes Alto open
// offline. It is not the sandbox worker: that one runs on the apps origins
// and serves app bundles.
//
// - Install the shell first. Fill in lazy features when the app has opened
//   or the page is quiet. An upgrade keeps the old worker until both succeed.
// - Navigations: network first (the navigation preload), the precached index.html when offline; sign-in, the
//   cloud and the broker's pages only from the network.
// - An app by itself (/app/<name>/, src/mini/main.tsx): the page kept here at once, once the server gave it to this browser; the
//   server is asked beside it, and one that no longer gives it is asked first again. A reload asks it too.
// - /assets/* (hashed, immutable): cache first.
// - /__alto/* and other origins: never touched.
// - Pushes: the notices apps send (src/runtime/capabilities/push.ts, workers/cloud/push.ts), shown under the app's name; a tap opens
//   what the notice opens, else Home.
//
// Updates: a new build installs in the background and waits until every
// open page agrees (src/shell/pwa.ts, a shared Web Lock): at once where no app is
// open or opening and nothing was just clicked, else once the page is hidden
// and neither its work nor what the open apps hold would be lost, with its toast
// meanwhile. Then one posts SKIP_WAITING and each reloads into it, so activate
// deletes caches no tab still runs on. Otherwise it takes over once every Alto
// window has closed.

const VERSION = self.__ALTO_VERSION__;
const PRECACHE = self.__ALTO_PRECACHE__;
const LAZY = self.__ALTO_LAZY__;
const HASHED = self.__ALTO_HASHED__;
const SHELL_CACHE = /^(alto|appos)-shell-/;
const CACHE = `alto-shell-${VERSION}`;
// Home's page: the shell. Not "/index.html": Workers static assets redirect it.
const INDEX = "/";
/** Which of the apps' own pages the server gave this browser. */
const GIVEN = "alto-own-pages";
const ownPage = (path) => /^\/app\/[a-z0-9-]+\//.exec(path)?.[0];

// The navigation preload's answer; undefined without a preload. When the server can't be reached, Firefox resolves it with a
// Response of type "error", where others reject: handed on, that is Firefox's own error page, never the page kept here.
async function preloaded(event) {
  const res = await event.preloadResponse;
  if (res?.type === "error") throw new TypeError("The server can't be reached");
  return res;
}

/** The page of an app by itself: kept, with the server asked meanwhile, or undefined. */
async function keptOwnPage(event, page) {
  if (event.request.cache === "reload" || event.request.cache === "no-cache" || !LAZY.includes(page)) return undefined;
  const given = await caches.open(GIVEN);
  if (!(await given.match(page))) return undefined;
  // Not while its files are still being fetched: a page from here that then can't load one, with no network, would be empty.
  if (!(await filled())) return undefined;
  const kept = await caches.match(page, { cacheName: CACHE, ignoreVary: true });
  if (!kept) return undefined;
  event.waitUntil(preloaded(event).then((asked) => asked && noteOwnPage(page, asked), () => {}));
  return kept;
}
async function noteOwnPage(page, res) {
  const given = await caches.open(GIVEN);
  if (res.ok) await given.put(page, new Response(""));
  // Anywhere else, or refused. A server in trouble says nothing about it.
  else if (res.status < 500) await given.delete(page);
}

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

// Only hashed assets can reuse the HTTP cache or a previous shell cache across builds.
function offlineRequest(path) {
  return new Request(path, { cache: HASHED.test(path) ? "default" : "reload", priority: "low" });
}

async function installFiles(cache, paths, previous) {
  const missed = await Promise.all(paths.map(async (path) => {
    if (previous && HASHED.test(path)) {
      try {
        const hit = await previous.match(path, { ignoreVary: true });
        if (hit?.status === 200 && !hit.redirected && hit.url === self.location.origin + path &&
            !/^text\/html\b/i.test(hit.headers.get("content-type") ?? "") && !/\bno-store\b/i.test(hit.headers.get("cache-control") ?? "")) {
          await cache.put(path, hit);
          return;
        }
      } catch {}
    }
    return offlineRequest(path);
  }));
  const requests = missed.filter(Boolean);
  if (requests.length) await cache.addAll(requests);
}

/** In this version's cache once every file of LAZY is there: the page of an app by itself is in LAZY, and so is what it loads. No built file has this path. */
const FILLED = "/__filled";
const filled = async () => !!(await caches.match(FILLED, { cacheName: CACHE }));
let filling;
async function fill(cache, previous) {
  const present = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  const queue = LAZY.filter((path) => !present.has(path));
  while (queue.length) {
    if (pause) await pause;
    await installFiles(cache, queue.splice(0, 2), previous);
  }
  await cache.put(FILLED, new Response(""));
}

// The end of an upgrade's install is what lets each open tab move to it (src/shell/pwa.ts), so only a first install,
// which reloads nothing, gives the Store's first click its head start.
self.addEventListener("install", (event) => {
  if (!self.registration.active) defer(2500);
  // A POST goes straight to the network. Without this route Chrome asks this worker first and then has the page send it,
  // which a page that goes no longer does: its last errors and timings would be lost (src/platform/telemetry/error-filing.ts).
  event.addRoutes?.({ condition: { requestMethod: "POST" }, source: "network" });
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const key = (await caches.keys()).findLast((name) => SHELL_CACHE.test(name) && name !== CACHE);
    const previous = key && await caches.open(key).catch(() => undefined);
    await installFiles(cache, PRECACHE, previous);
    // Right after a deploy the page can still be the version before's, whose files aren't in this cache: not installed,
    // and the next update check tries again.
    const page = await (await cache.match(INDEX, { ignoreVary: true })).text();
    if (PRECACHE.some((path) => path.startsWith("/assets/") && !page.includes(path))) {
      await caches.delete(CACHE);
      throw new Error("The page is another version's");
    }
    if (self.registration.active) await fill(cache, previous);
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (SHELL_CACHE.test(key) && key !== CACHE) await caches.delete(key);
      }
      await self.registration.navigationPreload?.enable();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  // A page asks whether it runs this version: every built file it has loaded is one of this build's (src/shell/pwa.ts).
  if (event.data?.type === "RUNS_ON") {
    const built = new Set([...PRECACHE, ...LAZY]);
    event.ports[0]?.postMessage(Array.isArray(event.data.paths) && event.data.paths.every((p) => built.has(p)));
  }
  if (event.data?.type === "APP_OPENING") defer(10000);
  if (event.data?.type === "APP_VISIBLE") proceed();
  if (event.data?.type === "CACHE_LAZY") {
    // First install, or a retry after a lost connection. Tabs share one queue.
    filling ??= caches.open(CACHE).then(fill).finally(() => { filling = undefined; });
    event.waitUntil(filling.catch(() => {}));
  }
  // The page of an app by itself says that it runs, for somebody signed in, and that the server answered for it and not
  // this worker: a visit from before this worker was here to see it (the first one). From then on it opens without network too.
  if (event.data?.type === "OWN_PAGE") {
    const page = typeof event.data.page === "string" && ownPage(event.data.page) === event.data.page && LAZY.includes(event.data.page) ? event.data.page : undefined;
    if (page) event.waitUntil(caches.open(GIVEN).then((given) => given.put(page, new Response(""))).catch(() => {}));
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Sign-in, the cloud and the token broker always go to the network (offline, the broker's frame must not become the
  // shell), and so does an app's sign-in with a provider, there and back (/dbcr/<app>/start and /callback: the Worker's;
  // /dbcr/callback, where it ends, is the shell's own page).
  const networkOnly =
    url.pathname.startsWith("/__alto/") || url.pathname.startsWith("/api/") || url.pathname === "/sw.js" ||
    url.pathname.startsWith("/dbat/") || url.pathname.startsWith("/.well-known/") || /^\/dbcr\/[^/]+\/(?:start|callback)$/.test(url.pathname);

  // Every navigation is answered here, with its navigation preload. One left to the browser goes to the network a
  // second time (Chrome sends the preload, then its own request), and a sign-in's callback would spend its code twice.
  if (request.mode === "navigate") {
    const own = ownPage(url.pathname);
    event.respondWith(
      (async () => {
        const kept = own && (await keptOwnPage(event, own));
        if (kept) return kept;
        try {
          const res = (await preloaded(event)) ?? (await fetch(request));
          if (own) event.waitUntil(noteOwnPage(own, res));
          return res;
        } catch (error) {
          // The app's own page only once all it loads is here (fill); before that, Alto's page, which is whole from the install on and has its words.
          const given = own && (await filled()) && (await (await caches.open(GIVEN)).match(own));
          const cached = !networkOnly && (await caches.match(given ? own : INDEX, { cacheName: CACHE, ignoreVary: true }));
          if (cached) return cached;
          throw error;
        }
      })(),
    );
    return;
  }
  if (networkOnly) return;

  const precached = url.pathname !== INDEX && (PRECACHE.includes(url.pathname) || LAZY.includes(url.pathname));
  const hashed = url.pathname.startsWith("/assets/");
  if (!precached && !hashed) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // ignoreVary: servers may send Vary: Origin (vite preview does), and module scripts carry an
      // Origin header the precache requests did not.
      const hit = await cache.match(request, { ignoreSearch: precached, ignoreVary: true });
      if (hit) return hit;
      // A feature used before the deferred fill should already work offline.
      const res = hashed ? await fetch(request) : await fetch(request, { cache: "reload" });
      if (res.status === 200) await cache.put(precached ? url.pathname : request, res.clone());
      return res;
    })(),
  );
});

// A push is a notice an app sent (workers/cloud/push.ts PushPayload). Every push shows one, since Safari ends a
// subscription whose pushes show nothing: the app's name as the title (as the person allowed it), so no app passes as
// Alto or as another app, and its text under it. A notice with an Inbox key (notify()'s key, which the cloud keeps
// per app and file) is tagged with it, so a newer one replaces it and the shell closes it once the notice is gone
// (src/runtime/capabilities/push.ts); one without a key stands alone.
self.addEventListener("push", (event) => {
  let p = null;
  try {
    p = event.data?.json() ?? null;
  } catch {
    // Not a notice: still shown, as Alto's.
  }
  const text = (v) => (typeof v === "string" && v.trim() ? v : undefined);
  const lines = [text(p?.title), text(p?.body)].filter(Boolean);
  const key = text(p?.key);
  const path = text(p?.path);
  event.waitUntil(
    self.registration.showNotification(text(p?.name) ?? "Alto", {
      body: lines.length ? lines.join("\n") : "Open Alto to see it.",
      icon: "/icons/icon-192.png",
      ...(key ? { tag: key } : {}),
      ...(typeof p?.at === "number" ? { timestamp: p.at } : {}),
      data: { ...(key ? { key } : {}), ...(path ? { path } : {}) },
    }),
  );
});

// A tap opens the notice's path in the shell (one of its own pages, never another origin), else Home: in an Alto
// window that's open, else in a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const p = event.notification.data?.path;
  const path = typeof p === "string" && /^\/(?![/\\])/.test(p) ? p : INDEX;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window" });
      const client = open.find((c) => c.focused) ?? open[0];
      if (client) {
        // Told first: it opens even where the window can't be brought forward.
        client.postMessage({ type: "alto:open", path });
        await client.focus();
        return;
      }
      await self.clients.openWindow(path);
    })(),
  );
});
