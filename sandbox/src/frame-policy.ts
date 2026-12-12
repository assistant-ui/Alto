// Who may be an app frame's shell, and on which origin the app runs there. Two kinds of parent:
//
//   shells     appOS itself (ALLOWED_PARENTS in config.ts): the whole protocol,
//              including updates, apps from a URL, erase and takeover.
//   embedders  any other https site, or http on localhost or 127.0.0.1 for
//              dev (@assistant-ui/appos-host), and other apps: open and load a
//              bundle, nothing else.
//
// What keeps an app's data safe is not the parent's identity: a parent can
// only run what the app's keys signed (or, unsigned, what its own URL
// serves), and browsers partition a framed origin's storage by the top-level
// site, so a website only ever sees its own copy of the app. Inside appOS,
// that alone isn't enough: appOS → app A → app B would run B on the
// person's real copy of B (appOS's storage) with A as its shell. So an app
// runs on its own origin (labelForId) only when its parent is the top page:
// appOS, or a site. Under any parent that is itself framed (an app's page, a
// site inside appOS or inside another site), it runs on an origin of its own
// for that parent, labelIn(id, parent's origin) (src/lib/swbn/identity.ts),
// with its own storage, which starts empty, like a website's embed. A parent
// that is a nested app has such a label itself, so the chain is folded in,
// one step at a time.
//
// The boot page learns its parent from the parent's own first message
// (event.origin, which the browser sets) and whether it is the top from
// window.parent === window.top; it never reads the ancestors' list. The
// threat model is in frame-policy.md.

export type FrameParent =
  /** `nested`: the app runs on labelIn(its id, origin), not its own origin. */
  | { origin: string; trusted: boolean; nested?: boolean }
  | { refused: string; origin: string };

export function frameParent(origin: string, parentIsTop: boolean, shells: string[], appSuffixes: string[]): FrameParent {
  let url: URL | undefined;
  try {
    url = new URL(origin);
  } catch {
    url = undefined;
  }
  // An origin as the browser writes it: scheme, host and port, nothing else ("null" for an opaque one isn't).
  if (!url || url.origin !== origin) return { refused: "This frame's parent has no origin appOS can name.", origin };
  const host = url.hostname.toLowerCase();
  const isApp = appSuffixes.some((s) => host.endsWith(`.${s}`));
  if (shells.includes(origin)) {
    // appOS inside another page would hand that page appOS's powers over the person's real copies.
    return parentIsTop ? { origin, trusted: true } : { refused: "appOS runs apps only as the top page.", origin };
  }
  const site = url.protocol === "https:" || (url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1"));
  if (!isApp && !site) {
    return { refused: `${origin} can't embed appOS apps: the page around the app must be appOS, an appOS app, or an https site (or http on localhost or 127.0.0.1).`, origin };
  }
  // A site that is the top page: the app's own origin, as any website embed has it. (An app's page is never the top.)
  if (parentIsTop) return isApp ? { refused: "An app's page can't embed apps as the top page.", origin } : { origin, trusted: false };
  return { origin, trusted: false, nested: true };
}
