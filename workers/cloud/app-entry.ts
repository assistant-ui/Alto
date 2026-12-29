// AppEntry: the Worker entrypoint for an app's own origin and a file's address: who calls, and the way to its
// LiveWorker (AppRunner). Moved out of worker.ts as it was.
import { appRunner, appStore, keptDid, movesRead, storageDid, type StorageDid } from "./identity/did/did-alias";
import { randomId } from "./b64";
import { NOT_OFFERED, isOffered } from "./apps/store/offers";
import { BUNDLE_HASH } from "../../packages/app-bundle/src/swbn/integrity";
import { ipBucket } from "../dashboard/src/files/livefile/protocol";
import { WorkerEntrypoint } from "cloudflare:workers";
import { labelForId, parseDid } from "../../packages/app-bundle/src/swbn/identity";
import { shellOnlyCall } from "../../packages/protocol/src/shell-calls";
import { DBAT_TOKEN_TYPE, dbatVerifyingKey, verifyDbatToken } from "./identity/auth/dbat";
import { type Deployed } from "./apps/deployment/deploy";
import { sha256Hex } from "../../packages/app-bundle/src/swbn/digest";
import { AI_REFUSED_HEADER, AI_SINCE_HEADER, CLIENT_IP_HEADER, DEVICE_HEADER, ROLE_CAP_PARAM, SERVER_REDIRECT_HEADER, SHELL_CALL_HEADER, roleCapOf } from "../../packages/protocol/src/cloud-headers";
import { isDisplayVersion, parseBuild } from "../../packages/app-bundle/src/swbn/release";
import { hostsText } from "../../packages/app-bundle/src/swbn/network";
import { APP_PROTOCOL, API_PREFIX, BEARER_PROTOCOL, DPOP_PROTOCOL, OriginError, bearerOf, checkShell, parseTarget, proofOf, type InstanceTarget } from "./routing";
import { proofKey } from "./identity/auth/auth";
import { liveWorkerId, parseLiveWorkerId, type Role } from "../../packages/protocol/src/live-workers";
import { parseResource, parseResourcePath, resourceMetadataUrl, sha256B64, underResource } from "./identity/oauth/oauth";
import { COMPATIBILITY_DATE, configVersion, serverModules } from "./runtime";
import { isOldObject, toRunner } from "./runtime/runner/runner-reset";
import { leaving, readRequestCapped } from "./platform/bodies";
import { ALTO_GATEWAY_KEY } from "./ai/gateway";
import { ROOT, baseName, fileAt } from "./files/drive/tree";
import { parseGitAddress } from "../dashboard/src/lib/address";
import { SIG_PARAM, canonicalPath, checkSig, sealAnswer, signedAnswer } from "./identity/auth/signed-url";
import { withoutCookies } from "./identity/auth/cookies";
import { FILE_TOKEN_TYPE, TOKEN_ISSUER, TokenError, carriesPlatformToken, peekTokenType, verifyFileToken, verifyAppToken } from "./identity/auth/token";
import { NO_STORE, fail, json } from "./answers";
import type { AppPerson } from "./identity/accounts/people";
import type { AppStore } from "./apps/store/app-store";
import type { KeysRefusal } from "./apps/store/app-builds";
import { sessionOfPath, sessionPath, sessionTokenFits } from "./agents/sessions/protocol";
import type { Drive } from "./files/drive/owner";
import { AGENT_REFUSED } from "./names";
import { GUEST_NO_MS, askAgainAt, guestMay, isGuest, nextDay } from "./files/guests/guest-id";
import { DAY_OVER } from "../../packages/protocol/src/guest-calls";
import { guestApp } from "./files/guests/guest";
import { readableRedirect } from "./runtime/network/server-redirect";
import { type Call, appHeaders, safeDecode, signedOut, withoutParams, withoutPlatformHeaders } from "./runtime/requests";
import { type Env, LIMITS, shellOrigins } from "./platform/config";
import { log } from "./platform/log";
import { platformKeys, urlKey } from "./identity/keys";

/**
 * A file's address, refused (AppEntry #atAddress): the one answer for an address that names nothing and for every
 * refusal of one that does, so nobody learns a file is there. Its challenge names the resource's metadata (RFC 9728),
 * from the path alone: Alto's OAuth server for an agent. At git's routes the resource is the
 * repository (…/<name>.git), and a Basic challenge follows, so git asks for a password: an Alto token, or one from
 * the file's app for a file its owner opened to the web. `invalid` says a token came and wasn't good here.
 */
