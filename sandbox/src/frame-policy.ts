// Who may be an app frame's shell. Two kinds of parent:
//
//   shells     appOS itself (ALLOWED_PARENTS in config.ts): the whole protocol,
//              including updates, apps from a URL, erase and takeover.
//   embedders  any other https site, or http on localhost for dev
//              (appos-host): open and load a bundle, nothing else.
//
// What keeps an app's data safe is not the parent's identity: a parent can
// only run what the app's keys signed (or, unsigned, what its own URL
// serves), and browsers partition a framed origin's storage by the top-level
// site, so an embedder only ever sees its own copy of the app. The one chain
// that would reach someone else's copy is one with appOS on top and another
// app in between (appOS → app A → app B, or appOS → app A → a site → app B):
// B would run on appOS's storage with A's side as its shell. So an embedder
// must show its whole ancestor chain (location.ancestorOrigins), and no
// ancestor may be appOS or an app. Browsers without ancestorOrigins only
// get embeds from shells.
//
// One exception: the app's own frames. A frame an app page makes on its own
// origin (VS Code's Extension Development Host, a second workbench) has that
// page right above it. It is the same app, on the same storage, so it gains
// nothing, and that page acts as no shell: those ancestors (`self`, the
// frame's own origin, at the start of the chain) are skipped and the frames
// above them decide, as they do for the page. An app further up, or between
// them and the shell, is still refused. Code the app doesn't trust runs on its
// companion origin instead (config.ts), whose pages this policy never sees.
//
// Self-contained (no imports, no outer names): the injected agent
// (inject.ts) runs a stringified copy inside every app document.

export type FrameParent =
  | { origin: string; trusted: boolean }
  | { refused: string; origin?: string; appAncestor?: boolean };

export function frameParent(
  chain: string[] | undefined,
  referrer: string | undefined,
  shells: string[],
  appSuffixes: string[],
  self?: string,
): FrameParent {
  const host = (origin: string) => {
    try {
      return new URL(origin).hostname.toLowerCase();
    } catch {
      return "";
    }
  };
  const isApp = (origin: string) => appSuffixes.some((s) => host(origin).endsWith(`.${s}`));
  const isEmbedder = (origin: string) => {
    if (isApp(origin) || shells.includes(origin)) return false;
    try {
      const u = new URL(origin);
      if (u.origin !== origin) return false;
      if (u.protocol === "https:") return true;
      return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    } catch {
      return false;
    }
  };
  let refOrigin: string | undefined;
  try {
    refOrigin = referrer ? new URL(referrer).origin : undefined;
  } catch {
    refOrigin = undefined;
  }
  if (chain && self) {
    const above = chain.findIndex((o) => o !== self);
    chain = above < 0 ? [] : chain.slice(above);
  }
  const origin = chain && chain.length ? chain[0] : refOrigin;
  if (!origin) return { refused: "This frame's parent is unknown." };
  const seen = chain && chain.length ? chain : [origin];
  if (seen.some(isApp)) {
    return { refused: "An app can't run inside another app.", origin, appAncestor: true };
  }
  if (shells.includes(origin)) return { origin, trusted: true };
  if (!chain || !chain.length) {
    return { refused: "This browser doesn't show a frame's ancestors (location.ancestorOrigins), so it can't run embedded appOS apps yet.", origin };
  }
  if (!chain.every(isEmbedder)) {
    return { refused: `${origin} can't embed appOS apps here: every page around the app must be an https site (or localhost), and not appOS.`, origin };
  }
  return { origin, trusted: false };
}
