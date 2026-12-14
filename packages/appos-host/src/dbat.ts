// DBAT (DID-Bound App Tokens) on a site that embeds apps: the site is their shell, and the person's appOS host hands
// each app a short token of its own (backend.token(), backend.fetch()) through one frame of the host's on this
// page, the broker (the spec's Section 4; workers/dashboard/dbat.ts is the host's end, workers/dashboard/src/lib/dbat.ts
// appOS's own shell's). This page:
//   - reads the host's /.well-known/openid-configuration for its broker (dbat_frame_endpoint) and sign-in
//     (dbat_signin_endpoint), both on the host's origin;
//   - frames the broker once, named, hidden until it needs a tap (storage access: Safari, a new site), then as a bar at
//     the foot of the page, where its own button takes the tap;
//   - names itself to it (its CIMD URL, `clientId`): the broker serves apps only in a shell that did, and that the
//     person let use their account on the host's own page (dbat_signin_endpoint, top-level, never framed);
//   - tells each app where the broker is (embedApp's hello: its frame name and the host's origin). This page names the
//     host only because it opens no file: in appOS an app's own calls go to the host its file names, never the page's.
// An app asks the broker itself, window to window, on the host's origin exactly; the token comes back the same way. This
// page never sees an app's token. The broker's answer to this page's own ask is a token for the site, which this page
// drops: nothing takes one yet.
import { webOrigin } from "../../../workers/dashboard/src/lib/web-origin.ts";

export interface DbatBrokerOptions {
  /** The person's appOS host: its origin (it serves /.well-known/openid-configuration). */
  host: string | URL;
  /**
   * This site's client metadata document (CIMD): its URL, on this page's origin, serving JSON
   * `{ client_id: <this URL>, client_name, redirect_uris: [...] }`. The host fetches it to know this site, and shows
   * `client_name` when it asks the person whether this site may open their apps.
   */
  clientId: string | URL;
  /** Where the host's sign-in sends the person back: one of the CIMD's redirect_uris, exactly. */
  redirectUri: string | URL;
  /**
   * The only path this page frames a broker at (its CSP's frame-src may allow just that, as appOS's shell does): a host
   * whose metadata names another counts as one without a broker. Any path when left out.
   */
  framePath?: string;
  /**
   * The host needs the person first: to sign in ("login_required"), or to let this site open their apps
   * ("consent_required"). Show your own button that calls `signIn()`. Apps' token asks fail with the same code until then.
   */
  onSignInRequired?: (reason: "login_required" | "consent_required") => void;
  /** The broker hands out tokens now: the host knows the person and lets this site in. */
  onReady?: () => void;
}

export interface DbatBroker {
  /** The broker's frame: hidden, or a bar at the foot of the page while it waits for a tap. Restyle it if you like. */
  readonly frame: HTMLIFrameElement;
  /**
   * Sends the person to the host's sign-in (top-level), which brings them back to `redirectUri`. With `{ popup: true }`
   * it opens in a window of its own instead (call it from a click), so this page and its apps stay as they are; it
   * resolves once that window is back on `redirectUri` (and closes it) or was closed: true if it came back. The broker
   * asks the host again then, and says onReady or onSignInRequired.
   */
  signIn(options?: { popup?: boolean }): Promise<boolean>;
  /** Removes the broker: apps' token asks fail from then on. */
  destroy(): void;
}

/** Where an app finds the broker (its hello's `dbat`), once the broker's page loaded and spoke; undefined until it has. */
const hellos = new WeakMap<DbatBroker, () => Promise<{ frame: string; host: string } | undefined>>();
export const brokerHello = (broker: DbatBroker) => hellos.get(broker)?.() ?? Promise.resolve(undefined);

/** Whether the host's metadata names a broker: false when the host said it has none (404, or metadata without one), undefined when it gave no answer to go by. */
const named = new WeakMap<DbatBroker, Promise<boolean | undefined>>();
export const brokerNamed = (broker: DbatBroker) => named.get(broker) ?? Promise.resolve(undefined);

/** How long an app's hello waits for the broker's page to load before it goes without it. */
const LOAD_WAIT_MS = 5_000;

const HIDDEN = "position:fixed;width:0;height:0;border:0;visibility:hidden";
const SHOWN = "position:fixed;left:0;right:0;bottom:0;width:100%;height:56px;border:0;z-index:2147483647;background:Canvas;color-scheme:light dark";

