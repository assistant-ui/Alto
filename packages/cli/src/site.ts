/**
 * The Alto site this CLI talks to when a command names no host, in one place: https://alto-os.com. The CLI's sign-ins
 * are kept per host, and until 0.1.6 this default was the site's older address, which serves the same site: a
 * machine signed in there alone goes on with that sign-in (signedInSite), so nobody signs in again.
 */
import { readdirSync } from "node:fs";
import { dirname } from "node:path";
import { defaultCredentialsFile } from "aui-auth/cli";

export const DEFAULT_SITE = "https://alto-os.com";
/** The same site's address before the Alto rename. It keeps working, and is the issuer of the site's own OAuth. */
export const OLD_SITE = "https://appos.assistant-ui.workers.dev";

/** The Alto site, for what needs no sign-in (updates): ALTO_SITE (another, such as a site on this machine), else Alto's own. */
export const siteOf = () => (process.env.ALTO_SITE || DEFAULT_SITE).replace(/\/+$/, "");

/** Alto's own site for this machine's sign-in, whatever ALTO_SITE says: the older address while only that is signed in. */
export const ownSite = () => (!signedIn(DEFAULT_SITE) && signedIn(OLD_SITE) ? OLD_SITE : DEFAULT_SITE);

/** The Alto site, for a command that uses this machine's sign-in: ALTO_SITE, else ownSite. */
export const signedInSite = () => (process.env.ALTO_SITE ? siteOf() : ownSite());

/** Whether a sign-in with `host` is kept here, whichever CLI made it and whoever its issuer is (aui-auth/cli's "<issuer> <host>.json"). */
function signedIn(host: string): boolean {
  try {
    return readdirSync(dirname(defaultCredentialsFile(host, host))).some((name) => name.endsWith(`${encodeURIComponent(` ${host}`)}.json`));
  } catch {
    return false;
  }
}
