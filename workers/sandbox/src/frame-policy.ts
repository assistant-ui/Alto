// Which pages may frame an app, and on which origin it runs there. There are no trusted shells (AUI-856): appOS,
// nomOS, any https site (or http on localhost or 127.0.0.1, for dev) and other apps' pages all get the same protocol
// (boot.ts), for their own copy of the app. The one rule: an app runs on labelIn(its id, the origin of the page right
// around its frame) (workers/dashboard/src/lib/swbn/identity.ts), or labelInSalted(id, that origin, salt) when the page brings a secret
// salt. Either way the origin is bound to the page, as the browser names it (event.origin), so a page can only open,
// load, update, erase or take over its own copy, and two pages, same-site ones included (two localhost ports, or a
// site's subdomains), never share one. A page that is itself an app has such a label, so a chain of apps is folded in
// one step at a time. Whether the page is the top page matters for an app's page alone: at the top, it frames no apps.
//
// What keeps an app's data safe within its copy is unchanged: a page can only run what the app's keys signed (or,
// unsigned, what its own URL serves), and takeover only replaces an app whose DID's keys really changed, erasing the
// copy first.
//
// The boot page learns its parent from the parent's own first message (event.origin, which the browser sets) and
// whether it is the top from window.parent === window.top; it never reads the ancestors' list. The threat model is in
// frame-policy.md.
//
// An app's own frames need no rule here: a plain <iframe> an app's page makes of a page on its own origin runs, as the
// same app's verified code on the same storage (inject.ts). The boot page under such a parent is refused: this origin
// isn't labelIn(id, itself). Code the app doesn't trust runs on its companion origin instead (config.ts), whose pages
// this policy never sees.

import { isAppLabel, LOCAL_HTTP_HOSTS, originLabel } from "./config";

export type FrameParent =
  | { origin: string }
  | { refused: string; origin: string };

export function frameParent(origin: string, parentIsTop: boolean): FrameParent {
  let url: URL | undefined;
  try {
    url = new URL(origin);
  } catch {
    url = undefined;
  }
  // An origin as the browser writes it: scheme, host and port, nothing else ("null" for an opaque one isn't).
  if (!url || url.origin !== origin) return { refused: "This frame's parent has no origin appOS can name.", origin };
  const host = url.hostname.toLowerCase();
  // An app's page is on an app's label; any other name under an app suffix (a developer's foo.localhost) is a site.
  const isApp = isAppLabel(originLabel(host));
  const site = url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HTTP_HOSTS.includes(host));
  if (!isApp && !site) {
    return { refused: `${origin} can't embed appOS apps: the page around the app must be an https page (or http on localhost or 127.0.0.1), or an appOS app.`, origin };
  }
  // The rule: an app as the top page frames no apps. appOS and the sites that embed apps put an app's pages in a frame;
  // at the top (someone opened its address), the page runs without them (inject.ts), and hosts nothing.
  if (parentIsTop && isApp) return { refused: "An app's page can't embed apps as the top page.", origin };
  return { origin };
}
