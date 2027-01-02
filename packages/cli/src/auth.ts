/**
 * Sign-in. An inbox lives on a host, and the inbox's URL names it: the CLI signs in with that host and nobody else.
 * Every Alto host serves the same door for a CLI:
 * - the device grant (`/api/auth/device/*`) on the host's own origin; the person approves the code on the host's page, or
 *   for the Alto site on its sign-in server's (`approval`) (`aui-auth/cli` with the host's origin as client and app, and as audience, except on a personal host: `auth`);
 * - the issuer whose userinfo names the person: the one the host's `/.well-known/oauth-protected-resource` lists
 *   (RFC 9728, `authorization_servers`), else the host itself (a personal host is its own provider);
 * - `POST <host>/api/cloud/cli/token`, which trades the device access token for an app token for one actor.
 * Logins are kept in `~/.config/aui/credentials/` (0600), per issuer and host, and on a personal host per app (`auth`).
 * A login with accounts is bound to a key made at login (DPoP, RFC 9449; its private half in `~/.config/aui/keys/`):
 * each request carries a proof signed for it (`deviceHeaders`), and the cloud refuses that token without one, so a
 * copied token alone is no sign-in. A personal host binds them the same way (its own provider:
 * singleUserAuth, from host kit 28). An accounts login kept from before keys stays unbound until the next `login`; a personal host takes none without.
 * app tokens last an hour, so one is cached per inbox and replaced five minutes before it expires. The device access
 * token lasts ten minutes and is renewed with the refresh token, which rotates on every use; `guardRefresh` keeps a
 * renewal from ending a login it shouldn't.
 *
 * An inbox on this machine takes no sign-in: the entry names the member to act as.
 *
 * One module for every CLI that signs in with an Alto host: this one, the harvest CLI and Inbox
 * CLI (assistant-ui/inbox, which keeps an older copy). Change it here. It needs
 * nothing of its CLI but the config's folder, its JSON files and an inbox's entry (`configDir`, `readJson`, `writeJson`,
 * `BoardEntry`).
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { cli, defaultCredentialsFile } from "aui-auth/cli";
import { configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import { inconclusive } from "./exit.ts";
import { shellWord } from "./shell.ts";
import { DEFAULT_SITE, OLD_SITE, siteOf } from "./site.ts";
import { fetch, repeatable } from "./fetch.ts";

const REFRESH_BEFORE_MS = 5 * 60_000;
const CLI_PATH = "/api/cloud/cli/";

type Token = { token: string; expiresAt: number };
const tokensFile = () => join(configDir(), "tokens.json");
const cachedToken = (url: string): Token | undefined => readJson<Record<string, Token>>(tokensFile(), {})[url];
export function saveToken(url: string, token: Token | undefined): void {
  const all = readJson<Record<string, Token>>(tokensFile(), {});
  if (token) all[url] = token;
  else delete all[url];
  writeJson(tokensFile(), all);
}

const hostsFile = () => join(configDir(), "hosts.json");
/** Every host this CLI ever looked up for a sign-in, whatever that one was for. */
export const knownHosts = (): string[] => Object.keys(readJson<Record<string, unknown>>(hostsFile(), {}));
export const hostIssuer = (host: string): string | undefined => readJson<Record<string, { issuer: string }>>(hostsFile(), {})[host]?.issuer;
export function saveHostIssuer(host: string, issuer: string): void {
  const all = readJson<Record<string, { issuer: string }>>(hostsFile(), {});
  if (all[host]?.issuer === issuer) return;
  all[host] = { issuer };
  writeJson(hostsFile(), all);
}

export const isLoopback = (url: string) => {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
};

/** A host's origin from an inbox's URL, or from the host's own URL. */
export const hostOf = (url: string) => new URL(url).origin;

/** Inbox's app in Alto. */
export const BOARD_APP = "did:web:assistant-ui.com:apps:board";

