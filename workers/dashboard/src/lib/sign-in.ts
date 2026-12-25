// Starting the Alto Cloud sign-in, shared by the shell and the landing page (explore/), so it imports nothing.

export const RETURN_HASH = "alto:return-hash";

/**
 * Leaves this page, once: Safari starts a navigation for each tap, so a second tap while the first is on its way (a
 * double tap, or one more while accounts redirects back) started a second sign-in, which cut off the first after it
 * had signed in. Taps count again when the page comes back (Back, from the back-forward cache) or the way out was
 * stopped.
 */
let leaving = false;
addEventListener("pageshow", () => (leaving = false));
export function leave(url: string) {
  if (leaving) return;
  leaving = true;
  setTimeout(() => (leaving = false), 10_000);
  location.assign(url);
}

/** Keeps `path`'s #fragment, which a redirect drops, for when this tab comes back to `path` (restoreReturnHash). */
export function keepHash(path: string) {
  const url = new URL(path, location.origin);
  try {
    if (url.hash) sessionStorage.setItem(RETURN_HASH, JSON.stringify({ path: url.pathname + url.search, hash: url.hash }));
  } catch {
    /* storage blocked: the fragment is lost */
  }
}

/** Starts the Alto Cloud sign-in (assistant-ui accounts); comes back to `path` (the #fragment survives in sessionStorage). */
export function signIn(path = location.pathname + location.search + location.hash) {
  keepHash(path);
  const url = new URL(path, location.origin);
  const back = url.pathname + url.search;
  if (ownJar()) handOff(back);
  else leave(`/api/auth/login?return=${encodeURIComponent(back)}`);
}

/** The installed app's hand-off page (workers/dashboard/handoff.ts): paste the code Safari shows. */
const HANDOFF_PAGE = "/api/auth/handoff";

/**
 * An installed Safari app's sign-in through Safari (workers/dashboard/handoff.ts), from the tap itself: iOS opens
 * another app only from a tap, so Safari opens now, at the hand-off this names, as /start records it for this app (a
 * keepalive post: it lands even as iOS sets the app aside). Then the app shows the page to paste Safari's code in; it
 * signs in here when there is no hand-off to be had, except in Alto Desktop, whose window can't: there a page
 * of its own (/api/auth/handoff/failed) says the sign-in didn't start, with Go back. From no tap (after a wait), Safari may not open: the page has
 * Open Safari.
 */
function handOff(back: string) {
  if (leaving) return;
  leaving = true;
  setTimeout(() => (leaving = false), 10_000);
  const h = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const here = inDesktop() ? `${HANDOFF_PAGE}/failed?return=${encodeURIComponent(back)}` : `/api/auth/login?return=${encodeURIComponent(back)}`;
  const started = fetch(`${HANDOFF_PAGE}/start`, { method: "POST", keepalive: true, credentials: "same-origin", body: new URLSearchParams({ h, return: back, ...(inDesktop() && { desktop: "1" }) }) });
  location.href = `x-safari-${location.origin}${HANDOFF_PAGE}/open?h=${h}`;
  started.then(
    (res) => location.assign(res.ok ? HANDOFF_PAGE : here),
    () => location.assign(here),
  );
}

/** In Alto Desktop's window (harness-sdk's apps/alto-desktop), which gives this page window.altoDesktop. */
const inDesktop = () => "altoDesktop" in window;

/**
 * An installed app with cookies of its own, apart from the browser's, where a sign-in finds no Google session: Safari's
 * (any Home Screen web app on iPhone and iPad, and a Mac's Dock web apps), and Alto Desktop, which opens the hand-off in
 * the Mac's default browser. It signs in through that browser instead
 * (workers/dashboard/handoff.ts), and says so to a host it signs in to (live-workers/host-client.ts authorizeUrl,
 * alto_own_jar). Chrome's installed apps share the browser's cookies, and a tab is the browser.
 */
export function ownJar(): boolean {
  if (inDesktop()) return true;
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const ua = navigator.userAgent;
  return standalone && /AppleWebKit\//.test(ua) && !/(Chrome|Chromium|Edg)\//.test(ua);
}

/**
 * Back to the installed app's hand-off page when one is pending (its cookie marks it; the hand-off itself is in an
 * HttpOnly one): iOS often starts a Home Screen app over at its start page when it comes back from Safari, and the
 * page to paste Safari's code in is gone. Now, and each time the page is shown again.
 */
export function resumeHandoff() {
  const resume = () => {
    if (location.pathname !== HANDOFF_PAGE && /(^|;\s*)(__Host-)?alto\.handoff\.pending=1/.test(document.cookie)) leave(HANDOFF_PAGE);
  };
  resume();
  addEventListener("pageshow", resume);
}

/** After sign-in: puts back the #fragment the redirect dropped (a share link's key). */
export function restoreReturnHash() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(RETURN_HASH) ?? "null") as { path: string; hash: string } | null;
    sessionStorage.removeItem(RETURN_HASH);
    if (saved && saved.path === location.pathname + location.search && !location.hash) {
      history.replaceState(history.state, "", saved.path + saved.hash);
    }
  } catch {
    /* nothing saved */
  }
}
