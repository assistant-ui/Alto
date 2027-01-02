// What accounts tells Alto: a webhook, signed with a secret that only the two hold (docs/accounts-events.md in accounts'
// repository). Alto takes one event: a CLI's device login that ended there, on the account page, with Alto's connection or
// by a new password. It ends here as alto logout ends it.
import { fail } from "../../answers";
import { timingSafeEqual } from "../../b64";
import { readRequestCapped } from "../../platform/bodies";
import type { Env } from "../../platform/config";
import { log } from "../../platform/log";
import type { CloudExports } from "../../platform/rpc";

const MAX_BODY = 16 * 1024;
/** How far from now a delivery may be signed: accounts signs each try anew. */
const FRESH_S = 5 * 60;
/** accounts signs with the secret, and for an hour after a new one with the old one too. */
const MAX_SIGNATURES = 4;
const LOGIN_ID = /^dl_[A-Za-z0-9]{22}$/;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether `header` (`t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, a v1 for each secret) signs `body` now. */
async function signed(secret: string, header: string | null, body: Uint8Array): Promise<boolean> {
  const [at, ...signatures] = (header ?? "").split(",", 1 + MAX_SIGNATURES);
  const t = /^t=(\d{1,12})$/.exec(at!)?.[1];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > FRESH_S) return false;
  const utf8 = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new Uint8Array([...utf8.encode(`${t}.`), ...body])));
  const expected = `v1=${[...mac].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  return signatures.some((s) => timingSafeEqual(s, expected));
}

/**
 * A person's device login is over: every token made from it, every event stream and WebSocket it opened in a file
 * (endLogin), and within a minute every event stream from an app's server, which takes no WebSocket from a CLI (AppEntry
 * #whileSignedIn). It never comes back under its name, so a token that a renewal under way still gets is out too: hence the
 * day ahead, after which the note of it goes.
 */
export async function endDeviceLogin(exports: CloudExports, user: string, login: string): Promise<void> {
  const store = exports.DbatStore.getByName(user);
  await store.signedOut(login, Math.ceil(Date.now() / 1000) + 24 * 60 * 60);
  await store.endLogin(login);
}

/**
 * POST /api/cloud/hook/accounts. accounts sends a delivery again until it is answered 2xx, so that is said only once the
 * login is over here. Twice, late or for a login Alto never saw, it does no harm.
 */
export async function accountsEvent(request: Request, env: Env, exports: CloudExports): Promise<Response> {
  const secret = env.ACCOUNTS_EVENTS_SECRET ?? "";
  if (secret.length < 32) return fail("not-found", "No such webhook.", 404);
  if (request.method !== "POST") return fail("method", "POST.", 405);
  const body = await readRequestCapped(request, MAX_BODY);
  if (!body) return fail("too-big", "Events are capped at 16 KB.", 413);
  if (!(await signed(secret, request.headers.get("accounts-signature"), body))) return fail("bad-signature", "This event isn't signed by accounts.", 401);
  const done = new Response(null, { status: 204 });
  try {
    const event = JSON.parse(new TextDecoder().decode(body)) as { type?: unknown; data?: { device_login?: { id?: unknown; user_id?: unknown; client_id?: unknown } } };
    if (event.type !== "device_login.ended") return done;
    const { id, user_id, client_id } = event.data?.device_login ?? {};
    // Another product's sign-in.
    if (typeof client_id === "string" && !env.AUI_AUDIENCE.split(/\s+/).includes(client_id)) return done;
    if (typeof client_id !== "string" || typeof id !== "string" || !LOGIN_ID.test(id) || typeof user_id !== "string" || !USER_ID.test(user_id)) {
      log("accounts-event-error", { message: "accounts says that a sign-in ended in a form Alto doesn't know: sign-ins ended there go on here until their tokens run out" });
      return done;
    }
    await endDeviceLogin(exports, user_id, id);
    log("accounts-sign-out", {});
    return done;
  } catch (e) {
    // A syntax error quotes what it read, which is nobody's business here.
    log("accounts-event-error", { message: e instanceof SyntaxError ? "not JSON" : e instanceof Error ? e.message : String(e) });
    return fail("cloud-error", "Send it again.", 500);
  }
}