/** The app a URL names: an actor's CLI URL's (`…/api/cloud/cli/app/<DID>/…`) or a page's (`/a/<DID>/…`). Any other names none. */
export function appNamed(url: string): string | undefined {
  const path = new URL(url).pathname;
  const named = /\/api\/cloud\/cli\/app\/([^/]+)/.exec(path) ?? /^\/a\/([^/]+)\//.exec(path);
  try {
    const did = named ? decodeURIComponent(named[1]!) : "";
    if (did.startsWith("did:")) return did;
  } catch {
    // Not a DID.
  }
  return undefined;
}

/** The app a URL is for: the one it names, else Inbox. */
const appIn = (url: string): string => appNamed(url) ?? BOARD_APP;

/** Whether one sign-in serves every app on a URL's host: it names another provider. A personal host has one for each app. */
export const oneForAll = (url: string): boolean => (hostIssuer(hostOf(url)) ?? hostOf(url)) !== hostOf(url);

/** Where a device access token becomes an app token: the CLI door beside the inbox's URL, else at the host's root. */
export function tokenRoute(url: string): string {
  const at = url.indexOf(CLI_PATH);
  return `${at >= 0 ? url.slice(0, at) : hostOf(url)}${CLI_PATH}token`;
}

/** Whether a server gave no answer: a rejected fetch, or a status that says nothing of what was asked (exit.ts inconclusive). */
const noAnswer = (response: Error | Response): response is Error | (Response & { ok: false }) =>
  response instanceof Error || inconclusive(response.status);

/**
 * The issuer a host names (RFC 9728), or the host itself when it names none. Checked again at each sign-in, which stops
 * after two tries without an answer. For a sign-in already kept (`signingIn` false) it tries once, and then takes the
 * host for this call alone. A body that isn't JSON after all (cut off on the way, or empty) is no answer here either. A
 * 403 still means the host itself, for a personal host behind a proxy that refuses this path.
 */
export async function discoverIssuer(host: string, fetcher: typeof fetch = fetch, signingIn = true): Promise<string> {
  const ask = async (): Promise<string | Error | Response> => {
    try {
      const response = await fetcher(`${host}/.well-known/oauth-protected-resource`, { headers: { accept: "application/json" } });
      if (noAnswer(response)) return response;
      if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return host;
      const named = ((await response.json()) as { authorization_servers?: unknown } | null)?.authorization_servers;
      const first = Array.isArray(named) && typeof named[0] === "string" && URL.canParse(named[0]) ? new URL(named[0]) : undefined;
      return first && (first.protocol === "https:" || (first.protocol === "http:" && isLoopback(first.href))) ? first.origin : host;
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  };
  let issuer = await ask();
  if (typeof issuer !== "string") {
    if (!signingIn) return host;
    await pause(REFRESH_RETRY_MS);
    issuer = await ask();
    if (typeof issuer !== "string") throw new Error(`No answer from ${host} about who signs people in (${lostWhy(issuer)}), so no sign-in was started. Try again.`);
  }
  saveHostIssuer(host, issuer);
  return issuer;
}

/** How long a renewal, or a sign-in's `discoverIssuer`, that got no answer waits before its one retry. */
const REFRESH_RETRY_MS = 1000;
/** The token endpoint's answers that end a login: the refresh token itself was refused. */
const REFUSALS = new Set(["invalid_grant", "invalid_token", "access_denied"]);
const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
/** Hosts whose renewal was refused in this process, so the next message can say so. */
const refusedHosts = new Set<string>();

function isRefresh(init?: RequestInit) {
  const body = init?.body;
  return (typeof body === "string" || body instanceof URLSearchParams) && new URLSearchParams(body.toString()).get("grant_type") === "refresh_token";
}

/**
 * The fetch a host's sign-in renews through. aui-auth forgets the stored login when a renewal is answered twice with a
 * 4xx that authical's `isAccessDenied` reads as the end of a login, and that takes in errors that say nothing of the
 * refresh token (`invalid_client`). And accounts revokes every one of the person's logins with this host when a spent
 * refresh token comes back after its 60-second grace. So:
 * - only an OAuth refusal (400 or 401 with `invalid_grant`, `invalid_token` or `access_denied`) reads as one; any other
 *   4xx (the host's own client refused, a route lost in a deploy, a proxy's page) answers as a 503, which keeps the login;
 * - a renewal that got no answer, or a 5xx, is tried once more a second later: inside the grace the same refresh token
 *   gets the same answer, so an answer lost on the way costs nothing.
 */
export function guardRefresh(host: string, fetcher: typeof fetch = fetch, sleep: (ms: number) => Promise<void> = pause): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isRefresh(init)) return fetcher(input, init);
    const once = () => fetcher(input, init).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
    let response = await once();
    if (response instanceof Error || response.status >= 500) {
      await sleep(REFRESH_RETRY_MS);
      response = await once();
    }
    if (response instanceof Error) throw response;
    if (response.ok) refusedHosts.delete(host);
    if (response.ok || noAnswer(response)) return response;
    const code = ((await response.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
    if ((response.status === 400 || response.status === 401) && typeof code === "string" && REFUSALS.has(code)) {
      refusedHosts.add(host);
      return response;
    }
    return Response.json(
      { error: "temporarily_unavailable", error_description: `${host} answered a renewal with ${response.status}${typeof code === "string" ? ` ${code}` : ""}.` },
      { status: 503 },
    );
  }) as typeof fetch;
}