/** A frame name no other frame of this page has: "dbat" (the spec's), else "dbat-2", "dbat-3", … */
function freeName(): string {
  const taken = new Set([...document.querySelectorAll("iframe")].map((f) => f.name));
  for (let i = 1; ; i++) {
    const name = i === 1 ? "dbat" : `dbat-${i}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * Resolves once `popup` is on `back` (this page's origin and that path: the host sent it back), closing it, with true;
 * or once it was closed, with false.
 */
export function popupBack(popup: Window, back: URL, everyMs = 300): Promise<boolean> {
  return new Promise((done) => {
    const timer = setInterval(() => {
      let home = false;
      try {
        home = popup.location.origin === back.origin && popup.location.pathname === back.pathname;
      } catch {
        // Still on the host.
      }
      if (home || popup.closed) {
        clearInterval(timer);
        if (!popup.closed) popup.close();
        done(home);
      }
    }, everyMs);
  });
}

/** A URL on `origin` from the host's metadata, or undefined. */
function endpoint(v: unknown, origin: string): URL | undefined {
  if (typeof v !== "string") return undefined;
  try {
    const u = new URL(v);
    return u.origin === origin && !u.username && !u.password ? u : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Experimental. Frames the host's DBAT broker on this page, for the apps embedApp runs here (`unstable_dbat`). One per
 * page and host. Throws when `host` isn't an https origin (http on this machine) or `clientId` isn't on this page's
 * origin.
 */
export function unstable_dbatBroker(options: DbatBrokerOptions): DbatBroker {
  const host = webOrigin(new URL(String(options.host)).origin);
  if (!host) throw new TypeError("unstable_dbatBroker: host must be an https origin.");
  const clientId = new URL(String(options.clientId), location.href);
  if (clientId.origin !== location.origin) throw new TypeError("unstable_dbatBroker: clientId must be on this page's origin.");
  const redirectUri = new URL(String(options.redirectUri), location.href);
  const name = freeName();
  const frame = document.createElement("iframe");
  frame.name = name;
  frame.title = "appOS";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-storage-access-by-user-activation");
  // The host may be on the person's own network (a home server on a tailnet): its own page may reach it.
  frame.allow = "storage-access; local-network-access";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = HIDDEN;
  const show = (on: boolean) => {
    frame.style.cssText = on ? SHOWN : HIDDEN;
    frame.tabIndex = on ? 0 : -1;
    if (on) frame.removeAttribute("aria-hidden");
    else frame.setAttribute("aria-hidden", "true");
  };

  let destroyed = false;
  let signinUrl: URL | undefined;
  let loaded!: () => void;
  const loadedOnce = new Promise<void>((done) => (loaded = done));
  /** The broker's page loaded and spoke (ready, a token or an error): only then do apps get its hello. */
  let answered = false;
  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || e.origin !== host || destroyed) return;
    const d = e.data as { type?: unknown; error?: unknown } | null;
    answered = true;
    loaded();
    if (d?.type === "dbat:ready") {
      show(false);
      frame.contentWindow?.postMessage({ type: "dbat:token", client_id: clientId.href }, host);
    } else if (d?.type === "dbat:token") {
      show(false);
      options.onReady?.();
    } else if (d?.type === "dbat:error") {
      if (d.error === "interaction_required") show(true);
      else if (d.error === "login_required" || d.error === "consent_required") options.onSignInRequired?.(d.error);
    }
  };
  window.addEventListener("message", onMessage);

  const found = (async () => {
    // null: the host said it has no metadata (404); undefined: no answer to go by (offline, an error, a bad body).
    const meta = (await fetch(`${host}/.well-known/openid-configuration`, { credentials: "omit" })
      .then((r) => (r.ok ? r.json().catch(() => undefined) : r.status === 404 ? null : undefined))
      .catch(() => undefined)) as { issuer?: unknown; dbat_frame_endpoint?: unknown; dbat_signin_endpoint?: unknown } | null | undefined;
    const src = endpoint(meta?.dbat_frame_endpoint, host);
    signinUrl = endpoint(meta?.dbat_signin_endpoint, host);
    const has = !!src && meta?.issuer === host && (options.framePath === undefined || src.pathname === options.framePath);
    if (destroyed || !has) {
      loaded();
      return meta === undefined ? undefined : has;
    }
    frame.src = src.href;
    document.body.append(frame);
    return true;
  })();

  const broker: DbatBroker = {
    frame,
    async signIn(options) {
      const popup = options?.popup ? window.open("about:blank", "appos-dbat-signin", "popup,width=480,height=680") : null;
      await found;
      if (!signinUrl || destroyed) {
        popup?.close();
        return false;
      }
      const to = new URL(signinUrl);
      to.searchParams.set("client_id", clientId.href);
      to.searchParams.set("redirect_uri", redirectUri.href);
      if (options?.popup) {
        if (!popup) return false;
        popup.location.href = to.href;
        const back = await popupBack(popup, redirectUri);
        // The broker asks again: its page is reloaded, so it reads the host's new answer.
        if (back && !destroyed && frame.src) frame.src = frame.src;
        return back;
      }
      // Top-level: the host's sign-in and its question never show in a frame.
      if (window.top === window) location.assign(to.href);
      else window.open(to.href, "_blank", "noopener");
      return false;
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("message", onMessage);
      frame.remove();
      loaded();
    },
  };
  named.set(broker, found);
  hellos.set(broker, async () => {
    await Promise.race([loadedOnce, new Promise((done) => setTimeout(done, LOAD_WAIT_MS))]);
    return !destroyed && answered && frame.isConnected ? { frame: name, host } : undefined;
  });
  return broker;
}
