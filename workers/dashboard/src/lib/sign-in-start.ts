// Where an app's sign-in may send the tab (sandbox.ts, appos:sign-in-redirect): the start of host-owned sign-in.
import { fileHost } from "../../../../packages/appos-client/src/dbat.ts";

/**
 * The start of a sign-in for the app `did`'s file by the host that holds it, the only place an app's sign-in may send
 * the tab (DBCR is host-only: no relay, no other origin): /dbcr/<DID>/start?flow=… on the origin of the file's own host
 * (fileHost, from the file's id, never from the app: the shell's own, `shell`, for a cloud file, one on this device, or
 * none). That host's /dbcr/<DID>/callback is where the provider's code comes back.
 */
export function hostSignIn(raw: unknown, did: string, actor: string | undefined, shell: string): URL | undefined {
  const url = typeof raw === "string" && raw.length <= 8192 ? URL.parse(raw) : null;
  if (!url || url.username || url.password) return undefined;
  if (url.origin !== fileHost(actor, shell)) return undefined;
  if (url.pathname !== `/dbcr/${did}/start` || url.hash || [...url.searchParams.keys()].join() !== "flow") return undefined;
  return url;
}