const DEVICE_CODE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** The longest wait between two tries of a sign-in's poll that got no answer. */
const POLL_RETRY_MAX_MS = 30_000;
/** How long the profile read right after an approval keeps being tried: the approval is spent by then. */
const PROFILE_RETRY_MS = 120_000;

const isDevicePoll = (init?: RequestInit) => {
  const body = init?.body;
  return (typeof body === "string" || body instanceof URLSearchParams) && new URLSearchParams(body.toString()).get("grant_type") === DEVICE_CODE_GRANT;
};
const isProfileRead = (input: RequestInfo | URL, init?: RequestInit) =>
  (init?.method ?? "GET").toUpperCase() === "GET" && new URL(input instanceof Request ? input.url : String(input)).pathname.endsWith("/oauth2/userinfo");

/** Why a try got no answer, in a few words: the network's code (ECONNRESET, ETIMEDOUT…) or message, or the status. */
function lostWhy(lost: Error | Response): string {
  if (lost instanceof Response) return `it answered ${lost.status}`;
  const cause = (lost as { cause?: { code?: unknown; message?: unknown } }).cause;
  return String(cause?.code ?? cause?.message ?? (lost.name === "TimeoutError" ? "timed out" : lost.message));
}

/**
 * Whether a token endpoint's answer to a poll got lost on the way: no answer at all (a reset, a TLS handshake cut, a
 * timeout, a 5xx: `noAnswer`), or a 4xx that isn't an OAuth answer (a proxy's page, a route lost in a deploy). Only an
 * OAuth answer (pending, slow down, denied, expired, invalid) says where the sign-in stands.
 */
