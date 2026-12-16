// The owner signed in on the host's own pages (a cookie on its origin), apart from the shells' tokens: what the
// spec's app tokens hang off ("App tokens": the broker cookie is set next to the host's sign-in, and ends with it).
// Approving a shell with the password signs the owner in here too, and so does /login, where dbat_signin_endpoint
// sends someone who isn't.
import { randomBytes } from "node:crypto";
import { b64url, sha256 } from "./dpop.ts";
import type { Store } from "./store.ts";

export const SESSION_COOKIE = "__Host-apposd_session";
const SESSION_MS = 30 * 24 * 60 * 60_000;

export function cookieOf(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export type Sessions = ReturnType<typeof createSessions>;

export function createSessions(o: { store: Store; now: () => number }) {
  return {
    /** The sign-in the request's cookie names, while it lasts. */
    async current(request: Request): Promise<{ sid: string } | undefined> {
      const [id, secret, extra] = (cookieOf(request, SESSION_COOKIE) ?? "").split(".");
      if (!id || !secret || extra !== undefined || id.length > 64 || secret.length > 64) return undefined;
      const row = o.store.session(id);
      if (!row || row.expires <= o.now() || row.secret !== (await sha256(secret))) return undefined;
      return { sid: id };
    },
    live(sid: string): boolean {
      const row = o.store.session(sid);
      return row !== undefined && row.expires > o.now();
    },
    /** A new sign-in, and the cookie that carries it. */
    async open(): Promise<{ sid: string; cookie: string }> {
      const sid = b64url(randomBytes(16));
      const secret = b64url(randomBytes(32));
      const at = o.now();
      o.store.addSession(sid, await sha256(secret), at, at + SESSION_MS);
      return { sid, cookie: `${SESSION_COOKIE}=${sid}.${secret}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}` };
    },
    /** Ends a sign-in; the cookie that clears it. */
    end(sid: string): string {
      o.store.endSession(sid);
      return `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
    },
  };
}
