/**
 * Has the browser keep the cookies an app sets on its page (`document.cookie`), as on the app's own site. In a frame of
 * another site, Chrome and Safari drop a cookie without a word, and Firefox one that says `SameSite=Lax` or `Strict`. All
 * three (Safari from 26.2) keep one that says `SameSite=None; Secure; Partitioned`, for this app under this site alone. So
 * each cookie says that last, where it counts over what the app said. The rest is as the app wrote it, and reading and
 * errors are the browser's own.
 *
 * In a tab of its own, an app needs none of this. `cookieStore` stays as it is: Safari keeps nothing it sets in such a
 * frame, whatever it says.
 *
 * Runs in every page of the app, its own frames and its companion origin's too, and before the agent (inject.ts). That one
 * stops a page in the wrong frame, so this one never throws. Kept free of imports, as the agent is: it is stringified.
 */
function keepCookies() {
  try {
    // Throws for a page on any other origin.
    if (window.top!.location.origin === location.origin) return;
  } catch {
    // In Alto, or on a site that embeds the app.
  }
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
  Object.defineProperty(Document.prototype, "cookie", {
    ...cookie,
    set: new Proxy(cookie.set!, {
      apply(set, self, [value]) {
        const said = `${value}`;
        const write = (more: string) => Reflect.apply(set, self, [`${said}; SameSite=None; Secure${more}`]);
        write("; Partitioned");
        // Chrome kept what an app itself set with `SameSite=None; Secure` before this script, and keeps it beside the
        // partitioned one. So where the page still sees another of this name, that one goes. Then once more: Firefox has one
        // place for both, and there the other is only one with another path.
        const pair = said.split(";")[0].trim();
        const name = (one: string) => one.split("=")[0].trim();
        const seen: string[] = cookie.get!.call(self).split("; ").filter((one: string) => name(one) === name(pair));
        if (seen.length > 1 || (seen.length && seen[0] !== pair)) {
          write("; Max-Age=0");
          write("; Partitioned");
        }
      },
    }),
  });
}

/** keepCookies, as a script. */
export const cookiesScript = () => `(${keepCookies.toString()})();`;