function nothingAtAddress(origin: string, pathname: string, invalid = false): Response {
  const git = parseGitAddress(pathname);
  const resource = git ? pathname.slice(0, -git.route.length) : pathname;
  const headers = new Headers({ "Content-Type": git ? "text/plain; charset=utf-8" : "application/json", ...NO_STORE });
  headers.append("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(`${origin}${resource}`)}"${invalid ? ', error="invalid_token"' : ""}`);
  if (git) headers.append("WWW-Authenticate", 'Basic realm="Alto", charset="UTF-8"');
  const body = git
    ? "Nothing here, or not for you. Git asks for a password: give it an Alto token for this repository, or an access token from the file's app.\n"
    : JSON.stringify({ error: invalid ? "invalid_token" : "signed-out", message: "Nothing here, or not for you. Sign in through Alto (the resource metadata in WWW-Authenticate) for a token for this address." });
  return new Response(body, { status: 401, headers });
}

/** Requests at an address whose body AppEntry streamed on to a runner, which reads it (workers/cloud/platform/bodies.ts). */
const streamedOn = new WeakSet<Request>();

/** x-alto-client-version: the display version, percent-encoded by the shell (dot-numbers pass unchanged). */
function clientVersion(raw: string): string | undefined {
  let v: string;
  try {
    v = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  return isDisplayVersion(v) ? v : undefined;
}

/** x-alto-client-build: a positive integer in decimal. */
function clientBuild(raw: string): number | undefined {
  return /^[1-9][0-9]{0,9}$/.test(raw) ? parseBuild(Number(raw)) : undefined;
}

/**
 * What an Authorization header carries at a file's address. Only one well-formed credential counts as a sign-in: an
 * Alto file token as `Bearer <token>` or as git's Basic password or user (`alto git-credential`). Any other bearer is
 * "refused", and so is anything that carries one of Alto's tokens or an accounts one, however it is written
 * (another scheme, a tab, two headers joined, `Bearer <token>` as a Basic password, base64url: token.ts jwtsIn),
 * since the rest (undefined: an app's own Basic login, Forge's git tokens) reaches an app its owner opened to
 * the web as it came. `issuers`: whose JWTs are the platform's (isPlatformJwt).
 */
function credentialOf(auth: string | null, issuers: ReadonlySet<string>): { kind: "alto"; token: string } | { kind: "refused" } | undefined {
  if (auth === null) return undefined;
  const one = /^([A-Za-z]+) ([^\s,]+)$/.exec(auth);
  const scheme = one?.[1]!.toLowerCase();
  const signIn = (token: string) => (peekTokenType(token) === FILE_TOKEN_TYPE ? ({ kind: "alto", token } as const) : undefined);
  if (one && scheme === "bearer") {
    const value = one[2]!;
    const known = signIn(value);
    if (known) return known;
  } else if (one && scheme === "basic") {
    let decoded: string | undefined;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(one[2]!), (c) => c.charCodeAt(0)));
    } catch {
      decoded = undefined;
    }
    const colon = decoded?.indexOf(":") ?? -1;
    if (decoded !== undefined && colon >= 0) {
      const [user, password] = [decoded.slice(0, colon), decoded.slice(colon + 1)];
      // The token is one of the two, whole; the other carries none of Alto's.
      for (const [token, rest] of [
        [password, user],
        [user, password],
      ]) {
        const known = signIn(token!);
        if (known && !carriesPlatformToken(rest!, issuers)) return known;
      }
    }
  }
  // A platform token here, or any other bearer, is never an app's: the open web's sign-in is git's Basic.
  if (carriesPlatformToken(auth, issuers) || /^\s*bearer\b/i.test(auth)) return { kind: "refused" };
  return undefined;
}

/**
 * Whether anything else a request at an address carries, which app code would see (its query, its headers but
 * Authorization, which credentialOf reads), holds one of Alto's tokens or an accounts one.
 */
function carriesPlatformElsewhere(request: Request, url: URL, issuers: ReadonlySet<string>): boolean {
  if (url.search && carriesPlatformToken(safeDecode(url.search), issuers)) return true;
  for (const [k, v] of url.searchParams) if (carriesPlatformToken(`${k} ${v}`, issuers)) return true;
  for (const [k, v] of request.headers) if (k.toLowerCase() !== "authorization" && carriesPlatformToken(v, issuers)) return true;
  return false;
}

/** Whose JWTs are the platform's (isPlatformJwt): app tokens' issuer, this deployment's origins, and accounts. */
function platformIssuers(env: Env): ReadonlySet<string> {
  return new Set([TOKEN_ISSUER, ...shellOrigins(env), ...(env.AUI_ISSUER ? [env.AUI_ISSUER] : [])].map((i) => i.replace(/\/+$/, "")));
}

/** Headers from the frame that reach app code: appHeaders, without the token's proof or the subprotocols that carry either. */
function forwardedHeaders(request: Request): Headers {
  const headers = appHeaders(request.headers);
  headers.delete("dpop");
  const protocol = headers.get("sec-websocket-protocol");
  if (protocol !== null) {
    const kept = protocol.split(",").map((s) => s.trim()).filter((p) => !p.startsWith(BEARER_PROTOCOL) && !p.startsWith(DPOP_PROTOCOL));
    if (kept.length) headers.set("sec-websocket-protocol", kept.join(", "));
    else headers.delete("sec-websocket-protocol");
  }
  return headers;
}

/** Whose id in an app a token named (people.ts), by app and id: a pair never changes. */
const ownIds = new Map<string, string>();

/** Guests' drafts their runners closed, until when they aren't asked again, what they need to open, and when that day ends: by guest and file. */
const shutUntil = new Map<string, { until: number; needs: number; day: number }>();
/** When the count is asked again that didn't answer. */
const COUNT_SILENT_MS = 30_000;

/** What the shell names its browser (DEVICE_HEADER). */
const DEVICE = /^[0-9a-f-]{36}$/;

/** The shell's own query parameters on an app's WebSocket dial (src/runtime/backend/socket.ts), as the x-alto-client-* headers. */
const CLIENT_PARAMS = new Set(["alto_v", "alto_b", "alto_h", ROLE_CAP_PARAM]);

/** What a create may send as ?once=. */
const ONCE = /^[A-Za-z0-9_-]{16,128}$/;

export class AppEntry extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    // Every answer here is app code's or carries it: none sets a cookie at Alto's origin (cookies.ts).
    const answer = () =>
      this.#answer(request).catch((e: unknown) => {
        if (!isOldObject(e)) throw e;
        return fail("try-again", "Alto is being updated. Try again in a moment.", 503);
      });
    return withoutCookies(await leaving(request, answer, () => streamedOn.has(request)));
  }

  async #answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(API_PREFIX)) return fail("not-found", "Not found", 404);
    if (url.pathname.startsWith(`${API_PREFIX}at/`)) return this.#atAddress(request, url);
    if (url.pathname.startsWith(`${API_PREFIX}agents/`)) return this.#atSession(request, url);
    const token = bearerOf(request);
    if (!token) return signedOut();
    // An app's own DBAT token (workers/cloud/identity/auth/dbat.ts), from the app's origin: its call never passed through the shell.
    // Else the app token the shell adds to what an app sends through it, from the shell's origin (or a CLI's).
    const direct = peekTokenType(token) === DBAT_TOKEN_TYPE;
    let claims: { sub: string; aud: string; exp?: number; lbl: string; name?: string; img?: string; via?: "cli"; cnf?: { jkt: string } };
    if (direct) {
      try {
        // Each is a trip to an object of its own, which may be far away: at once.
        const [key] = await Promise.all([dbatVerifyingKey(this.ctx.exports), movesRead(this.ctx.exports)]);
        const c = await verifyDbatToken(token, [key], shellOrigins(this.env));
        claims = { sub: c.sub, aud: c.aud, exp: c.exp, lbl: await labelForId(c.aud) };
        if (c.own) {
          // It names the person by their id in the app: whose that is, only the app's store says.
          const key = `${c.aud} ${c.sub}`;
          let user = ownIds.get(key);
          if (!user) {
            user = (await appStore(this.ctx.exports, await storageDid(this.ctx.exports, c.aud)).userOf(c.sub)) ?? undefined;
            if (!user) return fail("bad-token", "This token names nobody here.", 401);
            if (ownIds.size >= 10_000) ownIds.clear();
            ownIds.set(key, user);
          }
          claims.sub = user;
        }
        // Only from the origin the broker handed it to: the browser's Origin, which a page can't set.
        if (request.headers.get("origin") !== c.origin) return fail("wrong-origin", "This token was handed to another origin.", 403);
      } catch (e) {
        // The key store not answering is no bad token: it fails as the cloud does, not as a refusal to sign in again.
        if (!(e instanceof TokenError)) throw e;
        return fail("bad-token", e.message, 401);
      }
    } else {
      const [{ verifying }] = await Promise.all([platformKeys(this.ctx.exports), movesRead(this.ctx.exports)]);
      try {
        claims = await verifyAppToken(token, [verifying]);
      } catch (e) {
        return fail("bad-token", e instanceof TokenError ? e.message : "bad token", 401);
      }
      // The shell's token is bound to its page's key: a proof from that key for this method and URL (as the shell
      // reaches it, on its own origin), naming this token, each good once. 401, so a shell whose clock moved asks again.
      let proofJkt: string | null = null;
      if (claims.cnf) {
        const proof = proofOf(request);
        const at = shellOrigins(this.env).map((o) => `${o}/api/cloud/app${url.pathname}`);
        if (proof) proofJkt = await proofKey(proof, request.method, at, Date.now(), { accessToken: token, jkt: claims.cnf.jkt });
        if (!proofJkt) return fail("bad-proof", "This token is bound to the Alto page it was made for.", 401);
      }
      try {
        await checkShell(request, claims, shellOrigins(this.env), proofJkt);
      } catch (e) {
        return fail("wrong-origin", e instanceof OriginError ? e.message : "wrong origin", 403);
      }
    }
    const target = parseTarget(url.pathname);
    if (!target) return fail("not-found", "No such cloud path.", 404);
    // The DID the app's data is kept under: its own, or for an app that moved here, the one it moved from (did-alias.ts).
    // Every store, LiveWorker, Drive entry and note below is named by it; the token's DID stays the app's to the person.
    const app = await storageDid(this.ctx.exports, claims.aud);
    // What only Alto's shell does (Trash, deleting, sharing, opening to the web, agents, room): never an app's own call.
    if (direct && shellOnlyCall(url.pathname.slice(API_PREFIX.length - 1), request.method)) {
      return fail("shell-only", "Only Alto itself makes this call. An app can't delete, restore, fork, join or share a file, or change its web access, storage, agents or network.", 403);
    }
    // Someone without an account (guest.ts): their own drafts of two apps, which their runners check are theirs.
    const guest = isGuest(claims.sub);
    if (guest) {
      const no = () => fail("guest", "Sign in to do that.", 403);
      if (target.kind !== "actor" || !(await guestApp(this.ctx.exports, claims.aud))) return no();
      if (this.env.GUEST_LIMIT && !(await this.env.GUEST_LIMIT.limit({ key: claims.sub })).success) return fail("too-many", "Too many at once.", 429, { until: Date.now() + 60_000 });
      // Deleted for good at once: a guest has no Trash.
      if (target.call === "_delete" && request.method === "POST" && request.headers.get(SHELL_CALL_HEADER) === "1") {
        const id = liveWorkerId({ host: "cloud", name: target.className, key: target.name });
        const gone: boolean = await this.ctx.exports.Guest.getByName(claims.sub).delete(id);
        return gone ? json({ deleted: Date.now(), purged: true }) : fail("no-actor", "This live file does not exist.", 404);
      }
      if (!guestMay(target, request.method)) return no();
      // Closed: its runner sleeps, and isn't woken before there may be more for it.
      const key = `${claims.sub} ${target.name}`;
      const shut = shutUntil.get(key);
      let until = shut?.until ?? 0;
      // A new day: its runner has an account of its own for it, read-only at least, and asks for itself.
      if (shut && until <= Date.now() && Date.now() >= shut.day) {
        shutUntil.delete(key);
        until = 0;
      } else if (shut && until <= Date.now()) {
        const id = liveWorkerId({ host: "cloud", name: target.className, key: target.name });
        const more: boolean | undefined = await this.ctx.exports.GuestCount.getByName("all").more(id, shut.needs).catch(() => undefined);
        until = more ? 0 : askAgainAt(Math.min(Date.now() + (more === undefined ? COUNT_SILENT_MS : GUEST_NO_MS), nextDay()));
        if (more) shutUntil.delete(key);
        else shutUntil.set(key, { ...shut, until });
      }
      if (until) return fail("guest-day", DAY_OVER, 429, { until: Math.max(until, Date.now() + 5_000) });
    }
    if (target.kind === "whoami") return json({ user: await this.#idIn(app, claims.sub), app: claims.aud });
    if (target.kind === "agree") {
      // Who the person is, for the app to know (people.ts): they added it, or (`file`) pressed in a file someone shared.
      if (claims.via === "cli") return fail("shell-only", "Only Alto itself says what a person agreed to.", 403);
      if (request.method !== "POST") return fail("method", "POST.", 405);
      const store = appStore(this.ctx.exports, app);
      const file = parseLiveWorkerId(url.searchParams.get("file") ?? undefined);
      if (url.searchParams.has("file")) {
        const role: Role | null = file?.host === "cloud" ? await store.roleOf(file.name, file.key, claims.sub) : null;
        if (!role || role === "owner") return json({ agreed: false });
      }
      await store.agree(claims.sub);
      return json({ agreed: true });
    }
    if (target.kind === "actors") {
      if (request.method !== "GET") return fail("method", "GET.", 405);
      const liveWorkers: ReturnType<AppStore["liveWorkersOf"]> = await appStore(this.ctx.exports, app).liveWorkersOf(claims.sub);
      // So the user's other devices list them without the app (ShellEntry GET /actors).
      if (liveWorkers.length) await this.ctx.exports.Inbox.getByName(claims.sub).noteApp(app);
      // Whose a shared one is, who is in it and whether a link to it works stay the shell's (its GET /actors and /actors/people).
      return json({ actors: liveWorkers.map(({ id, name, role, home, size, openWeb, storage, shared, updated }) => ({ id, name, role, home, size, openWeb, storage, shared, updated })) });
    }
    if (target.kind === "trash") {
      if (request.method !== "GET") return fail("method", "GET.", 405);
      return json({ actors: await appStore(this.ctx.exports, app).trashOf(claims.sub) });
    }
    if (Number(request.headers.get("content-length")) > LIMITS.requestBytes) {
      return fail("too-big", "Request bodies are capped at 1 MB.", 413);
    }
    const version = clientVersion(request.headers.get("x-alto-client-version") ?? url.searchParams.get("alto_v") ?? "");
    const build = clientBuild(request.headers.get("x-alto-client-build") ?? url.searchParams.get("alto_b") ?? "");
    const hash = request.headers.get("x-alto-client-hash") ?? url.searchParams.get("alto_h") ?? "";
    // A file another app shows (alto.embedFile) runs as a viewer at most: the cap only lowers, so any caller may send it.
    const cap = roleCapOf(request);
    const device = request.headers.get(DEVICE_HEADER) ?? "";
    // The platform's, as the x-alto-client-* headers are (forwardedHeaders): app code never sees them in its URL.
    url.search = withoutParams(url.search, CLIENT_PARAMS);
    if (target.kind === "server") return this.#server(request, url, claims, hash, target.path, !direct && claims.via !== "cli", cap);
    if (target.kind === "network") {
      // The shell runs this build on the person's device: what it may reach is theirs to allow (server-network.ts).
      if (claims.via === "cli") return fail("shell-only", "Only Alto itself says which build a person runs.", 403);
      if (request.method !== "POST") return fail("method", "POST.", 405);
      const store = appStore(this.ctx.exports, app);
      const record: Deployed | null = BUNDLE_HASH.test(hash) ? await store.get(hash) : null;
      if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
      await store.allowServerNetwork(claims.sub, record.network);
      return json({ allowed: true });
    }
    if (target.kind === "actor" && (target.call === "_join" || target.call === "_invitation") && this.env.LINKS_LIMIT) {
      const ip = request.headers.get(CLIENT_IP_HEADER);
      if (!(await this.env.LINKS_LIMIT.limit({ key: ip === null ? claims.sub : ipBucket(ip) })).success) return fail("rate-limited", "Too many share links opened from this network. Try again in a minute.", 429);
    }
    let instance: InstanceTarget;
    if (target.kind === "create") {
      // A new LiveWorker in the cloud with a fresh key, owned by the caller.
      if (request.method !== "POST") return fail("method", "POST.", 405);
      // An app asks its shell for a new file (alto.liveWorkers.create), which makes one only once the person pressed in
      // an app a link brought (dashboard first-open.ts): a page's own token makes none past it.
      if (direct) return fail("shell-only", "Ask Alto for a new file (alto.liveWorkers.create()): a page's own token makes none.", 403);
      const record: Deployed | null = BUNDLE_HASH.test(hash) ? await appStore(this.ctx.exports, app).get(hash) : null;
      if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
      if (!record.backend?.classes.includes(target.className)) {
        return fail("no-class", `This app declares no LiveWorker ${target.className}.`, 404);
      }
      // ?home: the user's home file of this app, the one there is or a new one (marked once it exists). ?home=if-free
      // (New): always a new file, marked the home file only while there is none.
      if (url.searchParams.has("home") && url.searchParams.get("home") !== "if-free") {
        const home = await appStore(this.ctx.exports, app).homeOf(claims.sub);
        if (home) return json({ id: liveWorkerId({ host: "cloud", name: home.className, key: home.name }), name: home.className, role: "owner", home: true });
      }
      if (!(await isOffered(this.ctx.exports, claims.sub, claims.aud))) return fail("not-offered", NOT_OFFERED, 403);
      // ?once=<an id the caller made up>: the same create sent again, after one whose answer never came (a deploy cut it
      // off), finds the file the first one made. Its key is this person's alone, so no one else's id leads to it.
      const once = url.searchParams.get("once");
      if (once !== null && !ONCE.test(once)) return fail("bad-request", "once is 16 to 128 letters, digits, - or _.", 400);
      const name = once === null ? randomId(16) : (await sha256B64(["once", claims.sub, app, target.className, once].join("\n"))).slice(0, 22);
      instance = { kind: "actor", className: target.className, name, call: "_create", path: "/" };
      // Its Drive entry first, named after its app or what New was told (?name=), in ?folder= (the top when absent or
      // gone), or marked as an unsaved draft (?draft): a Drive that fails then fails the create before any file exists,
      // so no file is ever left unnamed.
      const id = liveWorkerId({ host: "cloud", name: instance.className, key: instance.name });
      const draft = url.searchParams.has("draft") && !url.searchParams.has("home");
      const title = baseName(url.searchParams.get("name"), instance.className);
      const folder = url.searchParams.get("folder") ?? ROOT;
      try {
        const drive = this.ctx.exports.Drive.getByName(claims.sub);
        // ?exact: the name as a person typed it in New, which is refused when it is taken. Without it the next free one is made: "Plan (2)".
        if (url.searchParams.has("exact") && !draft) {
          const { error }: ReturnType<Drive["change"]> = await drive.change({ op: "new", app, id, name: title, folder });
          if (error) return fail(error.code, error.message, error.status);
        } else await drive.add(app, id, title, folder, draft ? { draft: true } : undefined);
      } catch {
        log("drive-add-failed", { app: claims.aud });
        return fail("drive-unavailable", "Couldn't make the file. Try again.", 503);
      }
    } else instance = target;
    const call: Call = {
      app,
      user: claims.sub,
      target: instance,
      client: {
        ...(version !== undefined ? { version } : {}),
        ...(build !== undefined ? { build } : {}),
        ...(BUNDLE_HASH.test(hash) ? { hash } : {}),
      },
      ...(claims.name || claims.img ? { profile: { name: claims.name, image: claims.img } } : {}),
      ...(claims.via === "cli" ? { via: "cli" as const } : {}),
      ...(!direct && claims.via !== "cli" && request.headers.get(SHELL_CALL_HEADER) === "1" ? { shell: true as const } : {}),
      ...(direct ? { direct: { exp: claims.exp! } } : { exp: claims.exp }),
      ...(!direct && DEVICE.test(device) ? { device } : {}),
      ...(cap ? { cap } : {}),
    };
    // Nothing the frame sent about identity reaches the app.
    const headers = forwardedHeaders(request);
    headers.set("x-alto-call", JSON.stringify(call));
    // No file after all: its Drive entry goes, so the name is free again. A file in Trash is one, and keeps its entry; so
    // does one whose store can't say.
    const unmake = async () => {
      if (target.kind !== "create") return;
      if (await appStore(this.ctx.exports, app).hasFile(instance.className, instance.name).catch(() => true)) return;
      await this.ctx.exports.Drive.getByName(claims.sub)
        .forget(app, liveWorkerId({ host: "cloud", name: instance.className, key: instance.name }))
        .catch(() => log("drive-forget-failed", { app: claims.aud }));
    };
    let res: Response;
    try {
      res = await toRunner(
        () => appRunner(this.ctx.exports, app, instance),
        () => new Request(url, { method: request.method, headers, body: request.body, redirect: "manual" }),
        { whole: request.body === null },
      );
    } catch (e) {
      await unmake();
      throw e;
    }
    if (guest && res.status === 429 && target.kind === "actor") {
      const said = (await res.clone().json().catch(() => null)) as { error?: unknown; until?: unknown; needs?: unknown } | null;
      if (shutUntil.size >= 10_000) shutUntil.clear();
      if (said?.error === "guest-day" && typeof said.until === "number") {
        shutUntil.set(`${claims.sub} ${target.name}`, { until: said.until, needs: typeof said.needs === "number" ? said.needs : 0, day: nextDay() });
        // Without what it needs, which is ours to know.
        res = fail("guest-day", DAY_OVER, 429, { until: said.until });
      }
    }
    if (res.status !== 201) await unmake();
    if (target.kind === "create" && res.ok) await this.ctx.exports.Inbox.getByName(claims.sub).noteApp(app);
    if (target.kind === "create" && url.searchParams.has("home") && res.status === 201) {
      // Two first opens at once: the one marked first is the home file.
      const home = await appStore(this.ctx.exports, app).setHome(claims.sub, instance.className, instance.name);
      const status = home.name === instance.name ? 201 : 200;
      // New (?home=if-free) asked for a new file: with another already the home file, this one is a plain file.
      if (status === 201 || url.searchParams.get("home") !== "if-free") {
        return json({ id: liveWorkerId({ host: "cloud", name: home.className, key: home.name }), name: home.className, role: "owner", home: true }, status);
      }
    }
    if (res.status === 101 && res.webSocket) {
      const offered = (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim());
      const h = new Headers(res.headers);
      // The app's backend may pick one of the page's own subprotocols; else the shell's.
      if (offered.includes(APP_PROTOCOL) && !h.get("Sec-WebSocket-Protocol")) h.set("Sec-WebSocket-Protocol", APP_PROTOCOL);
      return new Response(null, { status: 101, webSocket: res.webSocket, headers: h });
    }
    const out = new Response(res.body, res);
    return sealAnswer(out);
  }

  /** The person's id in the app whose data is kept under `app` (people.ts). */
  async #idIn(app: StorageDid, user: string): Promise<string> {
    return ((await appStore(this.ctx.exports, app).peopleOf([user])) as Record<string, AppPerson>)[user]!.id;
  }

  /**
   * A file's address and what is under it: the dashboard sends
   * /<handle>/<folders>/<name>[/<path>] here as /v1/at/<that path>, for any request that isn't a page load. These
   * ways in, never from a page (an Origin, fetch metadata or a cookie is refused before anything is looked up):
   *   - a URL the file signed (#signed);
   *   - an agent's Alto file token (Bearer, or the password of git's Basic): checked here (#asAgent), then the
   *     file's runner checks its grant and stamps the request as it stamps the shell's;
   *   - git's routes at a file its owner opened to the web, with no Alto token: anonymous, Authorization untouched
   *     for the app to check (AppRunner #openWebRequest). Any other bearer never goes there;
   *   - anything else: the 401 with Alto's OAuth challenge (nothingAtAddress), the same whether a file is there or
   *     not, and whatever refused it.
   * Nothing a client sent as x-alto-* goes on.
   */
  async #atAddress(request: Request, url: URL): Promise<Response> {
    const h = request.headers;
    const origin = shellOrigins(this.env)[0] ?? "";
    const pathname = url.pathname.slice(`${API_PREFIX}at`.length);
    const nothing = (invalid = false) => nothingAtAddress(origin, pathname, invalid);
    if (h.get("origin") !== null || h.get("sec-fetch-site") !== null || h.get("cookie") !== null) return nothing();
    // None of Alto's tokens (nor an accounts one) reaches app code in what it sees: the query, or a header.
    const issuers = platformIssuers(this.env);
    if (carriesPlatformElsewhere(request, url, issuers)) return nothing(true);
    // A signed URL: GET or HEAD of the one path it names, nothing else with it.
    if (url.searchParams.has(SIG_PARAM)) return this.#signed(request, url, pathname, origin);
    const credential = credentialOf(h.get("authorization"), issuers);
    if (credential?.kind === "alto") return this.#asAgent(request, url, pathname, credential.token, origin);
    if (credential?.kind === "refused" || h.get("upgrade") !== null) return nothing(credential?.kind === "refused");
    const address = parseGitAddress(pathname);
    if (!address || address.segments.length === 0) return nothing();
    const at = await fileAt(this.ctx.exports, address.handle, address.segments);
    if (!at || at.hit.rest.length > 0 || at.ref.host !== "cloud" || !parseDid(at.hit.app)) return nothing();
    const { hit, ref } = at;
    const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path: address.route };
    const call: Call = { app: hit.app, user: "", target, client: {}, open: true };
    const headers = appHeaders(h, { authorization: true });
    headers.set("x-alto-call", JSON.stringify(call));
    const write = request.method !== "GET" && request.method !== "HEAD";
    if (write) streamedOn.add(request);
    const res: Response = await toRunner(
      () => appRunner(this.ctx.exports, keptDid(hit.app), target),
      () => new Request(url, { method: request.method, headers, body: write ? request.body : null, redirect: "manual" }),
      { whole: !write || request.body === null },
    );
    // Not open, the rate limit, the body limit, no token, a wrong one, someone without a role: one answer.
    if (res.status >= 400 && res.status < 500) {
      await res.body?.cancel().catch(() => {});
      return nothing();
    }
    const out = new Response(res.body, res);
    return sealAnswer(out);
  }

  /**
   * An agent session's MCP server (agent-session.ts): the dashboard sends /agents/<id>/mcp here as /v1/agents/<id>/mcp.
   * Only with a token of that session's (issued by this deployment, for the session's URL as its resource and aud);
   * anything else is the 401 that names Alto's OAuth server for it. Never from a page. The session checks the grant
   * itself on every request, so a revoke or an end takes effect at once; the token goes no further than here.
   */
  async #atSession(request: Request, url: URL): Promise<Response> {
    const origin = shellOrigins(this.env)[0] ?? "";
    const asked = url.pathname.slice(API_PREFIX.length - 1);
    const id = sessionOfPath(asked);
    // The challenge names the session's one resource, also for its /static.
    const pathname = id ? sessionPath(id) : asked;
    const challenge = (invalid: boolean) => {
      const headers = new Headers({ "Content-Type": "application/json", ...NO_STORE });
      headers.set("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(`${origin}${pathname}`)}"${invalid ? ', error="invalid_token"' : ""}`);
      return new Response(JSON.stringify({ error: invalid ? "invalid_token" : "signed-out", message: "Sign in through Alto (the resource metadata in WWW-Authenticate) for a token for this agent session." }), { status: 401, headers });
    };
    const h = request.headers;
    if (!id || !origin || h.get("origin") !== null || h.get("sec-fetch-site") !== null || h.get("cookie") !== null || url.search) return challenge(false);
    const auth = h.get("authorization");
    const token = auth && /^Bearer [^\s,]+$/.test(auth) ? auth.slice(7) : undefined;
    if (!token || peekTokenType(token) !== FILE_TOKEN_TYPE) return challenge(auth !== null);
    let claims;
    try {
      claims = await verifyFileToken(token, (await platformKeys(this.ctx.exports)).verifying);
    } catch (e) {
      if (e instanceof TokenError) return challenge(true);
      throw e;
    }
    if (!sessionTokenFits(claims, id, origin)) return challenge(true);
    if (Number(h.get("content-length")) > LIMITS.requestBytes) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
    let body: Uint8Array<ArrayBuffer> | null = null;
    if (request.method === "POST") {
      const bytes = await readRequestCapped(request, LIMITS.requestBytes);
      if (!bytes) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
      body = bytes;
    }
    const headers = new Headers();
    // user-agent: which client it is, where it hasn't said in initialize (AgentSession #fromClaudeCode).
    for (const k of ["content-type", "accept", "mcp-protocol-version", "mcp-session-id", "last-event-id", "user-agent"]) {
      const v = h.get(k);
      if (v !== null) headers.set(k, v);
    }
    headers.set("x-alto-session-call", JSON.stringify({ user: claims.sub, grant: claims.gid, client: claims.client_id, exp: claims.exp }));
    const res: Response = await this.ctx.exports.AgentSession.getByName(id).fetch(new Request(`https://alto-cloud.internal${asked}`, { method: request.method, headers, body }));
    if (res.headers.get(AGENT_REFUSED) !== null) {
      await res.body?.cancel().catch(() => {});
      return challenge(true);
    }
    return sealAnswer(new Response(res.body, res), true);
  }

  /**
   * A signed URL at an address. It passes only when every one of these holds; any
   * that doesn't is the address's one answer for nothing, so a probe learns nothing of the file:
   *   - GET or HEAD, no Authorization, no WebSocket, and `alto-sig` the query's one parameter, once;
   *   - the address reaches a file now, and the path under it is one (canonicalPath: no empty or dot segments, none
   *     the platform's);
   *   - the signature, made with this deployment's key for its origin, that file's app and LiveWorker id, this path
   *     in its one spelling, the open-web grant it names and its expiry, verifies;
   *   - it hasn't expired, and expires within the longest lifetime.
   * It reaches the file's runner with no user (Call.signed), which lets it in only under that same grant and forwards
   * it to the app's fetch() at the canonical path, without the signature.
   */
  async #signed(request: Request, url: URL, pathname: string, origin: string): Promise<Response> {
    const nothing = () => nothingAtAddress(origin, pathname);
    const h = request.headers;
    const params = [...url.searchParams.keys()];
    if ((request.method !== "GET" && request.method !== "HEAD") || h.get("authorization") !== null || h.get("upgrade") !== null || params.length !== 1) return nothing();
    const here = parseResourcePath(pathname, origin);
    if (!here) return nothing();
    const at = await fileAt(this.ctx.exports, here.handle, here.segments);
    if (!at || at.ref.host !== "cloud" || !parseDid(at.hit.app) || at.hit.rest.length === 0 || at.hit.rest[0]!.startsWith("_")) return nothing();
    const { hit, ref } = at;
    // The path in its one spelling: what was signed, and what the app gets.
    const path = canonicalPath(`/${pathname.split("/").slice(2 + hit.at + 1).join("/")}`);
    const sig = url.searchParams.get(SIG_PARAM)!;
    if (!origin || !path) return nothing();
    const signed = await checkSig(await urlKey(this.ctx.exports), sig, { origin, app: hit.app, liveWorker: hit.id, path });
    if (!signed) return nothing();
    const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path };
    const { exp, grant } = signed;
    const call: Call = { app: hit.app, user: "", target, client: {}, signed: { exp, grant } };
    const headers = forwardedHeaders(request);
    headers.set("x-alto-call", JSON.stringify(call));
    const res: Response = await toRunner(
      () => appRunner(this.ctx.exports, keptDid(hit.app), target),
      () => new Request(url, { method: request.method, headers, redirect: "manual" }),
      { whole: true },
    );
    // A LiveWorker gone or not running the app any more: the same answer as for nothing.
    if (res.status === 401 || res.status === 404) {
      await res.body?.cancel().catch(() => {});
      return nothing();
    }
    return signedAnswer(res);
  }

  /**
   * An agent's file token at an address. It passes only when every one of these holds; any that
   * doesn't is the same 401 (invalid_token), so a token for one file says nothing about another:
   *   - it is a platform file token (signature, type, an hour at most), issued by this deployment (iss);
   *   - its resource (aud) is on this deployment's origin, and the request is that resource or under it, segment by
   *     segment;
   *   - the address reaches, now, the very file it was issued for (its app and LiveWorker id): a file renamed away,
   *     deleted, or made again at the same path is not it;
   *   - the file's runner still holds its grant, for its person, who still holds a role there (AppRunner #handle).
   * The token goes no further than here: the app gets the platform's stamp, never Authorization.
   */
  async #asAgent(request: Request, url: URL, pathname: string, token: string, origin: string): Promise<Response> {
    const refused = () => nothingAtAddress(origin, pathname, true);
    const { verifying } = await platformKeys(this.ctx.exports);
    let claims;
    try {
      claims = await verifyFileToken(token, verifying);
    } catch (e) {
      if (e instanceof TokenError) return refused();
      throw e;
    }
    const aud = parseResource(claims.aud, origin);
    const here = parseResourcePath(pathname, origin);
    if (!origin || claims.iss !== origin || !aud || !here || aud.handle !== here.handle || !underResource(aud.segments, here.segments)) return refused();
    const at = await fileAt(this.ctx.exports, here.handle, here.segments);
    if (!at || at.ref.host !== "cloud" || at.hit.app !== claims.app || at.hit.id !== claims.lw) return refused();
    const { hit, ref } = at;
    // What is under the file goes to its fetch() as the client wrote it; names starting with "_" are the platform's.
    if (hit.rest[0]?.startsWith("_")) return refused();
    const raw = pathname.split("/").slice(2 + hit.at + 1);
    // A token for the file's MCP server (…/<name>/mcp, in any spelling) reaches that server alone: the path /mcp as the
    // platform routes it, never fetch() under or beside it.
    const sub = aud.segments.slice(hit.at + 1);
    if (sub.length === 1 && sub[0]!.toLowerCase() === "mcp" && !(raw.length === 1 && raw[0] === "mcp")) return refused();
    const target: InstanceTarget = { kind: "actor", className: ref.name, name: ref.key, path: `/${raw.join("/")}` };
    // git's push at the repository itself (…/<name>.git/git-receive-pack): its pack may be far over 1 MB. The runner
    // takes it, streamed, up to the limit the build declares for git (alto.openWeb.maxBody) once it knows the role.
    // Every other request's body is read here, up to 1 MB, and goes on whole.
    const gitPush = request.method === "POST" && parseGitAddress(pathname)?.route === "/git-receive-pack" && hit.rest.length === 1;
    const write = request.method !== "GET" && request.method !== "HEAD";
    let body: BodyInit | null = null;
    if (write && gitPush) {
      body = request.body;
      streamedOn.add(request);
    } else if (write && request.body) {
      const bytes = await readRequestCapped(request, LIMITS.requestBytes);
      if (!bytes) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
      body = bytes;
    }
    // How it came (via) is the grant's to say (AppRunner #handle), not the token's.
    const call: Call = {
      app: hit.app,
      user: claims.sub,
      target,
      client: {},
      agent: { grant: claims.gid, client: claims.client_id, role: claims.role, resource: aud.url, exp: claims.exp, ...(gitPush ? { gitPush: true as const } : {}) },
    };
    // As the shell's: no credentials, nothing the platform sets.
    const headers = forwardedHeaders(request);
    headers.set("x-alto-call", JSON.stringify(call));
    // A body read here goes on with its own length.
    if (body instanceof Uint8Array) for (const k of ["content-length", "transfer-encoding"]) headers.delete(k);
    const res: Response = await toRunner(
      () => appRunner(this.ctx.exports, keptDid(hit.app), target),
      () => new Request(url, { method: request.method, headers, body, redirect: "manual" }),
      { whole: !(write && gitPush) },
    );
    if (res.headers.get(AGENT_REFUSED) !== null) {
      await res.body?.cancel().catch(() => {});
      return refused();
    }
    if (res.status === 101 && res.webSocket) return new Response(null, { status: 101, webSocket: res.webSocket, headers: res.headers });
    // The app answers at Alto's own origin: no cookies for it, nothing of the platform's, and nothing a browser runs.
    const out = withoutPlatformHeaders(res);
    return sealAnswer(out, true);
  }

  /**
   * The app's server Worker: its alto.server module, the build the client runs,
   * one stateless Worker per build, secrets revision, runtime version and user (the loader's key). It gets the app's
   * secrets as env, the verified user's id in the app (people.ts) as x-alto-user, and the network its
   * manifest lists plus Alto's AI gateway (Gateway, props.user). A call its person's shell didn't send (`fromShell`)
   * runs only a build whose network adds no host to what they allowed (server-network.ts). A call that says it
   * is from a file that is only shown (`cap`, the page's own word: ROLE_CAP_HEADER) only reads: GET and HEAD, and no AI.
   */
  async #server(request: Request, url: URL, claims: { aud: string; lbl: string; sub: string }, hash: string, path: string, fromShell: boolean, cap: "viewer" | undefined): Promise<Response> {
    // An app's server knows no roles, so what it does for a viewer can't be left to it: such a call only reads.
    const write = !["GET", "HEAD"].includes(request.method);
    if (cap && write) return fail("read-only", "This file is only shown here, so its app's server is only read from. Open the file to use it.", 403);
    const started = Date.now();
    const kept = await storageDid(this.ctx.exports, claims.aud);
    const store = appStore(this.ctx.exports, kept);
    const stored: { record: Deployed; code: string } | { retired: number } | { refused: KeysRefusal } | null = BUNDLE_HASH.test(hash) ? await store.serverCode(hash) : null;
    if (stored && "retired" in stored) return fail("build-retired", `The publisher retired this build's server: update the app to build ${stored.retired} or later.`, 409);
    if (stored && "refused" in stored) return fail(stored.refused.error, stored.refused.message, stored.refused.status);
    if (!stored) {
      const known = BUNDLE_HASH.test(hash) && (await store.get(hash));
      return known ? fail("no-server", "This app declares no alto.server.", 404) : fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash });
    }
    const { record, code } = stored;
    // The shell's call names the build on the person's device, which they allowed: theirs from now on, too.
    if (fromShell) await store.allowServerNetwork(claims.sub, record.network);
    const added: string[] = fromShell ? [] : await store.unallowedServerHosts(claims.sub, record.network);
    if (added.length) {
      return fail(
        "network-unapproved",
        `This build of the app wants to reach ${hostsText(added)}, which you haven't allowed. Open the app in Alto and allow its update first.`,
        409,
        { reaches: added },
      );
    }
    if ((await sha256Hex(new TextEncoder().encode(code))) !== record.server!.codeHash) {
      return fail("backend-error", "The stored server does not match its verified hash.", 500);
    }
    const secrets: { rev: number; values: Record<string, string> } = await store.secrets();
    // One Worker per user too: its AI gateway serves that user's calls with their key.
    const userTag = (await sha256Hex(new TextEncoder().encode(claims.sub))).slice(0, 32);
    // The config, the platform's modules in it, but the app's code (its bundle's hash) and the bindings (the secrets' rev, the user, the role cap) is in the id.
    const config = { compatibilityDate: COMPATIBILITY_DATE, mainModule: "alto-server.js", limits: { cpuMs: LIMITS.cpuMs, subRequests: LIMITS.subRequests } };
    const worker = this.env.LOADER.get(`alto-server:${configVersion({ ...config, modules: serverModules("") })}:${hash}:${secrets.rev}:${userTag}${cap ? `:${cap}` : ""}`, async () => ({
      ...config,
      modules: serverModules(code),
      env: { AI_GATEWAY_API_KEY: ALTO_GATEWAY_KEY, ...secrets.values },
      globalOutbound: this.ctx.exports.Gateway({
        props: { allow: record.network, app: record.did, user: claims.sub, ...(record.apis ? { apis: record.apis } : {}), ...(cap && { cap }) },
      }),
      tails: [this.ctx.exports.Tail({ props: { app: record.did } })],
    }));
    const headers = forwardedHeaders(request);
    headers.set("x-alto-user", await this.#idIn(kept, claims.sub));
    const target = new URL(path + url.search, `https://${claims.lbl}.apps.auiusercontent.com`);
    let res: Response;
    try {
      res = await worker.getEntrypoint().fetch(new Request(target, { method: request.method, headers, body: write ? request.body : undefined, redirect: "manual" }));
    } catch (e) {
      log("server-error", { app: claims.aud, message: e instanceof Error ? e.stack : String(e) });
      res = fail("backend-error", e instanceof Error ? e.message : String(e), 500);
    }
    log("request", { app: claims.aud, kind: "server", status: res.status, ms: Date.now() - started });
    const own = withoutPlatformHeaders(res);
    const out = request.headers.get(SERVER_REDIRECT_HEADER) === "1" ? readableRedirect(own, target) : own;
    // A model call this request made was refused: the shell asks, or offers Settings or a higher limit.
    // A streamed body makes its calls later: the shell asks GET /ai/refused?since= once it ends.
    const refused: string | null = await this.ctx.exports.AiAccount.getByName(claims.sub).refusedSince(await storageDid(this.ctx.exports, claims.aud), started);
    if (refused) out.headers.set(AI_REFUSED_HEADER, refused);
    out.headers.set(AI_SINCE_HEADER, String(started));
    return sealAnswer(out);
  }
}
