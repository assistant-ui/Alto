/**
 * In Firefox (162) a fetch with `keepalive` goes past the service worker, and nothing else answers at the app's own
 * address. So there the page sends a call to that address without `keepalive`. The call loses nothing by it: a request
 * to the app's server goes through the page, so it never outlives the page.
 *
 * Only in Firefox: the other browsers show the worker such a call, and WebKit shows it one sent in beforeunload only
 * with `keepalive`.
 *
 * Runs in every page of the app, its own frames too, and before the agent (inject.ts), which so sees each call as the
 * app made it. Kept free of imports, as the agent is: it is stringified.
 */
function keepaliveToWorker() {
  if (!navigator.userAgent.includes("Firefox/")) return;
  /** The fetch of `win`, this page's window or an empty frame's: only a call made as this page changes. */
  const toWorker = (win: Window & typeof globalThis) =>
    new Proxy(win.fetch, {
      apply(target, self: unknown, args: Parameters<typeof fetch>) {
        try {
          const [input, init] = args;
          const req = input instanceof Request ? input : undefined;
          const keepalive = (self ?? win) === window && (init?.keepalive ?? req?.keepalive);
          if (keepalive && new URL(req ? req.url : String(input), document.baseURI).origin === location.origin) {
            const asked = new Request(input, init);
            // Any option given with a Request resets its referrer.
            args = [asked, { keepalive: false, referrer: asked.referrer, referrerPolicy: asked.referrerPolicy }];
          }
        } catch {
          // Arguments fetch itself refuses.
        }
        return Reflect.apply(target, self, args);
      },
    });
  window.fetch = toWorker(window);
  // Sentry's SDK sends its reports with the fetch of an empty frame it adds for that, since nobody has wrapped it. If
  // that one's text isn't the browser's own, it also leaves the page's calls out of its reports: so the text stays.
  const contentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")!;
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    ...contentWindow,
    get(this: HTMLIFrameElement) {
      const win = contentWindow.get!.call(this);
      try {
        if (this.contentDocument?.URL === "about:blank" && !Object.hasOwn(win.fetch, "toString")) {
          const text = win.fetch.toString();
          win.fetch = Object.assign(toWorker(win), { toString: () => text });
        }
      } catch {
        // The app took that fetch away, or froze it.
      }
      return win;
    },
  });
}

/** keepaliveToWorker, as a script. */
export const keepaliveScript = () => `(${keepaliveToWorker.toString()})();`;
