// The owner signed in on the host's own pages (a cookie on its origin), apart from the shells' tokens: what the
// spec's app tokens hang off ("App tokens": the broker cookie is set next to the host's sign-in, and ends with it).
// Approving a shell with the password signs the owner in here too, and so does /login, where dbat_signin_endpoint
// sends someone who isn't.
import { randomBytes } from "node:crypto";
import { b64url, sha256 } from "./dpop.ts";
import { cookieOf } from "./kit.ts";
import type { Store } from "./store.ts";

export const SESSION_COOKIE = "__Host-altod_session";
/** Its name before the Alto rename: a browser signed in then still sends it, read when the new one is absent. */
const OLD_SESSION_COOKIE = "__Host-apposd_session";
const DAY_MS = 24 * 60 * 60_000;
/** A sign-in ends after this long without use (one of these pages, or an app's token). */
const IDLE_MS = 14 * DAY_MS;
/** And this long after it began, however much it's used. Its cookie lasts as long: the stored end decides. */
const MAX_MS = 90 * DAY_MS;

const SQLITE_BUSY = 5;

export type Sessions = ReturnType<typeof createSessions>;

export function createSessions(o: { store: Store; now: () => number }) {
  /** The sign-in `sid`, unless it has ended. One that began more than a day from now was made on a wrong clock: its 90 days would last longer. */
  const lasting = (sid: string) => {
    const row = o.store.session(sid);
    return row && row.expires > o.now() && row.created <= o.now() + DAY_MS ? row : undefined;
  };
  /** Its use moves the end, at most once a day; one that has ended meanwhile stays ended. */
  const used = (sid: string) => {
    const row = lasting(sid);
    if (!row) return;
    const end = Math.min(o.now() + IDLE_MS, row.created + MAX_MS);
    if (end - row.expires < DAY_MS) return;
    try {
      o.store.renewSession(sid, end);
    } catch (e) {
      // Another altod command is writing: the request goes on, and the next one renews.
      if ((e as { errcode?: number }).errcode !== SQLITE_BUSY) throw e;
    }
  };
  /** The sign-in the request's cookie names, while it lasts. */
  const signedIn = async (request: Request): Promise<{ sid: string } | undefined> => {
    const cookies = request.headers.get("cookie");
    const [id, secret, extra] = (cookieOf(cookies, SESSION_COOKIE) ?? cookieOf(cookies, OLD_SESSION_COOKIE) ?? "").split(".");
    if (!id || !secret || extra !== undefined || id.length > 64 || secret.length > 64) return undefined;
    return lasting(id)?.secret === (await sha256(secret)) ? { sid: id } : undefined;
  };
  return {
    signedIn,
    /** The same, for a page the owner opens: that is a use. */
    async current(request: Request): Promise<{ sid: string } | undefined> {
      const s = await signedIn(request);
      if (s) used(s.sid);
      return s;
    },
    live: (sid: string): boolean => lasting(sid) !== undefined,
    used,
    /** A new sign-in and the cookie that carries it, or undefined once `password`, the hash the owner's was checked against, has changed. */
    async open(password: string): Promise<{ sid: string; cookie: string } | undefined> {
      const sid = b64url(randomBytes(16));
      const secret = b64url(randomBytes(32));
      const at = o.now();
      if (!o.store.addSession(password, sid, await sha256(secret), at, at + IDLE_MS)) return undefined;
      return { sid, cookie: `${SESSION_COOKIE}=${sid}.${secret}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${MAX_MS / 1000}` };
    },
    /** Ends a sign-in; the cookie that clears it. */
    end(sid: string): string {
      o.store.endSession(sid);
      return `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
    },
  };
}
