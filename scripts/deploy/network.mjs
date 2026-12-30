/** A deploy's part exits with this when only the network stopped it, so deploy.mjs may run it again (sysexits' EX_TEMPFAIL). */
export const NETWORK_EXIT = 75;

const CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"]);

/** Whether `error`, or what caused it, is a lookup or connection that failed: no answer came, so none was a refusal. */
export function networkFailed(error) {
  for (let e = error; e; e = e.cause) if (CODES.has(e.code)) return true;
  return false;
}
