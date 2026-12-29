// Who sees the App Store (workers/dashboard/worker.ts storeFile). With open sign-up (ALTO_MEMBERS_ONLY off), everyone
// signed in, and its apps' feeds and builds are for anyone. While Alto is for members only: people signed in with a
// verified @assistant-ui.com email or one the worker's STORE_EXTRA_MEMBERS
// lists, and accounts' staff.
// The catalog and the apps only the store lists answer 401 signed out and 403
// to anyone else; the dashboard hides the store when the catalog does not load
// (src/apps/catalog/catalog.ts). Those apps' builds are public by hash all the same
// (https://bundles.cdn.auiusercontent.com/<did>/<hash>, the cloud's): their feeds list
// them there, so they open by range like the others (AUI-745). The hash is what opens a build, so only members are
// told one: the feed and the catalog list them, and the cloud's newest build of such an app (/api/cloud/bundles/<DID>/latest)
// names its hash to members alone (worker.ts storeOnlyLatest).
import type { Session } from "aui-auth";

/** Where the store was a tab until Dec 24, 2026: the shell goes on to its page (src/main.tsx). */
export const STORE_PAGE = /^\/apps\/store\/?$/;

/** The email domain whose accounts see the App Store. */
const STORE_EMAIL_DOMAIN = "assistant-ui.com";

/**
 * App folders under /apps/ that only the App Store lists: the apps whose feed
 * and bundle are for members, though their DID document is public. Kept by hand,
 * since this file ships in the page and the catalog is for members; the
 * dashboard's build fails when one of them isn't in the catalog, or when the
 * catalog lists an app here whose DID document is on another host and that isn't
 * one of them (scripts/apps/app-icons.ts checkCatalog). Draw is not here: its install
 * links and update feed predate the store, and everyone's installed copies
 * update from them.
 */
export const STORE_ONLY_DIRS = new Set(["riff", "board", "prsummary"]);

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

/** The catalog, the apps it doesn't list yet (scripts/apps/app-icons.ts unpublished), and a store-only app's folder but its DID document. */
export function isStorePath(pathname: string) {
  const p = normalize(pathname);
  if (p === "/apps/catalog.json" || p === "/apps/unpublished.json") return true;
  // An app's DID document is public, as every app's is: the sandbox reads it signed out (a store-only app's new DID).
  if (/^\/apps\/[^/]+\/did\.json$/.test(p)) return false;
  const m = /^\/apps\/([^/]+)(\/|$)/.exec(p);
  return !!m && STORE_ONLY_DIRS.has(m[1]!);
}

/**
 * A member: the access token's email is verified and either at
 * @assistant-ui.com (exactly that domain, not a subdomain or a look-alike) or
 * one that `extraMembers` (comma separated, any case) lists exactly; or
 * accounts' `staff` claim is set. Organization membership doesn't count:
 * outside collaborators can be members.
 */
export function isStoreMember(session: Session, extraMembers = ""): boolean {
  return isMember({ staff: session.staff, email: session.user.email, emailVerified: session.principal.claims.email_verified === true }, extraMembers);
}

/** Someone on the team: a member without the list of extra members, who are guests of the App Store. */
export const isTeam = (session: Session): boolean => isStoreMember(session);

/**
 * Whether accounts vouches for who this is: a confirmed email address, or its staff, who have one. Every member is; with
 * open sign-up it is what lets someone in at all, so nobody is here under an address that isn't theirs.
 */
export const isConfirmed = (who: { staff: boolean; emailVerified: boolean }): boolean => who.staff || who.emailVerified;

/** The same rule from a verified token's claims (the cloud checks a CLI's sign-in with it: workers/cloud/identity/auth/auth.ts). */
export function isMember(who: { staff: boolean; email: string | null | undefined; emailVerified: boolean }, extraMembers = ""): boolean {
  if (who.staff) return true;
  if (!who.emailVerified) return false;
  const email = who.email?.trim().toLowerCase() ?? "";
  const at = email.lastIndexOf("@");
  if (at <= 0) return false;
  return (
    email.slice(at + 1) === STORE_EMAIL_DOMAIN ||
    extraMembers.split(",").some((m) => m.trim().toLowerCase() === email)
  );
}
