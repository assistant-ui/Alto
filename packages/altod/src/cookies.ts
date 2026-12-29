// WebKit keeps no cookie named __Host-… from an http address, this machine's own included, where Chromium and Firefox
// do. So Safari would ask for the password for ever on http://localhost. There, each of this host's cookies is also set
// under a plain name, and read from it. An https host, or a request to any other address, never sees the plain ones.
import { cookieOf } from "./kit.ts";
import { loopback } from "../../protocol/src/web-origin.ts";

const HOST_COOKIE = /^__Host-((?:altod|dbat)_[a-z]+)=/;
const NAMES = ["altod_session", "altod_known", "altod_check", "dbat_session", "dbat_refresh", "dbat_consent"];

/** `handle`, with this host's cookies under plain names too where its `origin` and the request are http on this machine. */
export function withPlainCookies(origin: string, handle: (request: Request) => Response | Promise<Response>) {
  const { protocol, port } = new URL(origin);
  // Cookies don't keep ports apart: the port in the name keeps another host on this machine from replacing them.
  const plain = (name: string) => `${name}_${port || 80}`;
  return async (request: Request): Promise<Response> => {
    if (protocol !== "http:" || !loopback(new URL(request.url).hostname)) return handle(request);
    const sent = request.headers.get("cookie");
    const own = NAMES.flatMap((name) => {
      const value = cookieOf(sent, plain(name));
      return value === undefined ? [] : [`__Host-${name}=${value}`];
    });
    // First, as the first of a name is the one read.
    if (own.length) request.headers.set("cookie", [...own, sent].join("; "));
    const res = await handle(request);
    for (const cookie of res.headers.getSetCookie()) {
      const name = HOST_COOKIE.exec(cookie)?.[1];
      if (!name) continue;
      // Browsers take SameSite=None and Partitioned only with Secure, and WebKit has not always taken Secure from http.
      const rest = cookie.slice(cookie.indexOf("=")).replace(/; (?:Secure|Partitioned)(?=;|$)/g, "").replace("; SameSite=None", "; SameSite=Lax");
      res.headers.append("set-cookie", `${plain(name)}${rest}`);
    }
    return res;
  };
}
