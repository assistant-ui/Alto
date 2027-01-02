// AppEntry: the Worker entrypoint for an app's own origin and a file's address: who calls, and the way to its
// LiveWorker (AppRunner). Moved out of worker.ts as it was.
import { appRunner, appStore, movesRead, storageDid, type StorageDid } from "./identity/did/did-alias";
import { randomId } from "./b64";
import { NOT_OFFERED, isOffered } from "./apps/store/offers";
import { BUNDLE_HASH } from "../../packages/app-bundle/src/swbn/integrity";
import { ipBucket } from "../dashboard/src/files/livefile/protocol";
import { WorkerEntrypoint } from "cloudflare:workers";
import { labelForId } from "../../packages/app-bundle/src/swbn/identity";
import { SCREEN_HEADER, SCREEN_ONLY, screenRefusal, screenRoute, type ScreenFrame } from "../../packages/protocol/src/screen-calls";
import { shellOnlyCall } from "../../packages/protocol/src/shell-calls";
import { DBAT_TOKEN_TYPE, dbatVerifyingKey, verifyDbatToken } from "./identity/auth/dbat";
import { type Deployed } from "./apps/deployment/deploy";
import { sha256Hex } from "../../packages/app-bundle/src/swbn/digest";
import { AI_REFUSED_HEADER, AI_SINCE_HEADER, ASKED_ORIGIN_HEADER, CLIENT_IP_HEADER, DEVICE_HEADER, ROLE_CAP_PARAM, SERVER_REDIRECT_HEADER, SHELL_CALL_HEADER, roleCapOf } from "../../packages/protocol/src/cloud-headers";
import { isDisplayVersion, parseBuild } from "../../packages/app-bundle/src/swbn/release";
import { hostsText } from "../../packages/app-bundle/src/swbn/network";
import { APP_PROTOCOL, API_PREFIX, OriginError, bearerOf, checkShell, parseTarget, type InstanceTarget } from "./routing";
import { proofKey } from "./identity/auth/auth";
import { liveWorkerId, parseLiveWorkerId, type Role } from "../../packages/protocol/src/live-workers";
import { askedOrigin, resourceMetadataUrl, sha256B64 } from "./identity/oauth/oauth";
import { COMPATIBILITY_DATE, COMPATIBILITY_FLAGS, configVersion, serverModules } from "./runtime";
import { isOldObject, toRunner } from "./runtime/runner/runner-reset";
import { leaving, readRequestCapped } from "./platform/bodies";
import { ALTO_GATEWAY_KEY } from "./ai/gateway";
import { ROOT, baseName } from "./files/drive/tree";
import { sealAnswer } from "./identity/auth/signed-url";
import { withoutCookies } from "./identity/auth/cookies";
import { FILE_TOKEN_TYPE, TokenError, peekTokenType, verifyFileToken, verifyAppToken } from "./identity/auth/token";
import { NO_STORE, draftFail, fail, json } from "./answers";
import { SAYS_WHY_PARAM, hearsWhy } from "../../packages/protocol/src/socket-refusal";
import { cuttable, saidOnSocket } from "./platform/streams";
import type { AppPerson } from "./identity/accounts/people";
import type { KeysRefusal } from "./apps/store/app-builds";
import { heldAnswer, sessionOfPath, sessionPath, sessionTokenFits } from "./agents/sessions/protocol";
import { AGENT_REFUSED } from "./names";
import { GUEST_NO_MS, askAgainAt, guestMay, isGuest, nextDay } from "./files/guests/guest-id";
import { DAY_OVER, DRAFT_ANSWER } from "../../packages/protocol/src/guest-calls";
import { guestApp } from "./files/guests/guest";
import { readableRedirect } from "./runtime/network/server-redirect";
import { type Call, signedOut, withoutParams, withoutPlatformHeaders } from "./runtime/requests";
import { type Env, LIMITS, shellOrigins } from "./platform/config";
import { log } from "./platform/log";
import { isRestart } from "./runtime/runner/runner-reset";
import { platformKeys } from "./identity/keys";
import { atAddress, forwardedHeaders, wasStreamed } from "./app-address";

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

/** Whose id in an app a token named (people.ts), by app and id: a pair never changes. */
const ownIds = new Map<string, string>();

/** Guests' drafts their runners closed, until when they aren't asked again, what they need to open, when that day ends, and when their guest was last noted to have come: by guest and file. */
const shutUntil = new Map<string, { until: number; needs: number; day: number; seen: number }>();
/** Coming to a closed draft is noted this often at most (#guestCame). */
const SHUT_SEEN_MS = 10 * 60_000;
/** When the count is asked again that didn't answer. */
const COUNT_SILENT_MS = 30_000;

/** What the shell names its browser (DEVICE_HEADER). */
const DEVICE = /^[0-9a-f-]{36}$/;

