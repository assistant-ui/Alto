// Whether a request's sign-in is known (workers/dashboard/worker.ts, for DBAT's brokers: dbat.ts). Only a definite
// answer may end a broker's sign-in, and a sign-in that merely couldn't be renewed now isn't one.

/**
 * Whether the request has no web session, but not for certain: it carries the sign-in's token cookies, accounts
 * didn't refuse them, and they resolved to nothing (the access token didn't verify or was due, and the renewal
 * couldn't run: accounts unreachable, say). Definite, and not unsure: a session; accounts refusing the refresh token;
 * no token cookies; or tokens that resolve to someone with no web session (a CLI's device login put in the cookie),
 * which never becomes one.
 */
export function signInUnsure(r: { session: unknown; refused: boolean; resolvedWithoutWebSession: boolean; hasTokenCookie: boolean }): boolean {
  return !r.session && !r.refused && !r.resolvedWithoutWebSession && r.hasTokenCookie;
}
