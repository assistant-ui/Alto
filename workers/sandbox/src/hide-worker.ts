import { WORKER_CACHES } from "./config.ts";
import { DB_NAME } from "./store.ts";

/**
 * The service worker that serves the app (sw.ts) is Alto's, none of the app's. So the app's own code doesn't find it and
 * can't remove it, as on its own site, where nothing is registered. Many an app unregisters the worker it finds as it
 * starts, in case an older version of it left one: each made with Create React App from 2018 to 2020 does. Without
 * Alto's, the app's next page would come from the sandbox's server, which has no app.
 *
 * `ready` and `controller` stay the browser's: the agent, downloads.ts and the app's SDK reach the worker by them.
 * Alto's own pages don't have this script, so erasing an app (erase.ts) still removes it.
 *
 * Runs in every page of the app, its own frames and its companion origin's too, before the agent (inject.ts). That one
 * stops a page in the wrong frame, so this one never throws: it doesn't read `navigator.serviceWorker`, which throws in
 * a page whose own policy says `sandbox`. Kept free of imports, as the agent is: it is stringified.
 */
function hideWorker() {
  if (!("ServiceWorkerContainer" in window)) return;
  const workers = ServiceWorkerContainer.prototype;
  const registration = ServiceWorkerRegistration.prototype;
  // The browser is still asked, for its errors.
  workers.getRegistration = new Proxy(workers.getRegistration, {
    apply: (target, self, args) => Reflect.apply(target, self, args).then(() => undefined),
  });
  workers.getRegistrations = new Proxy(workers.getRegistrations, {
    apply: (target, self, args) => Reflect.apply(target, self, args).then(() => []),
  });
  // False, as the browser answers when there was none to remove: an app that reloads once it removed one doesn't.
  registration.unregister = new Proxy(registration.unregister, {
    apply: (target, self, args) =>
      self instanceof ServiceWorkerRegistration ? Promise.resolve(false) : Reflect.apply(target, self, args),
  });
}

/**
 * Some apps delete every cache on startup. The worker needs its own caches to open the app and its companion
 * offline after a restart. Like hideWorker, this runs only in app pages. Reading window.caches itself can throw
 * when storage is blocked.
 */
function hideCaches(reserved: string[]) {
  if (!window.CacheStorage) return;
  const storage = CacheStorage.prototype;
  const { keys, has } = storage;
  const visible = (names: string[]) => names.filter((name) => !reserved.includes(name));
  storage.keys = new Proxy(keys, { apply: (target, self) => target.call(self).then(visible) });

  const byName = <T>(method: (name: string) => Promise<T>, missing: () => T) =>
    new Proxy(method, {
      async apply(target, self, args) {
        if (!args.length) return Reflect.apply(target, self, args);
        // Convert once, as the browser does. A name can be an object with its own toString.
        const name = `${args[0]}`;
        if (!reserved.includes(name)) return target.call(self, name);
        await has.call(self, name); // Keep the browser's errors without opening or deleting the cache.
        return missing();
      },
    });
  storage.has = byName(has, () => false);
  storage.delete = byName(storage.delete, () => false);
  storage.open = byName(storage.open, () => {
    throw new DOMException("Alto reserves this cache. Choose a different name.", "SecurityError");
  });

  storage.match = new Proxy(storage.match, {
    async apply(target, self, args) {
      const [input, options] = args;
      if (!args.length || (options != null && Object(options) !== options)) {
        return Reflect.apply(target, self, args);
      }
      // Convert a URL once. Pass a Request through, even one from another frame, without taking its body.
      const isRequest = Object.prototype.toString.call(input) === "[object Request]";
      const request = isRequest ? input : `${input}`;
      const { ignoreMethod, ignoreSearch, ignoreVary, cacheName } = options ?? {};
      const match = (name: string) =>
        target.call(self, request, { ignoreMethod, ignoreSearch, ignoreVary, cacheName: name });
      // Search in creation order. A named match, unlike open(), won't recreate a cache deleted in the meantime.
      const names = visible(cacheName === undefined ? await keys.call(self) : [`${cacheName}`]);
      if (!names.length) {
        // Ask the browser for a miss. With no such cache, WebKit ignores an invalid URL and other browsers reject it.
        await match(crypto.randomUUID());
        return undefined;
      }
      for (const name of names) {
        const hit = await match(name);
        if (hit) return hit;
      }
      return undefined;
    },
  });
}

/**
 * Some apps delete every database they find, to start over. Alto's own holds an unsigned app's files (store.ts), so the
 * list leaves it out. open() and deleteDatabase() still take its name, which an app can hardly know then.
 */
function hideDatabase(reserved: string) {
  const databases = window.IDBFactory?.prototype.databases;
  if (!databases) return;
  IDBFactory.prototype.databases = new Proxy(databases, {
    apply: (target, self) => target.call(self).then((all) => all.filter(({ name }) => name !== reserved)),
  });
}

/** The worker, its caches and its database, hidden before any of the app's own scripts run. */
export const hideWorkerScript = () =>
  `(${hideWorker.toString()})();(${hideCaches.toString()})(${JSON.stringify(WORKER_CACHES)});(${hideDatabase.toString()})(${JSON.stringify(DB_NAME)});`;
