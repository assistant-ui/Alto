// Agents: programs the owner lets into the files of one app here, through those files' MCP servers. Each signs in as
// Alto's CLI does with any host (packages/cli/src/auth.ts): it shows a link and a code, the owner approves it on /device
// with their password, and the login it gets, bound to its own key, trades for the app token its calls to a file carry.
// The sign-in itself is the kit's singleUserAuth over altod.sqlite; this is what altod puts around it. A login names one
// app, and is good for its files' /agent and /mcp alone (server.ts agentCall).
import { randomBytes, randomInt } from "node:crypto";
import { bundleForDownload } from "./bundles.ts";
import { hostKey } from "./dbat.ts";
import { b64url, sha256 } from "./dpop.ts";
import {
  AGENT_NAME,
  OriginError,
  TOKEN_LIFETIME_S,
  TokenError,
  agentScopes,
  bundleFile,
  checkShell,
  cliUrlApp,
  importSigningKey,
  importVerifyingKey,
  labelForId,
  mintAppToken,
  parseDid,
  singleUserAuth,
  verifyAppToken,
  type AppTokenClaims,
  type SingleUserAuth,
} from "./kit.ts";
import type { Sessions } from "./session.ts";
import { errorPage, escape, page, readCapped, sealer, seeOther, shell, type SignIn } from "./signin.ts";
import type { Store } from "./store.ts";
import { cleanText, shownName } from "../../../workers/dashboard/src/lib/shown-name.ts";

const DEVICE_PATH = "/device";
const MAX_BODY = 16 * 1024;
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** How long a request waits for the owner. */
const REQUEST_MS = 10 * 60_000;
/** How long an approved one then waits for its agent, which asks every 2 seconds: as long as a shell's (signin.ts CODE_MS). No list shows it until then. */
const CLAIM_MS = 60_000;
/** A code's letters: none that reads as another, or makes a word (workers/cloud/oauth.ts newUserCode). */
const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const NO_REQUEST = "No sign-in is waiting here. Open the whole link your agent shows: it is good for 10 minutes.";

/** What an agent asks for, in the link it shows, signed by this process (signin.ts sealer): nothing of it is kept until the owner approves. */
interface Asked {
  /** The hash of the device code its agent asks with. */
  id: string;
  code: string;
  app: string;
  device?: string;
  expires: number;
}

/** An approved request: singleUserAuth's own code for it, undefined when it wouldn't approve one, and until when its agent may use it. */
interface Approved {
  agent: string;
  code: Promise<string | undefined>;
  until: number;
  expires: number;
}

/** Who a request to a file is from: the owner's agent `agent`, for the files of `app`, while `live()`. */
export interface AgentCaller {
  app: string;
  agent: string;
  live: () => boolean;
}

export type Agents = Awaited<ReturnType<typeof createAgents>>;

const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
const fail = (status: number, error: string, message: string) => answer({ error, message }, status);
const oauthError = (error: string, status = 400) => answer({ error, error_description: error }, status);

/** Sent by a browser: an Origin, fetch metadata or a cookie. An agent sends none, so no page can use its sign-in (the cloud's rule, workers/dashboard/worker.ts). */
const fromBrowser = ({ headers }: Request) => ["origin", "sec-fetch-site", "cookie"].some((h) => headers.has(h));
/** An agent's request once its sign-in is over. */
export const signInEnded = () => fail(401, "bad-token", "This sign-in has ended.");
const browserRefused = () => fail(403, "browser", "This route is for agents signed in with Alto's CLI, not for a browser.");

