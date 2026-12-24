// Agents: programs the owner lets into the files of one app here, through those files' MCP servers. Each signs in as
// Alto's CLI does with any host (packages/cli/src/auth.ts): it shows a code, the owner approves it on /device with their
// password, and the login it gets, bound to its own key, trades for the app token its calls to a file carry. The sign-in
// itself is the kit's singleUserAuth over altod.sqlite; this is what altod puts around it. A login names one app, and is
// good for its files' /agent and /mcp alone (server.ts agentCall).
import { bundleForDownload } from "./bundles.ts";
import { hostKey } from "./dbat.ts";
import { sha256 } from "./dpop.ts";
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
import { errorPage, escape, page, readCapped, seeOther, shell, type SignIn } from "./signin.ts";
import type { Store } from "./store.ts";
import { cleanText, shownName } from "../../../workers/dashboard/src/lib/shown-name.ts";

const DEVICE_PATH = "/device";
const MAX_BODY = 16 * 1024;
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** How long an approved code waits for its agent, which asks every 2 seconds: as long as a shell's (signin.ts CODE_MS). No list shows it until then. */
const CLAIM_MS = 60_000;
const NO_CODE = "No sign-in is waiting with that code. It may have been used already, or run out: a code lasts 10 minutes.";

/** What altod reads of a code singleUserAuth keeps, by its device code's hash. */
interface Code {
  approved?: unknown;
  expiresAt: number;
}

/** Who a request to a file is from: the owner's agent `agent`, for the files of `app`, while `live()`. */
export interface AgentCaller {
  app: string;
  agent: string;
  live: () => boolean;
}

