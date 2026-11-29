// Who sees the App Store (dashboard/worker.ts): people signed in with an
// assistant-ui account, an @assistant-ui.com email (or accounts' staff flag),
// and the few others whose verified email the worker's STORE_EXTRA_MEMBERS
// lists.
// The catalog and the apps only the store lists answer 401 signed out and 403
// to anyone else; the dashboard hides the store when the catalog does not load
// (src/lib/catalog.ts).
import type { Session } from "aui-auth";

/** The email domain whose accounts see the App Store. */
export const STORE_EMAIL_DOMAIN = "assistant-ui.com";

/**
 * App folders under /apps/ that only the App Store lists. Docs and Draw are
 * not here: their install links and update feeds predate the store, and
 * everyone's installed copies update from them.
 */
export const STORE_ONLY_DIRS = new Set(["riff", "indexical", "board"]);

/** The path as the static assets would resolve it: decoded, no repeated slashes, any case. */
export function normalize(pathname: string) {
  let p = pathname;
  try {
    p = decodeURIComponent(p);
  } catch {
    /* left encoded */
  }
  return p.replace(/[\\/]+/g, "/").toLowerCase();
}

/** The catalog, and everything in a store-only app's folder. */
export function isStorePath(pathname: string) {
  const p = normalize(pathname);
  if (p === "/apps/catalog.json") return true;
  const m = /^\/apps\/([^/]+)(\/|$)/.exec(p);
  return !!m && STORE_ONLY_DIRS.has(m[1]!);
}

/**
 * An assistant-ui account: the access token's email is at @assistant-ui.com
 * (exactly that domain, not a subdomain or a look-alike), or accounts' `staff`
 * claim is set. Organization membership doesn't count: outside collaborators
 * can be members.
 *
 * Or the token's email is verified and on `extraMembers`, comma separated, any
 * case: the worker's STORE_EXTRA_MEMBERS secret, so these addresses stay out
 * of the repo.
 */
export function isStoreMember(session: Session, extraMembers = ""): boolean {
  if (session.staff) return true;
  const email = session.user.email?.trim().toLowerCase() ?? "";
  const at = email.lastIndexOf("@");
  if (at <= 0) return false;
  if (email.slice(at + 1) === STORE_EMAIL_DOMAIN) return true;
  return (
    session.principal.claims.email_verified === true &&
    extraMembers.split(",").some((m) => m.trim().toLowerCase() === email)
  );
}
