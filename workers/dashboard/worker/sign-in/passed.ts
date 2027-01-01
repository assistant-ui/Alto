import { cookiePairs } from "../../../cloud/identity/auth/cookies";
import { REFRESH_COOKIE_SECONDS } from "./renewal";

/**
 * The mark of a browser whose sign-in may have the shell: its next page doesn't wait for accounts, the Discord and the
 * broker, up to 3 s (shellFile). It opens nothing. Gone with a sign-in and a sign-out (authRoute), and
 * else kept as long as the sign-in itself: each page has it looked at again (arrived), which renews it or
 * takes it away, and leaves it as it is when accounts can't be reached.
 */
const PASSED_COOKIE = "__Host-alto.passed";
export const passed = (request: Request): boolean => cookiePairs(request.headers.get("cookie")).some(([name]) => name === PASSED_COOKIE);
export const passedCookie = (yes: boolean): string => `${PASSED_COOKIE}=${yes ? 1 : ""}; Path=/; SameSite=Lax; HttpOnly; Secure; Max-Age=${yes ? REFRESH_COOKIE_SECONDS : 0}`;