/** A sign-in waiting for the owner: its code, the app it is for and what that is called, and where the device says it is. */
interface Waiting {
  code: string;
  app: string;
  name: string;
  device: string | undefined;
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
          if (k === "auth:devices") for (const d of Object.values(v as Record<string, Code>)) if (d.approved) d.expiresAt = Math.min(d.expiresAt, now() + CLAIM_MS);
          store.keepAgentRecord(password, k, v as Record<string, unknown>, seen(k));
          known.delete(k);
        },
      };
      made = { password, auth: singleUserAuth({ origin, user: { id, name }, store: records, now, verificationUri: `${origin}${DEVICE_PATH}` }) };
    }
    return made.auth;
  }

  /**
   * Why singleUserAuth isn't asked, or undefined. The code before the proof, as for a shell (signin.ts token): only a
   * login the owner approved gets as far as the proofs this host remembers, so a stranger can't fill that memory.
   */
  async function refused(path: string, form: URLSearchParams, proof: boolean): Promise<string | undefined> {
    if (path === "/api/auth/device/code") {
      if (agentScopes(form.get("scope"))?.length !== 0) return "invalid_scope";
      return parseDid(form.get("resource")) ? undefined : "invalid_target";
    }
    if (path !== "/api/auth/device/token") return undefined;
    if (form.get("grant_type") === DEVICE_GRANT) {
      const waiting = store.meta<Record<string, Code>>("auth:devices")?.[await sha256(form.get("device_code") ?? "")];
      if (!waiting || waiting.expiresAt <= now()) return "expired_token";
      if (!waiting.approved) return "authorization_pending";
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
      const why = await refused(new URL(request.url).pathname, new URLSearchParams(body), request.headers.has("dpop"));
      if (why) return oauthError(why);
      asked = new Request(request.url, { method: "POST", headers: request.headers, body });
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

  /** The sign-in a typed code is for, or the page that says why none can be approved. */
  async function waitingFor(typed: string | null): Promise<Waiting | Response> {
    const letters = (typed ?? "").toUpperCase().replace(/[^A-Z]/g, "");
    if (!letters) return page(200, codePage());
    const code = `${letters.slice(0, 4)}-${letters.slice(4)}`;
    const waiting = await auth().pending(code);
    if (!waiting?.app) return page(404, codePage(NO_CODE));
    const name = await nameOf(waiting.app);
    if (name === undefined) return page(404, errorPage(`This sign-in is for ${waiting.app}, an app this host keeps no files of. Open a file of it here in Alto first.`));
    return { code, app: waiting.app, name, device: waiting.deviceName };
  }

  /** What /device answers someone who isn't signed in here, whatever the code: nothing about it. */
  async function signedOut(request: Request, code: string | null): Promise<Response | undefined> {
    if (await o.sessions.current(request)) return undefined;
    const back = `${DEVICE_PATH}${code ? `?${new URLSearchParams({ user_code: code.slice(0, 32) })}` : ""}`;
    return seeOther(`${origin}/login?${new URLSearchParams({ return: back })}`, []);
  }

  /** GET /device: what a code is for, for the owner. */
  async function ask(request: Request): Promise<Response> {
    const code = new URL(request.url).searchParams.get("user_code");
    const out = await signedOut(request, code);
    if (out) return out;
    const waiting = await waitingFor(code);
    return waiting instanceof Response ? waiting : page(200, approvePage(waiting, "agent"));
  }

  /** POST /device: the owner approves it, with their password. */
  async function approve(request: Request): Promise<Response> {
    // Only this host's own page posts here: a form on another site can't approve anything.
    if (request.headers.get("origin") !== origin) return page(403, errorPage("This answer didn't come from this host's own page."));
    const form = new URLSearchParams(await readCapped(request, MAX_BODY));
    const out = await signedOut(request, form.get("user_code"));
    if (out) return out;
    // Before the password is checked: should it change meanwhile, this one can approve nothing.
    const signIn = auth();
    const waiting = await waitingFor(form.get("user_code"));
    if (waiting instanceof Response) return waiting;
    const agent = (form.get("agent") ?? "").trim();
    if (!AGENT_NAME.test(agent)) return page(400, approvePage(waiting, agent, "Name it with up to 32 lowercase letters, digits and dashes, starting with a letter."));
    const wrong = await o.signIn.wrongPassword(request, form.get("password"), store.owner()!.password);
    if (wrong) return page(wrong.status, approvePage(waiting, agent, wrong.error));
    if (!(await signIn.approve(waiting.code, { agent, app: waiting.app }))) return page(404, codePage(NO_CODE));
    o.log(`agent ${agent} may use ${waiting.app}${waiting.device ? `, from a device that says it is ${waiting.device}` : ""}`);
    return page(200, shell("Approved · altod", `<p class="label">altod / Agents</p><h1>Approved.</h1><p><b>${agent}</b> can use this app's files on this host. Go back to where it showed the code.</p><p class="site">${escape(waiting.app)}</p>`));
  }

  return {
    route,
    token,
    caller,
    ask,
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

function codePage(error?: string): string {
  return shell(
    "Sign an agent in · altod",
    `<p class="label">altod / Agents</p>
    <h1>Sign an agent in.</h1>
    <form method="get" action="${DEVICE_PATH}">
      <label for="user_code">The code it shows</label>
      <input id="user_code" name="user_code" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="XXXX-XXXX" autofocus>
      ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ""}
      <div class="row"><button class="yes" type="submit">Continue</button></div>
    </form>`,
  );
}

/**
 * The app's name and the device's are their own words: each quoted, isolated (bdi) and last in its paragraph, so a quote
 * mark in one can't pass what follows it off as this page's. The code and the DID, which say what is asked, have lines of their own.
 */
function approvePage(w: Waiting, agent: string, error?: string): string {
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
      <input type="hidden" name="user_code" value="${w.code}">
      <label for="agent">A name for this agent</label>
      <input id="agent" name="agent" value="${escape(agent)}" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="32">
      <label for="password">The host's password</label>
      <input id="password" name="password" type="password" autocomplete="current-password" autofocus>
      ${error ? `<p class="error" role="alert">${escape(error)}</p>` : ""}
      <div class="row"><button class="yes" type="submit">Approve</button></div>
    </form>`,
  );
}