export async function createAgents(o: { store: Store; dataDir: string; origin: string; sessions: Sessions; signIn: SignIn; now: () => number; log: (line: string) => void }) {
  const { store, origin, now } = o;
  // The key app tokens are signed with: apart from the one for apps' own tokens (dbat.ts).
  const kept = await hostKey(store, "app-token-key");
  const signing = await importSigningKey(kept.kid, kept.privateJwk);
  const verifying = await importVerifyingKey(kept.kid, kept.publicJwk);

  let made: { password: string; auth: SingleUserAuth } | undefined;
  /**
   * The kit's sign-in, made for the owner's password. `altod passwd` runs in another process and ends every login and
   * code: from then on the one made for the old password reads nothing and keeps nothing (store.ts agentRecord).
   */
  function auth(): SingleUserAuth {
    const { id, name, password } = store.owner()!;
    if (made?.password !== password) {
      // What each record held when it was read, until the next write of it: singleUserAuth changes one at a time.
      const known = new Map<string, Set<string>>();
      const seen = (k: string) => known.get(k) ?? known.set(k, new Set()).get(k)!;
      const records = {
        get<T>(k: string) {
          const v = store.agentRecord<T>(password, k);
          for (const entry of Object.keys(v ?? {})) seen(k).add(entry);
          return v;
        },
        put(k: string, v: unknown) {
          store.keepAgentRecord(password, k, v as Record<string, unknown>, seen(k));
          known.delete(k);
        },
      };
      made = { password, auth: singleUserAuth({ origin, user: { id, name }, store: records, now }) };
    }
    return made.auth;
  }

  // Two keys, so neither passes as the other.
  const requests = sealer<Asked>(now);
  const deviceCodes = sealer<{ expires: number; nonce: string }>(now);
  /** The approved requests, by id, until they'd have expired: only the owner adds one. */
  const approved = new Map<string, Approved>();

  /** POST /api/auth/device/code: a sign-in for one app's files. Anyone may ask, so altod keeps nothing of it, and no number of them keeps another out. */
  async function ask(form: URLSearchParams): Promise<Response> {
    const app = form.get("resource") ?? "";
    if (agentScopes(form.get("scope"))?.length !== 0) return oauthError("invalid_scope");
    if (app.length > 512 || !parseDid(app)) return oauthError("invalid_target");
    const expires = now() + REQUEST_MS;
    const deviceCode = deviceCodes.seal({ expires, nonce: b64url(randomBytes(32)) });
    const letters = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    const code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
    const device = cleanText(form.get("device_name"), 64);
    const request = requests.seal({ id: await sha256(deviceCode), code, app, ...(device ? { device } : {}), expires });
    const at = `${origin}${DEVICE_PATH}`;
    return answer({ device_code: deviceCode, user_code: code, verification_uri: at, verification_uri_complete: `${at}?request=${request}`, expires_in: REQUEST_MS / 1000, interval: 2 });
  }

  /**
   * POST /api/auth/device/token: why singleUserAuth isn't asked, or undefined, with `form` naming its own code for an
   * approved request. The code before the proof, as for a shell (signin.ts token): only a login the owner approved gets
   * as far as the proofs this host remembers, so a stranger can't fill that memory.
   */
  async function refused(form: URLSearchParams, proof: boolean): Promise<string | undefined> {
    if (form.get("grant_type") === DEVICE_GRANT) {
      const deviceCode = form.get("device_code") ?? "";
      const claim = approved.get(await sha256(deviceCode));
      if (!claim) return deviceCodes.open(deviceCode) ? "authorization_pending" : "expired_token";
      const code = await claim.code;
      if (!code) return "authorization_pending";
      if (claim.until <= now()) return "expired_token";
      form.set("device_code", code);
    } else {
      const hash = await sha256(form.get("refresh_token") ?? "");
      if (!store.logins(now()).some((l) => l.refresh === hash)) return "invalid_grant";
    }
    // singleUserAuth still takes a CLI from before logins had keys. This host never had one.
    return proof ? undefined : "invalid_dpop_proof";
  }

  /** /api/auth/*: the device sign-in and who a login is (singleUserAuth), for an app login only. */
  async function route(request: Request): Promise<Response> {
    if (fromBrowser(request)) return browserRefused();
    let asked = request;
    if (request.method === "POST") {
      const body = await readCapped(request, MAX_BODY);
      if (body === undefined) return oauthError("invalid_request", 413);
      const form = new URLSearchParams(body);
      const { pathname } = new URL(request.url);
      if (pathname === "/api/auth/device/code") return ask(form);
      const proof = request.headers.get("dpop");
      const why = pathname === "/api/auth/device/token" ? await refused(form, proof !== null) : undefined;
      if (why) return oauthError(why);
      asked = new Request(request.url, { method: "POST", headers: proof === null ? {} : { dpop: proof }, body: form });
    }
    return (await auth().handle(asked)) ?? fail(404, "not-found", "Not a route of this host.");
  }

  /** POST /api/cloud/cli/token: a login, with its key's proof, for the app token its calls to a file carry, as the cloud trades it (workers/cloud/shell-entry.ts). */
  async function token(request: Request): Promise<Response> {
    if (fromBrowser(request)) return browserRefused();
    const person = await auth().verifyRequest(request);
    if (!person) return fail(401, "signed-out", "Send this host's device login, with a proof from its key.");
    let named: { app?: unknown; url?: unknown } | null;
    try {
      named = JSON.parse((await readCapped(request, MAX_BODY)) ?? "") as typeof named;
    } catch {
      named = null;
    }
    const app = typeof named?.app === "string" ? named.app : typeof named?.url === "string" ? cliUrlApp(named.url) : undefined;
    if (!app || !parseDid(app)) return fail(400, "bad-did", "Name the app by its DID ({ app }) or a live file's CLI URL ({ url }).");
    if (person.login.app !== app) return fail(403, "wrong-app", "This sign-in is for another app.");
    const { token, claims } = await mintAppToken(signing, { sub: person.id, aud: app, lbl: await labelForId(app), via: "cli", sid: person.login.id }, now());
    return answer({ token, user: person.id, app, exp: claims.exp, expiresAt: claims.exp * 1000, lifetime: TOKEN_LIFETIME_S });
  }

  /** Who a request to a file is from, by its app token: good while the token and its login last, and never from a browser. Else the refusal. */
  async function caller(request: Request): Promise<AgentCaller | Response> {
    if (fromBrowser(request)) return browserRefused();
    let claims: AppTokenClaims;
    try {
      claims = await verifyAppToken(/^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "", [verifying], now());
      await checkShell(request, claims, []);
    } catch (e) {
      if (!(e instanceof TokenError || e instanceof OriginError)) throw e;
      return fail(401, "bad-token", "Send this host's app token for the file, as a bearer.");
    }
    const login = () => (claims.exp * 1000 > now() ? store.logins(now()).find((l) => l.id === claims.sid) : undefined);
    const found = login();
    if (!found || found.app !== claims.aud || claims.sub !== store.owner()!.id) return signInEnded();
    return { app: claims.aud, agent: found.agent, live: () => login() !== undefined };
  }

  /** The app's name as Alto shows it, from the signed manifest of the build of it kept last. Undefined when this host keeps none. */
  async function nameOf(did: string): Promise<string | undefined> {
    const build = store.newestBuild(did);
    if (!build) return undefined;
    const bundle = await bundleForDownload(o, build.hash);
    const bytes = bundle && new Uint8Array(await bundle.arrayBuffer());
    const text = (path: string) => new TextDecoder().decode(bytes && bundleFile(bytes, path.replace(/^\/+/, "")));
    // The manifest its page links, or where one is by default. A tag at a time: the page is the app's, and may be made to be slow to search.
    const link = text("index.html").match(/<link\b[^<>]*>/gi)?.find((tag) => /\srel\s*=\s*["']?manifest\b/i.test(tag)) ?? "";
    let manifest: { name?: unknown; short_name?: unknown } | undefined;
    try {
      manifest = JSON.parse(text(/\shref\s*=\s*["']?([^"'\s>]+)/i.exec(link)?.[1] ?? "manifest.webmanifest")) ?? undefined;
    } catch {
      // None that reads: "This app", beside its DID.
    }
    return shownName(cleanText(manifest?.short_name, 80) ?? cleanText(manifest?.name, 80) ?? "", did);
  }

  /** The request in a link, with its app's name, or the page that says why it can't be approved. */
  async function askedIn(link: string | null): Promise<(Asked & { link: string; name: string }) | Response> {
    const asked = link ? requests.open(link) : undefined;
    if (!link || !asked) return page(404, errorPage(NO_REQUEST));
    const name = await nameOf(asked.app);
    if (name === undefined) return page(404, errorPage(`This sign-in is for ${asked.app}, an app this host keeps no files of. Open a file of it here in Alto first.`));
    return { ...asked, link, name };
  }

  /** What /device answers someone who isn't signed in here, whatever the link: nothing about it. */
  async function signedOut(request: Request, link: string | null): Promise<Response | undefined> {
    if (await o.sessions.current(request)) return undefined;
    const back = `${DEVICE_PATH}${link ? `?${new URLSearchParams({ request: link })}` : ""}`;
    return seeOther(`${origin}/login?${new URLSearchParams({ return: back })}`, []);
  }

  /** GET /device: what a link asks for, for the owner. */
  async function show(request: Request): Promise<Response> {
    const link = new URL(request.url).searchParams.get("request");
    const out = await signedOut(request, link);
    if (out) return out;
    const asked = await askedIn(link);
    if (asked instanceof Response) return asked;
    const claim = approved.get(asked.id);
    return page(200, claim && (await claim.code) ? approvedPage(claim.agent, asked.app) : approvePage(asked, "agent"));
  }

  /** Has singleUserAuth make a code for a request and approve it, all at once: the code its agent's own stands for from then on. */
  async function approveIn(signIn: SingleUserAuth, asked: Asked, agent: string): Promise<string | undefined> {
    try {
      const body = new URLSearchParams({ resource: asked.app, ...(asked.device ? { device_name: asked.device } : {}) });
      const made = await signIn.handle(new Request(`${origin}/api/auth/device/code`, { method: "POST", body }));
      const { device_code, user_code } = (await made!.json()) as { device_code?: string; user_code?: string };
      if (!user_code || !(await signIn.approve(user_code, { agent, app: asked.app }))) throw new Error("the password changed, or 20 approved sign-ins are waiting for their agents");
      o.log(`agent ${agent} may use ${asked.app}${asked.device ? `, from a device that says it is ${asked.device}` : ""}`);
      return device_code;
    } catch (e) {
      o.log(`could not approve an agent: ${(e as Error).message}`);
      return undefined;
    }
  }

  /** POST /device: the owner approves it, with their password. */
  async function approve(request: Request): Promise<Response> {
    // Only this host's own page posts here: a form on another site can't approve anything.
    if (request.headers.get("origin") !== origin) return page(403, errorPage("This answer didn't come from this host's own page."));
    const form = new URLSearchParams(await readCapped(request, MAX_BODY));
    const out = await signedOut(request, form.get("request"));
    if (out) return out;
    // Before the password is checked: should it change meanwhile, this one can approve nothing.
    const signIn = auth();
    const asked = await askedIn(form.get("request"));
    if (asked instanceof Response) return asked;
    const agent = (form.get("agent") ?? "").trim();
    if (!AGENT_NAME.test(agent)) return page(400, approvePage(asked, agent, "Name it with up to 32 lowercase letters, digits and dashes, starting with a letter."));
    const wrong = await o.signIn.wrongPassword(request, form.get("password"), store.owner()!.password);
    if (wrong) return page(wrong.status, approvePage(asked, agent, wrong.error));
    // Once per request: a double click's second try gets the first one's answer.
    let claim = approved.get(asked.id);
    if (!claim) {
      for (const [id, a] of approved) if (a.expires <= now()) approved.delete(id);
      claim = { agent, code: approveIn(signIn, asked, agent), until: now() + CLAIM_MS, expires: asked.expires };
      approved.set(asked.id, claim);
    }
    if (await claim.code) return page(200, approvedPage(claim.agent, asked.app));
    approved.delete(asked.id);
    return page(503, approvePage(asked, agent, "This host couldn't approve it just now; its log says why. Try again."));
  }

  return {
    route,
    token,
    caller,
    show,
    approve,
    /** GET /logins' list, as the shell reads it (host-client.ts HostLogin). altod keeps no record of what each did. */
    list: () => store.logins(now()).map(({ id, agent, app, device, at, used }) => ({ id, agent, app, device, at, used, actions: [] })),
    /** DELETE /logins/<id>. */
    end(id: string): boolean {
      const there = /^[A-Za-z0-9_-]{16}$/.test(id) && store.endLogin(id);
      if (there) o.log(`agent sign-in ${id} was ended from Alto`);
      return there;
    },
  };
}

function approvedPage(agent: string, app: string): string {
  return shell("Approved · altod", `<p class="label">altod / Agents</p><h1>Approved.</h1><p><b>${agent}</b> can use this app's files on this host. Go back to where it showed the code.</p><p class="site">${escape(app)}</p>`);
}

/**
 * The app's name and the device's are their own words: each quoted, isolated (bdi) and last in its paragraph, so a quote
 * mark in one can't pass what follows it off as this page's. The code and the DID, which say what is asked, have lines of their own.
 */
function approvePage(w: Asked & { link: string; name: string }, agent: string, error?: string): string {
  return shell(
    "Approve an agent · altod",
    `<p class="label">altod / Agents</p>
    <h1>Let an agent use one app's files?</h1>
    <p class="site">${w.code}</p>
    <p>Only if you started this yourself and it shows this same code. A code someone sent you lets them in. ${w.device ? `Nobody checked what the device calls itself: “<b><bdi>${escape(w.device)}</bdi></b>”` : "The device didn't say what it is."}</p>
    <p class="site">${escape(w.app)}</p>
    <p>This app calls itself “<b><bdi>${escape(w.name)}</bdi></b>”</p>
    <p>The agent can read and change every file of this app on this host as you, also ones made later. That lasts until you end it, in Alto's Manage accounts or with <b>altod revoke</b>, or it goes unused for 30 days.</p>
    <form method="post" action="${DEVICE_PATH}">
      <input type="hidden" name="request" value="${escape(w.link)}">
      <label for="agent">A name for this agent</label>
      <input id="agent" name="agent" value="${escape(agent)}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="32">
      <label for="password">The host's password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" autofocus>
      ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ""}
      <div class="row"><button class="yes" type="submit">Approve</button></div>
    </form>`,
  );
}
