// The browser opens an app by itself from its own copy of the page (sw.js keptOwnPage). After a sign-in or a sign-out the next
// one comes from the server, which looks at who it is for and sets the token broker's cookie with it (worker.ts miniPage).
import { signIn } from "../account/sign-in/sign-in";

/** sw.js GIVEN. */
const GIVEN = "alto-own-pages";
export const askServerNext = (): void => void globalThis.caches?.delete(GIVEN).catch(() => {});

export function signInHere(): void {
  askServerNext();
  signIn();
}
