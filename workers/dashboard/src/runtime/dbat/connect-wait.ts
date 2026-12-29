// "Connect <host>" for a host the browser kept out (runtime/dbat/connect.ts reachHost): how long the shell waits for its broker after.
// And the trip to a host's DBAT sign-in and back (runtime/dbat/connect.ts connectHost, connectAddedHost): what the tab keeps for it.
import { webOrigin } from "../../../../../packages/protocol/src/web-origin.ts";

/**
 * What the broker said once Continue's step is done: `signedIn` resolves when it went (true: the broker is framed
 * again) or didn't (false), however long the person takes. Only then does `listen` start waiting for the broker's
 * word, for at most `waitMs`.
 */
export async function wordAfterSignIn<W>(signedIn: Promise<boolean>, listen: (said: (word: W) => void) => void, waitMs: number): Promise<W | "closed" | "timeout"> {
  if (!(await signedIn)) return "closed";
  return new Promise((done) => {
    const timer = setTimeout(() => done("timeout"), waitMs);
    listen((word) => {
      clearTimeout(timer);
      done(word);
    });
  });
}

/** How long a page kept for the return from a host's sign-in (runtime/dbat/connect.ts connectHost) stays good. */
export const RETURN_MS = 15 * 60_000;

/**
 * What a trip to a host's sign-in keeps for the return: the page to go back to (none: Accounts, where Add
 * account started), when, and the host (its origin), whose broker the shell frames as soon as it is back, so the
 * browser's OK for it (storage access) is asked then, not when an app first needs the host.
 */
export const returnNote = (path: string | undefined, now = Date.now(), host?: string) =>
  JSON.stringify({ ...(path !== undefined && { path }), at: now, ...(host && { host }) });

/** The host a return note names (an https origin, http on this machine), written within RETURN_MS; else undefined. */
export function hostFrom(raw: string | null, now = Date.now()): string | undefined {
  let note: { host?: unknown; at?: unknown };
  try {
    note = JSON.parse(raw ?? "null") ?? {};
  } catch {
    return undefined;
  }
  const { host, at } = note;
  return typeof at === "number" && now - at >= 0 && now - at < RETURN_MS ? webOrigin(host) : undefined;
}

/**
 * A host's DBAT sign-in (dbat_signin_endpoint), from its /.well-known/openid-configuration, for this shell: undefined when
 * the host has none, names another issuer, or puts it on another origin.
 */
export function dbatSignInUrl(meta: unknown, host: string, clientId: string, redirectUri: string): string | undefined {
  const m = meta as { issuer?: unknown; dbat_signin_endpoint?: unknown } | null;
  if (!m || typeof m !== "object" || m.issuer !== host || typeof m.dbat_signin_endpoint !== "string") return undefined;
  let u: URL;
  try {
    u = new URL(m.dbat_signin_endpoint);
  } catch {
    return undefined;
  }
  if (u.origin !== host || u.username || u.password) return undefined;
  u.searchParams.set("client_id", clientId);
  u.searchParams.set("redirect_uri", redirectUri);
  return u.href;
}

/** The page to go back to, from what connectHost kept: a path here, written within RETURN_MS; else undefined. */
export function returnFrom(raw: string | null, now = Date.now()): string | undefined {
  let note: { path?: unknown; at?: unknown };
  try {
    note = JSON.parse(raw ?? "null") ?? {};
  } catch {
    return undefined;
  }
  const { path, at } = note;
  if (typeof path !== "string" || typeof at !== "number" || !(now - at >= 0 && now - at < RETURN_MS)) return undefined;
  return path.startsWith("/") && !path.startsWith("//") ? path : undefined;
}

/**
 * Resolves when a page that set out for a host's sign-in is still here: shown again from the back/forward cache (the
 * person went Back), or not gone after `waitMs` (the host had no sign-in page to go to). A page that left never sees it.
 */
export function stillHere(win: Pick<EventTarget, "addEventListener" | "removeEventListener">, waitMs: number): Promise<void> {
  return new Promise((done) => {
    const onShow = (e: Event) => {
      if ((e as PageTransitionEvent).persisted) finish();
    };
    const finish = () => {
      clearTimeout(timer);
      win.removeEventListener("pageshow", onShow);
      done();
    };
    const timer = setTimeout(finish, waitMs);
    win.addEventListener("pageshow", onShow);
  });
}