/** The query parameters an app's WebSocket dial names its build with (the SDK's backend.connect), as the x-alto-client-* headers. */
const CLIENT_PARAMS = new Set(["alto_v", "alto_b", "alto_h", ROLE_CAP_PARAM, SAYS_WHY_PARAM]);

/** How often an app's server's answer to a CLI asks whether the CLI is still signed in. */
const LOOK_MS = 60_000;

/** What a create may send as ?once=. */
const ONCE = /^[A-Za-z0-9_-]{16,128}$/;

export class AppEntry extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    // Every answer here is app code's or carries it: none sets a cookie at Alto's origin (cookies.ts).
    const answer = async () => {
      const res = await this.#answer(request).catch((e: unknown) => {
        if (!isOldObject(e)) throw e;
        return fail("try-again", "Alto is being updated. Try again in a moment.", 503);
      });
      return res.status !== 101 && hearsWhy(request) ? saidOnSocket(res) : res;
    };
    return withoutCookies(await leaving(request, answer, () => wasStreamed(request)));
  }

  /** A guest came to a draft of theirs that is closed for the day: it isn't deleted for having been left, unless the page is a forgotten one (Guest). */
  #guestCame(guest: string, { className, name }: InstanceTarget): void {
    this.ctx.waitUntil(this.ctx.exports.Guest.getByName(guest).came(liveWorkerId({ host: "cloud", name: className, key: name }), Date.now()).catch(() => {}));
  }

  async #answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(API_PREFIX)) return fail("not-found", "Not found", 404);
    if (url.pathname.startsWith(`${API_PREFIX}at/`)) return atAddress(request, url, this);
    if (url.pathname.startsWith(`${API_PREFIX}agents/`)) return this.#atSession(request, url);
    const token = bearerOf(request);
    if (!token) return signedOut();
    // An app's own DBAT token (workers/cloud/identity/auth/dbat.ts), from the app's origin: its call never passed through the shell.
    // Else the app token the shell adds to what an app sends through it, from the shell's origin (or a CLI's).
    const direct = peekTokenType(token) === DBAT_TOKEN_TYPE;
    let claims: { sub: string; aud: string; exp?: number; lbl: string; name?: string; img?: string; via?: "cli"; cnf?: { jkt: string }; cap?: "viewer"; sid?: string; iat?: number };
    let screen: ScreenFrame | undefined;
    if (direct) {
      try {
        // Each is a trip to an object of its own, which may be far away: at once.
        const [key] = await Promise.all([dbatVerifyingKey(this.ctx.exports), movesRead(this.ctx.exports)]);
        const c = await verifyDbatToken(token, [key], shellOrigins(this.env));
        screen = c.screen;
        claims = { sub: c.sub, aud: c.aud, exp: c.exp, lbl: await labelForId(c.aud), ...(c.cap ? { cap: c.cap } : {}) };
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
        const proof = request.headers.get("dpop");
        const at = shellOrigins(this.env).map((o) => `${o}/api/cloud/app${url.pathname}`);
        if (proof) proofJkt = await proofKey(proof, request.method, at, Date.now(), { accessToken: token, jkt: claims.cnf.jkt });
        if (!proofJkt) return fail("bad-proof", "This token is bound to the Alto page it was made for.", 401);
      }
      try {
        await checkShell(request, claims, shellOrigins(this.env), proofJkt);
      } catch (e) {
        return fail("wrong-origin", e instanceof OriginError ? e.message : "wrong origin", 403);
      }
      // A CLI's token ends with its device login (alto logout), not only after its hour.
      if (claims.via === "cli" && claims.sid && (await this.ctx.exports.DbatStore.getByName(claims.sub).isSignedOut(claims.sid, claims.iat!))) return signedOut();
    }
    if (!direct && request.headers.has(SCREEN_HEADER)) {
      try { screen = JSON.parse(request.headers.get(SCREEN_HEADER)!); } catch {}
      if (!screen) return fail("screen-call", SCREEN_ONLY, 403);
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
    // A file that is only shown (a picture of it, or one another app shows) runs as a viewer at most, and only reads. A
    // page's own token says so itself (DbatClaims.cap), as the broker heard it from the shell, so the page can't leave it
    // out; the request's own word (ROLE_CAP_HEADER) only lowers, so any caller may send it.
    const cap = screen ? "viewer" : claims.cap ?? roleCapOf(request);
    // The shell pins the screen to its file and build. Check the same bytes the runner will read, before calling it.
    let screenBody: Uint8Array<ArrayBuffer> | undefined;
    let screenBuild: Deployed | undefined;
    let screenCall: Call["screen"];
    if (screen) {
      const route = screenRoute(screen.file, request.method, url.pathname.slice(API_PREFIX.length - 1));
      if (target.kind !== "actor" || !route || url.search || request.headers.has("upgrade")) return fail("screen-call", SCREEN_ONLY, 403);
      if (route === "rpc") {
        screenBody = await readRequestCapped(request, LIMITS.requestBytes);
        if (!screenBody) return fail("too-big", "Request bodies are capped at 1 MB.", 413);
        let method: unknown;
        try { method = JSON.parse(new TextDecoder().decode(screenBody))?.method; } catch {}
        if (typeof method !== "string" || !BUNDLE_HASH.test(screen.hash)) return fail("screen-call", SCREEN_ONLY, 403);
        const record: Deployed | null = await appStore(this.ctx.exports, app).get(screen.hash);
        if (!record) return fail("bundle-unknown", "Upload this bundle to the cloud first.", 409, { hash: screen.hash });
        screenCall = { type: screen.type, action: screen.action, method };
        const refused = screenRefusal(record, screen.hash, screenCall);
        if (refused) return fail(refused.error, refused.message, refused.status);
        screenBuild = record;
      }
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
      if (until) {
        if (shut && Date.now() - shut.seen > SHUT_SEEN_MS) {
          shutUntil.set(key, { ...shut, until, seen: Date.now() });
          this.#guestCame(claims.sub, target);
        }
        return draftFail("guest-day", DAY_OVER, 429, { until: Math.max(until, Date.now() + 5_000) });
      }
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
      const liveWorkers = await appStore(this.ctx.exports, app).liveWorkersOf(claims.sub);
      // So the user's other devices list them without the app (ShellEntry GET /actors).
      if (liveWorkers.length && !cap) await this.ctx.exports.Inbox.getByName(claims.sub).noteApp(app);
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
    const version = screenBuild?.version ?? clientVersion(request.headers.get("x-alto-client-version") ?? url.searchParams.get("alto_v") ?? "");
    const build = screenBuild ? screenBuild.build : clientBuild(request.headers.get("x-alto-client-build") ?? url.searchParams.get("alto_b") ?? "");
    const hash = screen?.hash ?? request.headers.get("x-alto-client-hash") ?? url.searchParams.get("alto_h") ?? "";
    const device = request.headers.get(DEVICE_HEADER) ?? "";
    // The platform's, as the x-alto-client-* headers are (forwardedHeaders): app code never sees them in its URL.
    url.search = withoutParams(url.search, CLIENT_PARAMS);
    if (target.kind === "server") {
      // Nothing could close it when the CLI signs out: no Durable Object holds it, as one holds a file's.
      if (claims.via === "cli" && request.headers.has("upgrade")) {
        return fail("no-websocket", "An app's server takes no WebSocket or other upgrade from a command line. Read an event stream (text/event-stream) from it instead, or open the WebSocket in one of the app's files.", 400);
      }
      const answer = () => this.#server(request, url, claims, hash, target.path, !direct && claims.via !== "cli", cap);
      return claims.via === "cli" && claims.sid ? this.#whileSignedIn(answer, claims.sub, claims.sid, claims.iat!) : answer();
    }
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
      // Its Drive entry first, named by the app or New (?name=), in ?folder= (the top when absent or
      // gone), or marked as an unsaved draft (?draft): a Drive that fails then fails the create before any file exists,
      // so no file is ever left unnamed.
      const id = liveWorkerId({ host: "cloud", name: instance.className, key: instance.name });
      const draft = url.searchParams.has("draft") && !url.searchParams.has("home");
      const title = baseName(url.searchParams.get("name"), instance.className);
      const folder = url.searchParams.get("folder") ?? ROOT;
      try {
        const drive = this.ctx.exports.Drive.getByName(claims.sub);
        // ?exact: the name as a person typed it in New, which is refused when it is taken. Without it the next free one is made: "Plan (2)".
        // ?named: a person typed it too, but earlier, so nobody is there to be refused (move-to-host.ts makeBegun). Either way it is theirs: no app changes it.
        if (url.searchParams.has("exact") && !draft) {
          const { error } = await drive.change({ op: "new", app, id, name: title, folder });
          if (error) return fail(error.code, error.message, error.status);
        } else await drive.add(app, id, title, folder, { draft, named: url.searchParams.has("named") });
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
      ...(claims.via === "cli" ? { via: "cli" as const, ...(claims.sid ? { login: claims.sid } : {}) } : {}),
      ...(!direct && claims.via !== "cli" && request.headers.get(SHELL_CALL_HEADER) === "1" ? { shell: true as const } : {}),
      ...(direct ? { direct: { exp: claims.exp! } } : { exp: claims.exp }),
      ...(!direct && DEVICE.test(device) ? { device } : {}),
      ...(cap ? { cap, shown: true as const } : {}),
      ...(screenCall && { screen: screenCall }),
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
        () => new Request(url, { method: request.method, headers, body: screenBody ?? request.body, redirect: "manual" }),
        { whole: !!screenBody || request.body === null },
      );
    } catch (e) {
      await unmake();
      throw e;
    }
    if (guest && res.status === 429 && target.kind === "actor") {
      const said = (await res.clone().json().catch(() => null)) as { error?: unknown; until?: unknown; needs?: unknown } | null;
      if (shutUntil.size >= 10_000) shutUntil.clear();
      if (said?.error === DRAFT_ANSWER.day && typeof said.until === "number") {
        shutUntil.set(`${claims.sub} ${target.name}`, { until: said.until, needs: typeof said.needs === "number" ? said.needs : 0, day: nextDay(), seen: Date.now() });
        this.#guestCame(claims.sub, target);
        // Without what it needs, which is ours to know.
        res = draftFail("guest-day", DAY_OVER, 429, { until: said.until });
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
   * An agent session's MCP server (agent-session.ts): the dashboard sends /agents/<id>/mcp here as /v1/agents/<id>/mcp.
   * Only with a token of that session's (issued by this deployment, for the session's URL as its resource and aud);
   * anything else is the 401 that names Alto's OAuth server for it. Never from a page. The session checks the grant
   * itself on every request, so a revoke or an end takes effect at once; the token goes no further than here.
   */
  async #atSession(request: Request, url: URL): Promise<Response> {
    const origins = shellOrigins(this.env);
    const origin = origins[0] ?? "";
    const asked = url.pathname.slice(API_PREFIX.length - 1);
    const id = sessionOfPath(asked);
    // The challenge names the session's one resource, also for its /static, at the origin asked at.
    const resource = `${askedOrigin(request.headers.get(ASKED_ORIGIN_HEADER), origins)}${id ? sessionPath(id) : asked}`;
    const challenge = (invalid: boolean) => {
      const headers = new Headers({ "Content-Type": "application/json", ...NO_STORE });
      headers.set("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadataUrl(resource)}"${invalid ? ', error="invalid_token"' : ""}`);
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
    const asking: Promise<Response> = this.ctx.exports.AgentSession.getByName(id).fetch(new Request(`https://alto-cloud.internal${asked}`, { method: request.method, headers, body }));
    // Held here and not in the session: a deploy restarts that one under a call, and its agent still hears what became of it.
    const res = await heldAnswer(body && new TextDecoder().decode(body), h.get("accept"), asking, (e) => log("session-answer-lost", { restart: isRestart(e) }));
    if (res.headers.get(AGENT_REFUSED) !== null) {
      await res.body?.cancel().catch(() => {});
      return challenge(true);
    }
    return sealAnswer(new Response(res.body, res), true);
  }

  /**
   * An app's server's answer to a CLI, cut within a minute of the CLI's sign-out, whatever it is. A file's runner hears of
   * the sign-out (DbatStore endLogin); nobody can tell an app's server, which no Durable Object holds, so an answer that
   * takes longer than a minute asks, and one that began that late asks first.
   */
  async #whileSignedIn(answer: () => Promise<Response>, user: string, login: string, iat: number): Promise<Response> {
    const store = this.ctx.exports.DbatStore.getByName(user);
    const asked = Date.now();
    const res = await answer();
    if (Date.now() - asked >= LOOK_MS && (await store.isSignedOut(login, iat))) {
      await res.body?.cancel().catch(() => {});
      return signedOut();
    }
    let look: ReturnType<typeof setInterval>;
    const made = cuttable(res, undefined, () => clearInterval(look));
    if (!made) return res;
    look = setInterval(() => void store.isSignedOut(login, iat).then((out) => out && made.cut(), () => {}), LOOK_MS);
    return made.res;
  }

  /**
   * The app's server Worker: its alto.server module, the build the client runs,
   * one stateless Worker per build, secrets revision, runtime version and user (the loader's key). It gets the app's
   * secrets as env, the verified user's id in the app (people.ts) as x-alto-user, and the network its
   * manifest lists plus Alto's AI gateway (Gateway, props.user). A call its person's shell didn't send (`fromShell`)
   * runs only a build whose network adds no host to what they allowed (server-network.ts). A call that says it
   * is from a file that is only shown (`cap`: its token's, or the page's own word, ROLE_CAP_HEADER) only reads: GET and HEAD, and no AI.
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
    const config = { compatibilityDate: COMPATIBILITY_DATE, compatibilityFlags: [...COMPATIBILITY_FLAGS], mainModule: "alto-server.js", limits: { cpuMs: LIMITS.cpuMs, subRequests: LIMITS.subRequests } };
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
    const target = new URL(`https://${claims.lbl}.apps.auiusercontent.com`);
    // Set, not resolved: a path that begins with "//" would name another host.
    target.pathname = path;
    target.search = url.search;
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
