import { isStoreMember } from "../store";
import { membersOnly, refusal } from "../members-only";
import { BUNDLE_BY_HASH, BUNDLE_FILES, bundleUrl } from "../../../packages/protocol/src/bundle-url";
import { DESKTOP_APP, PERSON_HEADER, GUEST_HEADER, UNSHARED_APPS } from "../../../packages/protocol/src/cloud-headers";
import { cutAnswer, isRestart } from "../../cloud/runtime/runner/runner-reset";
import { BEARER_PROTOCOL } from "../../cloud/routing";
import { batchFiles, HttpRangeSource, readHead } from "../../../packages/app-bundle/src/swbn/range";
import { hex } from "../../../packages/app-bundle/src/swbn/digest";
import { guestAnswer, guestIn, takesGuest } from "../guest";
import { discordRefusal } from "./sign-in/discord-gate";
import type { Env, Ctx } from "./env";
import { sessionOf } from "./sign-in/session";
import { cloudMade, forwardTo, isWrite, pickHeaders, SOCKET_HEADERS, setClientIp, isPageLoad, type Forward } from "./request";
import { unread, withCookies } from "./answers";
import { storeOnlyLatest } from "./store/store-files";
import { toBundle } from "./store/app-files";
import { noteRefusedSignIn } from "./sign-in/gates";

/**
 * Files of a build, in one compressed response (AUI-913, BatchRead): what a sandbox lacks of a new build. Read
 * by range from the build's public copy and checked against its signed list; text/plain, so the zone compresses it.
 * Immutable: a build's files never change. Kept in the edge cache by URL.
 */
