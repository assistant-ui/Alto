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

/** hideWorker, as a script. */
export const hideWorkerScript = () => `(${hideWorker.toString()})();`;