async function lostOnTheWay(response: Error | Response): Promise<boolean> {
  if (noAnswer(response)) return true;
  if (response.ok) return false;
  const code = ((await response.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
  return typeof code !== "string";
}

/**
 * The fetch a sign-in waits for its approval through. aui-auth's poll (authical's `wait`) ends at its first failed
 * request, and the code shown with it ends there too: one TLS connect dropped on the way lost a code the person was
 * about to approve. So a poll that got no answer (`lostOnTheWay`) says so in one line (`notice`), waits (1 s, doubling
 * up to 30 s) and reads as `authorization_pending`: the poll goes on with the same code, a fresh proof each time, until
 * the host answers for real (approved, denied, expired or invalid), the code's own time runs out, or the person stops it.
 * The profile read right after an approval is tried again the same way, for up to two minutes: the approval is spent.
 */
export function guardSignIn(host: string, fetcher: typeof fetch = fetch, sleep: (ms: number) => Promise<void> = pause, notice: (line: string) => void = (line) => void process.stderr.write(`${line}\n`)): typeof fetch {
  let wait = 1000;
  const once = (input: RequestInfo | URL, init?: RequestInit) => fetcher(input, init).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (isDevicePoll(init)) {
      const response = await once(input, init);
      if (!(await lostOnTheWay(response))) {
        wait = 1000;
        return response as Response;
      }
      if (response instanceof Response) await response.body?.cancel().catch(() => {});
      notice(`No answer from ${host} while waiting for the approval (${lostWhy(response)}). Trying again in ${Math.round(wait / 1000)} s; the code stays good until it expires.`);
      await sleep(wait);
      wait = Math.min(wait * 2, POLL_RETRY_MAX_MS);
      return Response.json({ error: "authorization_pending", error_description: "No answer: trying again." }, { status: 400 });
    }
    if (!isProfileRead(input, init)) return fetcher(input, init);
    const end = Date.now() + PROFILE_RETRY_MS;
    for (let pace = 1000; ; pace = Math.min(pace * 2, POLL_RETRY_MAX_MS)) {
      // Each try gets its own time: the signal the caller passed may have run out on the last one.
      const response = await once(input, { ...init, signal: AbortSignal.timeout(10_000) });
      if (!noAnswer(response)) return response;
      if (Date.now() + pace > end) {
        if (response instanceof Error) throw response;
        return response;
      }
      if (response instanceof Response) await response.body?.cancel().catch(() => {});
      notice(`Approved. No answer from ${host} reading who signed in (${lostWhy(response)}). Trying again in ${Math.round(pace / 1000)} s.`);
      await sleep(pace);
    }
  }) as typeof fetch;
}

/**
 * The fetch every `aui-auth/cli` sign-in of this CLI goes through (`auth`, and the host sign-in): its renewals
 * guarded (`guardRefresh`) and its wait for an approval kept going through lost connections (`guardSignIn`).
 */
export const signInFetch = (host: string, fetcher: typeof fetch = fetch, sleep?: (ms: number) => Promise<void>, notice?: (line: string) => void): typeof fetch =>
  guardRefresh(host, guardSignIn(host, fetcher, sleep, notice), sleep);

/** A sign-in kept on this machine (`aui-auth/cli`), its renewals run to their end (`unstoppable`): every one of this CLI's is made here. */
export function keptSignIn(options: Parameters<typeof cli>[0]): ReturnType<typeof cli> {
  const login = cli(options);
  return { ...login, token: () => unstoppable(() => login.token()), headers: (method, to) => unstoppable(() => login.headers(method, to)) };
}

/**
 * The sign-in (`aui-auth/cli`) for the host of a URL, and the app the URL names (`appIn`), the host's issuer as last
 * discovered (or discovered now). In the cloud one sign-in serves every app on the host. A host that is its own provider
 * (a personal host) signs a CLI in as an agent for one app, so there the CLI
 * keeps one sign-in per app and names the app as the grant's resource, which the host's approve page shows. The one
 * sign-in kept for such a host before still answers for an app that has none of its own, until it gets one (the host
 * refuses it for any app but its own: `bearer`). Signing out ends the sign-in that answers for the app; for the host
 * itself (Inbox's), the one kept for the whole host before too, since `signIns` names both by the host.
 */
