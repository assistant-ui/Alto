// Where an app's sign-in may send the tab (sandbox.ts, alto:sign-in-redirect): the start of host-owned sign-in.
import { fileHost } from "../../../../../packages/sdk/src/dbat.ts";

/**
 * A shell origin whose cloud signs apps in at another of its origins: alto-os.com's cloud is the workers.dev one's, and
 * its /dbcr/<DID>/callback is the redirect URI app owners registered with providers (workers/cloud/runtime/runner/app-runner.ts), so a
 * cloud file's sign-in starts there too (its flow cookie is that host's) and comes back here.
 */
const SIGN_IN_HOME: Record<string, string> = { "https://alto-os.com": "https://appos.assistant-ui.workers.dev" };

/**
 * The start of a sign-in for a file of the app `dids` names (the DID it runs as, and those it had: a host keeps an app's
 * files, and what its owner registered with a provider, under the DID they were made under) by the host that holds it, the only place an app's sign-in may send
 * the tab (DBCR is host-only: no relay, no other origin): /dbcr/<DID>/start?flow=… on the origin of the file's own host
 * (fileHost, from the file's id, never from the app: the shell's own, `shell`, for a cloud file, one on this device, or
 * none), or SIGN_IN_HOME's. That host's /dbcr/<DID>/callback is where the provider's code comes back.
 */
export function hostSignIn(raw: unknown, dids: readonly string[], actor: string | undefined, shell: string): URL | undefined {
  const url = typeof raw === "string" && raw.length <= 8192 ? URL.parse(raw) : null;
  if (!url || url.username || url.password) return undefined;
  const host = fileHost(actor, shell);
  if (url.origin !== host && !(host === shell && url.origin === SIGN_IN_HOME[shell])) return undefined;
  if (!dids.some((did) => url.pathname === `/dbcr/${did}/start`) || url.hash || [...url.searchParams.keys()].join() !== "flow") return undefined;
  return url;
}
