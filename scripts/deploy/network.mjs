/** A deploy's part exits with this when only the network stopped it, so deploy.mjs may run it again (sysexits' EX_TEMPFAIL). */
export const NETWORK_EXIT = 75;

const CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"]);

/** Whether `error`, or what caused it, is a lookup, a connection or a wait for an answer that failed: none came, so none was a refusal. */
export function networkFailed(error) {
  for (let e = error; e; e = e.cause) if (CODES.has(e.code) || e.name === "TimeoutError") return true;
  return false;
}

/** What wrangler says when the network dropped under it. A refusal of what was sent says none of it. */
export const NETWORK_SAID = /A fetch request failed, likely due to a connectivity issue|The request to Cloudflare's API timed out\.|Unable to resolve Cloudflare's API hostname|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/;