export async function auth(url: string, fetcher: typeof fetch = fetch, sleep?: (ms: number) => Promise<void>, notice?: (line: string) => void) {
  const host = hostOf(url);
  const issuer = hostIssuer(host) ?? (await discoverIssuer(host, fetcher, false));
  const options = { issuer, clientId: host, app: host, fetch: signInFetch(host, fetcher, sleep, notice), ...(sleep && { sleep }) };
  if (issuer !== host) return keptSignIn({ ...options, audience: host });
  // A personal host: its own provider, one sign-in per app.
  const hostWide = keptSignIn({ ...options, audience: host });
  const app = appIn(url);
  const file = defaultCredentialsFile(issuer, `${host} ${app}`);
  const own = keptSignIn({ ...options, audience: app, file });
  const current = () => (existsSync(file) ? own : hostWide);
  return {
    login: (...args: Parameters<typeof own.login>) => own.login(...args),
    token: () => current().token(),
    headers: (method: string, to: string | URL) => current().headers(method, to),
    whoami: () => current().whoami(),
    logout: async () => {
      await current().logout();
      if (app === BOARD_APP) await hostWide.logout();
    },
  };
}

/**
 * Signs out of the host of a URL: at the Alto site itself first (a token copied from here works there for its hour
 * otherwise), then at the provider, which ends the sign-in, and here whatever those two answer. Answers what is still
 * open and where to end it; nothing when all of it is out.
 */
export async function signOut(url: string, fetcher: typeof fetch = fetch): Promise<string | undefined> {
  const host = hostOf(url);
  const login = await auth(url, fetcher);
  const issuer = hostIssuer(host) ?? host;
  const to = `${host}${CLI_PATH}sign-out`;
  let here = true;
  // A personal host checks each token against the sign-in itself.
  if (issuer !== host) {
    try {
      const headers = await login.headers("POST", to);
      // 401: out there already.
      if (headers) here = await repeatable(fetcher)(to, { method: "POST", headers }).then((res) => res.ok || res.status === 401);
    } catch {
      here = false;
    }
  }
  // The app tokens of its inboxes and attached files (tokens.json, by URL), an hour's each.
  for (const kept of Object.keys(readJson<Record<string, unknown>>(tokensFile(), {}))) if (hostOf(kept) === host) saveToken(kept, undefined);
  try {
    await login.logout();
  } catch (error) {
    // The provider knows no such sign-in (any more).
    if ((error as { code?: unknown }).code !== "unsupported_token_type") {
      return `${host} didn't confirm the end of this sign-in (${lostWhy(error instanceof Error ? error : new Error(String(error)))}). It is gone from this machine; end it at ${issuer === host ? host : `${issuer}/account`} too.`;
    }
  }
  return here ? undefined : `${host} didn't confirm the sign-out: a token copied from this machine could still work there for up to an hour.`;
}

export const userName = (user: unknown) => {
  const u = (user ?? {}) as Record<string, unknown>;
  return String(u.name ?? u.email ?? u.sub ?? "?");
};

/**
 * Where the person approves a sign-in `host` started, and its code, as this CLI says them. The page is the host's own.
 * Only the Alto site's (or a site's on this machine, or ALTO_SITE's) may be on the sign-in server it names, accounts: any
 * other host could name that server too, and hand out a code of a sign-in somebody else waits for.
 */
export function approval(host: string, authorization: unknown): { page: string; code: string } {
  const a = (authorization ?? {}) as Record<string, unknown>;
  const given = String(a.verificationUriComplete ?? a.verification_uri_complete ?? a.verificationUri ?? a.verification_uri);
  const code = String(a.userCode ?? a.user_code);
  const page = URL.canParse(given) ? new URL(given) : undefined;
  if (!page || !/^[A-Za-z0-9-]{4,32}$/.test(code)) throw new Error(`${host} started a sign-in without a page and a code to approve it with. Nothing was signed in.`);
  const named = [DEFAULT_SITE, OLD_SITE, hostOf(siteOf())].includes(host) || isLoopback(host) ? hostIssuer(host) : undefined;
  if (page.origin !== host && page.origin !== named) throw new Error(`${host} wants this sign-in approved at ${page.origin}, which isn't its own page. Don't approve a code for it there: it could sign somebody else in as you. Nothing was signed in.`);
  return { page: `${page.origin}${page.pathname}${page.search}`, code };
}

