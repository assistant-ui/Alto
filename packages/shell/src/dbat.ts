// DBAT (DID-Bound App Tokens) on a site that embeds apps: the site is their shell, and the person's Alto host hands
// each app a short token of its own (backend.token(), backend.fetch()) through one frame of the host's on this
// page, the broker (the spec's Section 4; the dashboard Worker's DBAT broker is the host's end, workers/dashboard/src/runtime/dbat/shell.ts
// Alto's own shell's). This page:
//   - reads the host's /.well-known/openid-configuration for its broker (dbat_frame_endpoint) and sign-in
//     (dbat_signin_endpoint), both on the host's origin;
//   - frames the broker once, named, hidden until it needs a tap (storage access: Safari, a new site), then as a bar at
//     the foot of the page, where its own button takes the tap;
//   - names itself to it (its CIMD URL, `clientId`): the broker serves apps only in a shell that did, and that the
//     person let use their account on the host's own page (dbat_signin_endpoint, top-level, never framed);
//   - tells each app where the broker is (embedApp's hello: its frame name and the host's origin). This page names the
//     host only because it opens no file: in Alto an app's own calls go to the host its file names, never the page's.
// An app asks the broker itself, window to window, on the host's origin exactly; the token comes back the same way. This
// page never sees an app's token. The broker's answer to this page's own ask is a token for the site, which this page
// drops: nothing takes one yet.
import type { ScreenFrame } from "../../protocol/src/screen-calls.ts";
import { webOrigin } from "../../protocol/src/web-origin.ts";

export interface DbatBrokerOptions {
  /** The person's Alto host: its origin (it serves /.well-known/openid-configuration). */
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
   * The only path this page frames a broker at (its CSP's frame-src may allow just that, as Alto's shell does): a host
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
  /**
   * The broker waits for a tap on its own Allow button (the browser wants one for storage access: Safari), or no longer.
   * Given, this page shows `frame` itself while it waits (where it explains why, the button in full view); else the
   * broker shows it as a bar at the foot of the page.
   */
  onAllowNeeded?: (needed: boolean) => void;
  /**
   * Whether one of this page's frames only shows a file (a picture of it, a file another app shows): "viewer" for one
   * that does, null for an app's own frame. Given, each app frame gets a secret of its own with its hello, the host's
   * broker hands a frame no token without one, and asks this page what a token for it may do: the token of a frame that
   * only shows says so, and the host runs its calls as a viewer's at most. A frame that is gone gets none. On a host
   * from before this, `shows` has no effect: every frame gets a full token.
   */
  shows?: (frame: Window) => "viewer" | null;
}

export interface DbatBroker {
  /** The broker's frame: hidden, or a bar at the foot of the page while it waits for a tap (see onAllowNeeded). */
  readonly frame: HTMLIFrameElement;
  /**
   * Sends the whole tab to the host's sign-in (top-level, never a popup or a frame), which brings the person back to
   * `redirectUri`; the broker framed again there asks the host again. Call it from a click.
   */
  signIn(): void;
  /** Removes the broker: apps' token asks fail from then on. */
  destroy(): void;
}

/**
 * Where an app finds the broker (its hello's `dbat`), once the broker's page loaded and spoke; undefined until it has.
 * `to`: the app's frame this goes to, and its origin. With `shows`, the answer carries that frame's secret (frameSecret).
 */
const hellos = new WeakMap<DbatBroker, (to?: FrameOf) => Promise<BrokerHello | undefined>>();
export const brokerHello = (broker: DbatBroker, to?: FrameOf) => hellos.get(broker)?.(to) ?? Promise.resolve(undefined);

/**
 * One of this page's app frames: its window, and the origin its page is on (the only one messages to it name).
 * `reloadUnlessSecretGoes`: asked only as a secret would go to it, whether its page passes one on. It loads a frame
 * whose page doesn't once more (sandbox-frame.ts); a page that still doesn't gets none, and so no token.
 */