async function buildFiles(request: Request, did: string, hash: string, ctx: Ctx): Promise<Response> {
  const cors = { "Access-Control-Allow-Origin": "*" };
  const at = new URL(request.url).searchParams.get("at") ?? "";
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(request.url);
  const hit = request.method === "GET" ? await cache?.match(key).catch(() => undefined) : undefined;
  if (hit) return hit;
  const source = new HttpRangeSource(bundleUrl(did, hash));
  let body: Uint8Array | undefined;
  try {
    const head = await readHead(source);
    if (hex(head.list.hash) !== hash) return Response.json({ error: "not-found" }, { status: 404, headers: cors });
    body = await batchFiles(source, head, at);
  } catch (e) {
    const gone = (e as { code?: string }).code === "gone";
    return Response.json({ error: gone ? "not-found" : "read-failed" }, { status: gone ? 404 : 502, headers: cors });
  } finally {
    source.stop();
  }
  if (!body) return Response.json({ error: "bad-files" }, { status: 400, headers: cors });
  const res = new Response(body as BodyInit, {
    headers: {
      ...cors,
      "Content-Type": "text/plain; charset=x-user-defined",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
  if (cache) ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return request.method === "HEAD" ? new Response(null, res) : res;
}

/**
 * A request to the cloud's AppEntry. A call a deploy or Cloudflare cut off (isRestart)
 * gets the 503 the cloud answers for one; anything else throws as it came.
 */
export async function toCloudApp(app: NonNullable<Env["CLOUD_APP"]>, url: URL | string, forward: Forward): Promise<Response> {
  try {
    return await forwardTo(app, url, forward);
  } catch (e) {
    if (!isRestart(e)) throw e;
    const method = forward.method ?? "GET";
    console.log(JSON.stringify({ src: "alto", event: "cloud-app-cut", method }));
    return cloudMade(cutAnswer(method));
  }
}

/**
 * /api/cloud/app/* to the cloud's AppEntry: what apps send through their
 * backend handle, relayed by this page with the app's token. Only this
 * origin's own page may send them, and cookies never go along: the app
 * token is the only credential. An app's own call with its DBAT token comes
 * from the app's origin instead, and the cloud checks the
 * token was handed to that origin.
 */
export async function appBackend(request: Request, env: Env, direct: string | undefined): Promise<Response> {
  if (!env.CLOUD_APP) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!direct && ((origin !== null && origin !== url.origin) || (site !== null && site !== "same-origin"))) {
    return Response.json(
      { error: "wrong-origin", message: "Only the Alto shell, or an app with its own token, reaches app backends." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  setClientIp(headers, request);
  headers.delete(GUEST_HEADER);
  // A socket's token goes on as a request's does, in Authorization: a browser can only send it as a subprotocol.
  const protocols = (headers.get("sec-websocket-protocol") ?? "").split(",").map((p) => p.trim());
  const bearer = protocols.find((p) => p.startsWith(BEARER_PROTOCOL));
  if (bearer) {
    if (!headers.has("authorization")) headers.set("authorization", `Bearer ${bearer.slice(BEARER_PROTOCOL.length)}`);
    const kept = protocols.filter((p) => !p.startsWith(BEARER_PROTOCOL));
    if (kept.length) headers.set("sec-websocket-protocol", kept.join(", "));
    else headers.delete("sec-websocket-protocol");
  }
  const target = new URL(url.pathname.slice("/api/cloud/app".length) + url.search, "https://alto-cloud.internal");
  return toCloudApp(env.CLOUD_APP, target, { method: request.method, headers, body: isWrite(request) ? request.body : undefined });
}

/** /api/cloud/* to the cloud, as the signed-in person (or anonymously). */
export async function cloud(request: Request, env: Env, ctx: Ctx, extra: Record<string, string> = {}): Promise<Response> {
  if (!env.CLOUD) return Response.json({ error: "no-cloud" }, { status: 404 });
  const url = new URL(request.url);
  // A build's files, as a sandbox asks for those it lacks: public, no session or cookies.
  const files = (request.method === "GET" || request.method === "HEAD") && BUNDLE_FILES.exec(url.pathname);
  if (files) {
    let did: string;
    try {
      did = decodeURIComponent(files[1]!);
    } catch {
      return Response.json({ error: "bad-did" }, { status: 400 });
    }
    return buildFiles(request, did, files[2]!, ctx);
  }
  // A build by hash: public, no session or cookies, served from the bucket.
  const byHash = (request.method === "GET" || request.method === "HEAD") && BUNDLE_BY_HASH.exec(url.pathname);
  if (byHash) {
    try {
      return toBundle(decodeURIComponent(byHash[1]!), byHash[2]!, true);
    } catch {
      return Response.json({ error: "bad-did" }, { status: 400 });
    }
  }
  const write = isWrite(request);
  // A WebSocket (the shell's watch of an Agentbase host, GET /agents/hosts/<id>/watch): its handshake passes on.
  const upgrade = request.headers.get("upgrade")?.toLowerCase() === "websocket";
  // Writes and sockets from other origins never act as the person.
  if ((write || upgrade) && request.headers.get("origin") !== url.origin) {
    return Response.json({ error: "cross-origin" }, { status: 403 });
  }
  // What it answers goes by the visitor's address: for Alto's own page alone, which a browser says it comes from.
  const site = request.headers.get("sec-fetch-site");
  if (url.pathname === "/api/cloud/guest/room" && site && site !== "same-origin") return Response.json({ error: "cross-site" }, { status: 403 });
  const { session, setCookies, unread: unknown } = await sessionOf(request, env, ctx);
  // Bundles stay public (share links, hosts and publish scripts read them), but for the hash of a store-only app's newest build.
  // So do apps' DID moves: every device follows them, signed in or not;
  // and the Alto Recovery Log, which anyone may read and check.
  // Reading them, that is: a person's upload of one takes their sign-in, and so the gates.
  const open = (url.pathname.startsWith("/api/cloud/bundles/") && !write) || url.pathname === "/api/cloud/did-moves" || /^\/api\/cloud\/recovery-log(\/|$)/.test(url.pathname);
  if (unknown && !open) return withCookies(unread(), setCookies);
  const no = membersOnly(env) && !open ? refusal(request, session, env.STORE_EXTRA_MEMBERS, false) : null;
  if (no) {
    if (session) noteRefusedSignIn(request, session, env, ctx);
    return withCookies(no, setCookies);
  }
  // The Discord gate: a dbcr page load gets its page, any other call its 403.
  const gate = open ? null : await discordRefusal(request, session, env, env.CLOUD, isPageLoad(request));
  if (gate) {
    // Their drafts wait for them on the other side of the gate.
    const waits = url.pathname === "/api/cloud/guest/claim" ? guestIn(request) : undefined;
    if (waits) ctx.waitUntil(Promise.resolve(env.CLOUD.guestSeen?.(waits)).catch(() => {}));
    return withCookies(gate, setCookies);
  }
  const headers = pickHeaders(request, ["content-type", "content-length", DESKTOP_APP, PERSON_HEADER, ...(upgrade ? SOCKET_HEADERS : [])]);
  const unshared = url.pathname === "/api/cloud/actors/people" && request.headers.get(UNSHARED_APPS);
  if (unshared) headers.set(UNSHARED_APPS, unshared);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  if (session) headers.set("Authorization", `Bearer ${session.accessToken}`);
  // Someone without an account, by their cookie, never by what the page sent. A token is the account's once there is one.
  if (takesGuest(url.pathname)) {
    const guest = guestIn(request);
    if (guest && !(session && url.pathname === "/api/cloud/token")) headers.set(GUEST_HEADER, guest);
    setClientIp(headers, request);
  }
  // Made before the wait (forwardTo): a request this Worker can't make is its own fault, not a cloud that didn't answer.
  const sent = forwardTo(env.CLOUD, url, { method: request.method, headers, body: write ? request.body : undefined });
  let res: Response;
  try {
    res = await sent;
  } catch (e) {
    // The cloud worker threw: say so as JSON the shell can read, never a bare 500, and to a write that it may be done.
    const message = e instanceof Error ? e.message : String(e);
    // The page closed or went elsewhere while its request was on its way: nobody waits for the answer, and nothing failed here.
    if (!request.signal.aborted && !message.includes("because client disconnected")) console.error("cloud", url.pathname, message);
    res = cloudMade(cutAnswer(request.method));
  }
  if (res.ok && membersOnly(env) && storeOnlyLatest(url.pathname) && !(session && isStoreMember(session, env.STORE_EXTRA_MEMBERS))) {
    const { version, build, did } = (await res.json()) as { version: string; build?: number; did: string };
    res = Response.json({ version, build, did }, { headers: { "Cache-Control": "no-store" } });
  }
  return withCookies(guestAnswer(res, url.pathname === "/api/cloud/guest/claim" && res.status === 409), setCookies);
}