/**
 * Signs in with the host of a URL, for the app it names (`auth`): the host's issuer is looked up again, then the device
 * grant runs on the host's origin, and `say` gets the link and the code to approve, a line for each poll that got no
 * answer (`guardSignIn`: the same code is polled again until it expires), then who signed in. The inbox
 * command's `alto inbox login` and the harvest CLI's `harvest login` (Alto's) both run this.
 */
export async function signIn(url: string, say: (line: string) => void): Promise<void> {
  const host = hostOf(url);
  await discoverIssuer(host);
  const user = await (await auth(url, fetch, undefined, say)).login((authorization) => {
    const { page, code } = approval(host, authorization);
    say(`Open ${page} and confirm the code ${code}. Waiting…`);
  });
  say(`Signed in to ${host}${user ? ` as ${userName(user)}` : ""}.`);
}

/**
 * What to sign in at for a URL (`alto inbox login <it>`): its host, where one sign-in serves every app (a host that names
 * another provider) or for Inbox; else, on a personal host, the CLI URL of the app the sign-in is for.
 */
export function signInAt(url: string): string {
  const host = hostOf(url);
  return oneForAll(url) || appIn(url) === BOARD_APP ? host : appAt(host, appIn(url));
}

/** An app's CLI URL on a host, with no file: what a sign-in for that app alone is named by. */
const appAt = (host: string, app: string) => `${host}${CLI_PATH}app/${encodeURIComponent(app)}`;

/** The command that signs in at an address (`signInAt`, or a host): every message that says to sign in names it through this. */
export const loginCommand = (at: string): string => `alto login ${shellWord(at)}`;

/**
 * Every sign-in kept on this machine, as `signInAt` names it: each host this CLI has looked up (hosts.json) whose login
 * is on disk, and on a personal host each app's (`auth`). A host sign-in for host actions is none of these.
 */
export function signIns(): string[] {
  const found = new Set<string>();
  for (const [host, { issuer }] of Object.entries(readJson<Record<string, { issuer: string }>>(hostsFile(), {}))) {
    const file = defaultCredentialsFile(issuer, host);
    if (existsSync(file)) found.add(host);
    if (issuer !== host || !existsSync(dirname(file))) continue;
    const own = `${host} ${host} `;
    for (const name of readdirSync(dirname(file))) {
      let key = "";
      try {
        key = decodeURIComponent(name);
      } catch {
        // Not a name aui-auth gives a login.
      }
      if (!key.startsWith(`${own}did:`) || !key.endsWith(".json")) continue;
      const app = key.slice(own.length, -".json".length);
      found.add(app === BOARD_APP ? host : appAt(host, app));
    }
  }
  return [...found];
}

/** Renewals under way at once share this: the first takes the signals, the last gives them back. */
let running = 0;
let caught: NodeJS.Signals | undefined;
/**
 * A signal that comes while a renewal runs, one listener each. It runs before the command's own listeners, so it counts
 * them as they are when the signal arrives: with none beside it the signal would have ended the process, and is kept for
 * the renewal's end. A command's own listener may be gone by its second Ctrl-C (`process.once`), so this never goes by
 * who listened when the renewal started.
 */
const HOLDS = (["SIGINT", "SIGTERM", "SIGHUP"] as const).map((signal) => ({ signal, hold: () => void (process.listenerCount(signal) === 1 && (caught ??= signal)) }));

/**
 * Runs a renewal to the end even if the process is asked to stop meanwhile: a refresh token spent at accounts but not
 * yet saved here would come back later, after the grace, and end every login the person has with the host. A signal
 * nobody else took is delivered once the new tokens are on disk.
 */