export interface FrameOf {
  frame: Window;
  origin: string;
  reloadUnlessSecretGoes: () => Promise<boolean>;
}
export interface BrokerHello {
  frame: string;
  host: string;
  /**
   * With `shows`: this frame's secret at this broker. The sandbox's script in the app's page hands it to the broker
   * (`dbat:frame`), which asks this page what a token for it may do (`dbat:kind`). It goes only in the message to that
   * one window, on its exact origin: never in a URL, a header, storage or a log.
   */
  secret?: string;
}

/** Whether the broker's page said that it takes frames' secrets (its dbat:ready's `secrets`): false for a host from before them, which hands every frame a full token; undefined until it spoke. */
const takes = new WeakMap<DbatBroker, boolean>();
export const brokerTakesSecrets = (broker: DbatBroker) => takes.get(broker);

/**
 * While `when` says so, this page names itself only to a broker that takes frames' secrets: a host from before them
 * serves every frame of a page that named itself, so a broker framed for frames that only show a file stays unnamed
 * there, and serves none. Set as the broker is made.
 */
const unnamed = new WeakMap<DbatBroker, () => boolean>();
export const nameOnlyWithSecrets = (broker: DbatBroker, when: () => boolean) => void unnamed.set(broker, when);

/**
 * Which view or locked screen one of this page's frames is, if any: the host's broker puts it in that frame's token, and
 * the host takes only what the screen lists, on its build. Throws for a window that is no frame of this page's. Set as
 * the broker is made. A host from before this (brokerTakesScreens) hands such a frame no token.
 */
const screens = new WeakMap<DbatBroker, (frame: Window) => Promise<ScreenFrame> | undefined>();
export const saysScreens = (broker: DbatBroker, of: (frame: Window) => Promise<ScreenFrame> | undefined) => void screens.set(broker, of);

/** Whether the broker's page, as it last said it is ready, puts a frame's screen in its token. */
const takesScreens = new WeakMap<DbatBroker, boolean>();
export const brokerTakesScreens = (broker: DbatBroker) => takesScreens.get(broker) === true;

/** Whether the host's metadata names a broker: false when the host said it has none (404, or metadata without one), undefined when it gave no answer to go by. */
const named = new WeakMap<DbatBroker, Promise<boolean | undefined>>();
export const brokerNamed = (broker: DbatBroker) => named.get(broker) ?? Promise.resolve(undefined);

/** How long an app's hello waits for the broker's page to load before it goes without it. */
const LOAD_WAIT_MS = 5_000;

const HIDDEN = "position:fixed;width:0;height:0;border:0;visibility:hidden";
const SHOWN = "position:fixed;left:0;right:0;bottom:0;width:100%;height:56px;border:0;z-index:2147483647;background:Canvas;color-scheme:light dark";

/** Each broker's frame, from when the broker is made until it is destroyed: it joins the page only once the host answered. */
const brokerFrames = new Set<HTMLIFrameElement>();

