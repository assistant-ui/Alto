// `next/headers` for route handlers built for Alto: headers() and cookies()
// read the request being answered (request.ts). Alto gives an app's server no
// Cookie header and keeps no cookie it sets, so cookies() starts empty, and
// what a handler sets there lasts for that request (the build says so).
import { Cookies, current, takeTurns } from "./request.ts";

takeTurns();

/** The request's headers. A copy: changing it changes nothing else. */
export async function headers(): Promise<Headers> {
  const now = current("headers");
  return (now.headers ??= new Headers(now.request.headers));
}

export async function cookies(): Promise<Cookies> {
  const now = current("cookies");
  return (now.cookies ??= new Cookies(now.request.headers.get("cookie")));
}

/** Draft Mode shows a page as a server renders it now. Alto serves pages as they were built, so it is never on. */
export async function draftMode() {
  return {
    isEnabled: false,
    enable(): never {
      throw new Error("Draft Mode can't be turned on in Alto: a page is served as it was built.");
    },
    disable(): void {},
  };
}