export async function unstoppable<T>(work: () => Promise<T>): Promise<T> {
  if (!running++) {
    caught = undefined;
    for (const { signal, hold } of HOLDS) process.prependListener(signal, hold);
  }
  try {
    return await work();
  } finally {
    if (!--running) {
      for (const { signal, hold } of HOLDS) process.off(signal, hold);
      if (caught) process.kill(process.pid, caught);
    }
  }
}

export class SignedOut extends Error {
  readonly signInAt?: string;
  constructor(
    at?: string,
    message = at
      ? `Not signed in to ${at}. Run: ${loginCommand(at)}`
      : `Not signed in. Run: alto login`,
  ) {
    super(message);
    this.signInAt = at;
  }
}

function refusedSignIn(url: string, reason: string): SignedOut {
  const at = signInAt(url);
  return new SignedOut(at, `${reason} ${loginCommand(at)}`);
}

/** Signed out because the host refused to renew the login just now. */
const ended = (url: string) =>
  refusedSignIn(url, `${hostOf(url)} ended this sign-in: it refused to renew it. Sign in again:`);

/**
 * The headers that carry the device login (`auth`) on one request, `method` to `to`, renewed when due: `DPoP` and a
 * proof signed for that request when the login is bound to a key, else `Bearer`. A proof is good once: ask for each.
 */
export async function deviceHeaders(url: string, method: string, to: string | URL, fetcher: typeof fetch = fetch, sleep?: (ms: number) => Promise<void>): Promise<Record<string, string>> {
  const login = await auth(url, fetcher, sleep);
  const headers = await login.headers(method, to);
  if (!headers) throw refusedHosts.has(hostOf(url)) ? ended(url) : new SignedOut(signInAt(url));
  return headers;
}

/** The Authorization header's value for an inbox. */
export async function bearer(entry: BoardEntry, fetcher: typeof fetch = fetch, sleep?: (ms: number) => Promise<void>): Promise<string> {
  if (entry.dev !== undefined) {
    if (!isLoopback(entry.url)) throw new Error("A development sign-in only works for an inbox on this machine.");
    return `dev:${entry.dev}`;
  }
  const cached = cachedToken(entry.url);
  if (cached && cached.expiresAt - REFRESH_BEFORE_MS > Date.now()) return cached.token;
  const host = hostOf(entry.url);
  const route = tokenRoute(entry.url);
  const response = await repeatable(fetcher)(route, {
    method: "POST",
    headers: { ...(await deviceHeaders(entry.url, "POST", route, fetcher, sleep)), "content-type": "application/json" },
    body: JSON.stringify({ url: entry.url }),
  });
  if (response.status === 401) throw refusedSignIn(entry.url, `${host} refused your sign-in. Run:`);
  // A personal host's sign-in is for one app: the one kept for the host before may be another app's.
  if (response.status === 403 && ((await response.clone().json().catch(() => null)) as { error?: unknown } | null)?.error === "wrong-app") {
    throw refusedSignIn(entry.url, `Not signed in to ${host} for this app. Run:`);
  }
  if (!response.ok) throw new Error(`${host} refused a token for this file (${response.status}): ${(await response.text()).slice(0, 200)}`);
  const body = (await response.json()) as { token?: string; expiresAt?: number | string; expires_in?: number };
  if (!body.token) throw new Error(`${host}'s token answer has no token.`);
  const expiresAt = typeof body.expiresAt === "number" ? body.expiresAt : typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Date.now() + (body.expires_in ?? 3600) * 1000;
  saveToken(entry.url, { token: body.token, expiresAt });
  return body.token;
}

/** Forgets every cached token: one may be left of a sign-in that ended by itself. */
export const forgetTokens = () => writeJson(tokensFile(), {});

/** Forget a cached token (after a 401, so the next call trades for a new one). */
export const forgetToken = (entry: BoardEntry) => saveToken(entry.url, undefined);