/** A frame name no other frame of this page has, nor another broker: "dbat" (the spec's), else "dbat-2", "dbat-3", … */
function freeName(): string {
  const taken = new Set([...document.querySelectorAll("iframe"), ...brokerFrames].map((f) => f.name));
  for (let i = 1; ; i++) {
    const name = i === 1 ? "dbat" : `dbat-${i}`;
    if (!taken.has(name)) return name;
  }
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
  brokerFrames.add(frame);
  frame.title = "Alto";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-storage-access-by-user-activation");
  // The host may be on the person's own network (a home server on a tailnet): its own page may reach it.
  frame.allow = "storage-access; local-network-access";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = HIDDEN;
  const show = (on: boolean) => {
    if (options.onAllowNeeded) options.onAllowNeeded(on);
    else frame.style.cssText = on ? SHOWN : HIDDEN;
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
  /** The broker said it is ready (named this page, on the host's origin): only then is a `dbat:kind` answered. */
  let brokerReady = false;
  /**
   * Each app frame's secret at this broker, and back: made with the frame's hello (brokerHello), gone with the frame.
   * It says which frame asks, not more: an app's page that hands its secret to another page of the same app gives it
   * nothing it couldn't give by handing over its token.
   */
  const secrets = new Map<string, FrameOf>();
  const secretOf = new WeakMap<Window, string>();
  const frameSecret = (to: FrameOf): string => {
    for (const [secret, of] of secrets) if (of.frame.closed) secrets.delete(secret);
    const kept = secretOf.get(to.frame);
    if (kept !== undefined && secrets.get(kept)?.origin === to.origin) return kept;
    if (kept !== undefined) secrets.delete(kept);
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
    secrets.set(secret, to);
    secretOf.set(to.frame, secret);
    return secret;
  };
  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow || e.origin !== host || destroyed) return;
    const d = e.data as { type?: unknown; error?: unknown; id?: unknown; secret?: unknown; origin?: unknown } | null;
    answered = true;
    loaded();
    if (d?.type === "dbat:ready") {
      brokerReady = true;
      const secret = (d as { secrets?: unknown }).secrets === true;
      // Said once, it stays: a broker says ready again after its Allow tap, some without the word.
      takes.set(broker, secret || takes.get(broker) === true);
      takesScreens.set(broker, (d as { screens?: unknown }).screens === true);
      show(false);
      // By this very word, not the kept one: the page in the frame may since be one from before them.
      if (!secret && unnamed.get(broker)?.()) return;
      frame.contentWindow?.postMessage({ type: "dbat:token", client_id: clientId.href, ...(options.shows && { shows: "secret" }) }, host);
    } else if (d?.type === "dbat:kind" && options.shows && brokerReady) {
      // The broker asks what a token for the frame with this secret may do. It can't hand a window over, so the frame
      // itself gave it the secret this page made for it; the broker says which origin did. Only this page decides: the
      // secret must be one it made, for a frame that is still there, given by that frame's own origin. Anything else
      // gets no cap, and the broker then hands out no token.
      const of = typeof d.secret === "string" ? secrets.get(d.secret) : undefined;
      const live = () => !!of && !destroyed && !of.frame.closed && of.origin === d.origin;
      const answer = (kind?: { cap: "viewer" | null; screen?: ScreenFrame }) => frame.contentWindow?.postMessage({ type: "dbat:kind", id: d.id, ...kind }, host);
      if (!of || !live()) return answer();
      const cap = options.shows(of.frame);
      // An app's own frame, or a screen the person unlocked.
      if (cap === null) return answer({ cap });
      void (async () => {
        const screen = await screens.get(broker)?.(of.frame);
        // Nothing of it goes to a page that wouldn't put the screen in the token.
        answer(live() && (!screen || brokerTakesScreens(broker)) ? { cap, screen } : undefined);
      })().catch(() => answer());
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
    signIn() {
      void found.then(() => {
        if (!signinUrl || destroyed) return;
        const to = new URL(signinUrl);
        to.searchParams.set("client_id", clientId.href);
        to.searchParams.set("redirect_uri", redirectUri.href);
        // Top-level: the host's sign-in and its question never show in a frame.
        if (window.top === window) location.assign(to.href);
        else window.open(to.href, "_blank", "noopener");
      });
    },
    destroy() {
      destroyed = true;
      window.removeEventListener("message", onMessage);
      frame.remove();
      brokerFrames.delete(frame);
      loaded();
    },
  };
  named.set(broker, found);
  hellos.set(broker, async (to) => {
    await Promise.race([loadedOnce, new Promise((done) => setTimeout(done, LOAD_WAIT_MS))]);
    if (destroyed || !answered || !frame.isConnected) return undefined;
    // Only a page that passes its secret on gets one, and only for a host that takes them: one from before needs none,
    // and no frame is loaded again for it.
    const passes = !!options.shows && !!to && takes.get(broker) !== false && (await to.reloadUnlessSecretGoes()) && !to.frame.closed;
    if (destroyed || !frame.isConnected) return undefined;
    return { frame: name, host, ...(passes && to && { secret: frameSecret(to) }) };
  });
  return broker;
}
