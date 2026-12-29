// An app's own calls to its backend on this host (/api/cloud/app/*), with its DBAT token (workers/dashboard/dbat.ts
// hands it out, workers/cloud/app-entry.ts checks it), straight from the app's origin, so they never pass through the
// shell: the spec's "apps reach their backend with their own token". The shell's own relay of an app's handle (same
// origin, its app token) is unchanged.
//
// This file only lets such a request across origins: CORS for an origin on one of the web shims apps run on, and only
// when its bearer is a DBAT token. Whether the token is good, for that app, and from the origin it was handed to, is
// the cloud's to say. Cookies never come along (no Access-Control-Allow-Credentials), and the app reads only its
// backend's own headers, never the platform's (x-alto-*), but for those its page's client reads (KEPT).
import { DBAT_TOKEN_TYPE } from "../cloud/identity/auth/dbat-record";
import { bearerOf } from "../cloud/routing";
import { peekTokenType } from "../cloud/identity/auth/token";
import { SERVER_REDIRECT_HEADER, isPlatformHeader } from "../../packages/protocol/src/cloud-headers";

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
/** Header names a preflight may ask for: tokens, comma separated. */
const ASKED = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+(?:\s*,\s*[A-Za-z0-9!#$%&'*+.^_`|~-]+)*$/;

/** Whether `origin` is an app's origin on one of the web shims (`{key}` templates, as ALTO_SANDBOXES lists them). */
export function onSandbox(origin: string, templates: readonly string[]): boolean {
  return templates.some((t) => {
    const i = t.indexOf("{key}");
    if (i < 0) return false;
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`^${esc(t.slice(0, i))}[a-z0-9]{1,63}${esc(t.slice(i + 5))}$`).test(origin);
  });
}

/** The app origin a cross-origin request to /api/cloud/app/* comes from with a DBAT bearer, or undefined. */
export function directAppOrigin(request: Request, templates: readonly string[]): string | undefined {
  const origin = request.headers.get("origin");
  if (!origin || origin === new URL(request.url).origin || !onSandbox(origin, templates)) return undefined;
  const token = bearerOf(request);
  return token && peekTokenType(token) === DBAT_TOKEN_TYPE ? origin : undefined;
}

/** A CORS preflight for an app's own call to /api/cloud/app/*: allowed for an app origin, else refused. */
export function appPreflight(request: Request, templates: readonly string[]): Response {
  const origin = request.headers.get("origin");
  const method = (request.headers.get("access-control-request-method") ?? "").toUpperCase();
  const asked = (request.headers.get("access-control-request-headers") ?? "").trim();
  if (!origin || !onSandbox(origin, templates) || !METHODS.has(method) || (asked && !ASKED.test(asked))) {
    return new Response(null, { status: 403, headers: { "cache-control": "no-store", vary: "Origin" } });
  }
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": method,
      ...(asked ? { "access-control-allow-headers": asked } : {}),
      "access-control-max-age": "600",
      vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
      "cache-control": "no-store",
    },
  });
}

/** The backend's answer to an app's own call, readable by that app's origin: its own headers, none of the platform's. */
/**
 * The platform's headers an answer keeps for the app's page to hand the shell (@alto-os/sdk ownCall), which shows
 * them to the person: the role the answer says, and an AI call the host refused (the shell checks that with the
 * cloud). The page's client hides them from the app's own code.
 */
const FOR_THE_SHELL = new Set(["x-alto-role", "x-alto-ai-refused", "x-alto-ai-since"]);
/** And for the client itself: the redirect of the app's server, which it asked for (cloud-headers.ts). */
const KEPT = new Set([...FOR_THE_SHELL, SERVER_REDIRECT_HEADER]);

export function withAppCors(res: Response, origin: string): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  const h = out.headers;
  for (const k of [...h.keys()]) if (isPlatformHeader(k) && !KEPT.has(k.toLowerCase())) h.delete(k);
  const exposed = [...h.keys()].filter((k) => k.toLowerCase() !== "set-cookie");
  h.set("access-control-allow-origin", origin);
  if (exposed.length) h.set("access-control-expose-headers", exposed.join(", "));
  h.append("vary", "Origin");
  return out;
}
