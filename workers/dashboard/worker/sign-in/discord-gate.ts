// Alto's Discord gate: while ALTO_DISCORD_GATE is "1" (wrangler.jsonc and wrangler.alto.jsonc), anyone may sign up, and
// someone signed in uses Alto only once their account is linked to a Discord account that is in Alto's Discord server.
// Signed out is a guest's Alto, on the device, with no gate. The cloud keeps the links and asks Discord
// (its own part of the gate says how); this file is the browser's side: the gate page, Join with Discord and
// Discord's callback.
//
//   GET /api/auth/discord/start?return=<path>   Join with Discord: to Discord's consent page (signed out: sign in first;
//                                               in already: straight to <path>). &other: to pick another Discord account
//   GET /api/auth/discord/callback?code&state   Discord's answer: links the account (joining the server when needed),
//                                               then back to <path>. Only a browser signed in as the account that
//                                               started it may finish it (signed out: sign in first, then on).
//   GET /api/auth/discord/check?return=<path>   Check again: asks Discord now, then back to <path>, or why not
//   GET /api/auth/discord/done?for=<account>    The end for someone who came from Alto for Mac: back to the app
//
// Alto for Mac's window goes to no other website, so its gate page opens all of this in the person's browser, with /done as
// <path>. /done names the app's account by a hash, never by its address: a browser signed in with another account would
// join for that one, so it says which it has and what to do instead.
//
// Before that, a browser's first Sign in says that joining the Discord comes with it (beforeSignIn).
//
// While the gate is off these work all the same and nothing asks for them: someone sent to /start connects ahead of it, and is
// never asked once it is on.
//
// Pages and the shell's API calls are gated here (the Worker's shellFile and cloud); CLIs, agents and Agentbase hosts by the
// cloud, which the dashboard tells with DISCORD_GATE (the Worker's gateHeaders). An installed Safari app keeps its cookies
// apart from Safari's, and Discord's page may open in Safari: the flow's state lives in the cloud, so it finishes in
// whichever browser comes back, once that browser is signed in as the same account. The installed app then passes on its
// next load (its page looks again when it is shown).
import type { Session } from "aui-auth";
import { sanitizeReturnPath } from "aui-auth";
import catalog from "../../public/apps/catalog.json";
import { UNLISTED } from "../../unlisted-apps";
import { copyOf } from "../../app-moves";
import { page, SIGN_IN_SCRIPT } from "../../members-only";
import { isConfirmed } from "../../store";
import { UNCONFIRMED } from "../../../cloud/identity/auth/auth";
import { splitAddress } from "../../src/shell/tabs/navigation/addresses";
import { CLOUD, parseLiveWorkerId } from "../../../../packages/protocol/src/live-workers";
import { cookieOf } from "../../../cloud/identity/auth/cookies";
import { parseResourcePath } from "../../../cloud/identity/oauth/oauth";
import { DISCORD_INVITE, DISCORD_REQUIRED, listed, type DiscordAccess, type DiscordFinish, type DiscordFinishError } from "../../../cloud/integrations/discord";

const DISCORD_START = "/api/auth/discord/start";
const DISCORD_CALLBACK = "/api/auth/discord/callback";
const DISCORD_CHECK = "/api/auth/discord/check";
const DISCORD_DONE = "/api/auth/discord/done";
/** Where Discord sends people back: registered in Alto's Discord application, OAuth2 redirects. Only alto-os.com's. */
const REDIRECT_ORIGIN = "https://alto-os.com";

/** The cloud's side (its ShellEntry). */
export interface DiscordCloud {
  discordAccess(user: string, pressed?: boolean): Promise<DiscordAccess>;
  discordBegin(user: string, back: string, redirect: string, ask?: boolean): Promise<string | null>;
  discordFinish(user: string, state: string, code: string, redirect: string): Promise<DiscordFinish>;
}

/** The one switch. */
export const discordGateOn = (env: { ALTO_DISCORD_GATE?: string }) => env.ALTO_DISCORD_GATE === "1";

/** Who this isolate found in the server lately, until when: a page's many calls ask the cloud once a minute. */
const seen = new Map<string, number>();
const SEEN_MS = 60_000;

/** Whether a signed-in person passes the gate. When the cloud can't say, they pass (logged): its own checks still stand. */
async function discordAccessOf(cloud: DiscordCloud, user: string): Promise<DiscordAccess> {
  if ((seen.get(user) ?? 0) > Date.now()) return "member";
  let access: DiscordAccess;
  try {
    access = await cloud.discordAccess(user);
  } catch (e) {
    console.log(JSON.stringify({ src: "alto", event: "discord-gate-unavailable", error: e instanceof Error ? e.name : "unknown" }));
    return "member";
  }
  if (access === "member") {
    if (seen.size >= 10_000) seen.clear();
    seen.set(user, Date.now() + SEEN_MS);
  } else seen.delete(user);
  return access;
}

const userOf = (session: Session) => session.principal.sub;

/** An account as /done names it: enough to tell two apart, and nobody by it. */
async function accountHash(session: Session): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`alto-discord ${userOf(session)}`));
  return [...new Uint8Array(bytes).subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const doneFor = async (session: Session) => `${DISCORD_DONE}?${new URLSearchParams({ for: await accountHash(session) })}`;

/** For a path that is /done, the page for a browser signed in with another account than the app's; else null. */
async function otherAccount(path: string, session: Session): Promise<Response | null> {
  const to = new URL(path, REDIRECT_ORIGIN);
  const app = to.pathname === DISCORD_DONE && to.searchParams.get("for");
  if (!app || app === (await accountHash(session))) return null;
  const who = escape(session.user.email ?? "another account");
  const res = page(
    200,
    `<p>This browser is signed in to Alto as ${who}, and the Alto app with another account.</p>
<p>Sign out here, press Join with Discord in the app again, and sign in with the app's account.</p>
<nav><form method="post" action="/api/auth/logout"><button>Sign out</button></form></nav>
<p class="small">Or keep ${who}: sign out in the app, and sign in there with it.</p>`,
    "Two different accounts",
  );
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** The end in the browser: the app's own page goes on by itself once it is in front again. */
function donePage(): Response {
  const res = page(200, `<p>Go back to the Alto app to go on.</p>
<nav><a href="/">Open Alto here</a></nav>`, "You're in");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** Whether someone is signed in under an email address they haven't confirmed. accounts signs nobody in like that; this is Alto's own check. */
const unconfirmed = (session: Session) => !isConfirmed({ staff: session.staff, emailVerified: session.principal.claims.email_verified === true });

/** For them: signing in again with the password has accounts send the mail. */
function confirmPage(session: Session): Response {
  const res = page(
    403,
    `<p>${escape(session.user.email ?? "Your address")} isn't confirmed yet, so nobody can tell that it is yours. Sign out and in again, and open the mail you get.</p>
<nav><form method="post" action="/api/auth/logout"><button>Sign out</button></form></nav>`,
    "Confirm your email address",
  );
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/**
 * The gate's answer for a signed-in person, or null when they pass (or the gate is off, or nobody is signed in). A page
 * load gets the gate page; anything else 403 discord-required. An address that isn't confirmed passes nowhere, whether the
 * gate is on or off. Our own test accounts pass with no Discord account (ALTO_TEST_MEMBERS, the cloud's listed).
 */
export async function discordRefusal(request: Request, session: Session | null | undefined, env: { ALTO_DISCORD_GATE?: string; ALTO_TEST_MEMBERS?: string }, cloud: DiscordCloud | undefined, pageLoad: boolean): Promise<Response | null> {
  if (session && unconfirmed(session)) return pageLoad ? confirmPage(session) : Response.json({ error: "unconfirmed", message: UNCONFIRMED }, { status: 403, headers: { "Cache-Control": "no-store" } });
  if (!discordGateOn(env) || !session || !cloud) return null;
  if (listed({ email: session.user.email, emailVerified: session.principal.claims.email_verified === true }, env.ALTO_TEST_MEMBERS)) return null;
  const access = await discordAccessOf(cloud, userOf(session));
  if (access === "member") return null;
  if (!pageLoad) {
    return Response.json(
      { error: "discord-required", message: DISCORD_REQUIRED },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const url = new URL(request.url);
  return gatePage(url.pathname + url.search, { signedIn: true, done: await doneFor(session), ...(access === "left" ? { problem: LEFT } : {}) });
}

/** While the gate is on, someone signed out at a link to a cloud file (its address, or a share link): the gate page, before they sign in. Null for any other page. */
export function sharedFilePage(request: Request, env: { ALTO_DISCORD_GATE?: string }): Response | null {
  const url = new URL(request.url);
  return discordGateOn(env) && fileAt(url.pathname) ? gatePage(url.pathname + url.search, { signedIn: false }) : null;
}

const NAME_CHARS = 60;

/**
 * What a link to a cloud file says of it, or undefined for any other path: its name and whose it is from its address, its
 * app from a share link. Only what is written in the link: whether there is such a file is told to nobody here.
 */
function fileAt(pathname: string): { title: string; text: string } | undefined {
  const at = parseResourcePath(splitAddress(pathname).address, "");
  if (at) {
    const name = at.segments.at(-1)!;
    return { title: `Open “${name.length > NAME_CHARS ? `${name.slice(0, NAME_CHARS)}…` : name}”`, text: `This link goes to a file of @${at.handle}'s.` };
  }
  const [, a, did, id, ...more] = pathname.split("/");
  if (a !== "a" || !did || !id || more.length) return undefined;
  try {
    if (parseLiveWorkerId(decodeURIComponent(id))?.host !== CLOUD) return undefined;
    const app = copyOf([...catalog.apps, ...UNLISTED].map(({ id: bundleId, name }) => ({ bundleId, name })), decodeURIComponent(did))?.name;
    return { title: "Open a shared file", text: app ? `Someone shared a ${app} file with you.` : "Someone shared a file with you." };
  } catch {
    return undefined;
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const checkAt = (back: string) => `${DISCORD_CHECK}?${new URLSearchParams({ return: back })}`;

const LEFT: Problem = { text: "You're not in Alto's Discord any more. Join again and you're back in." };

/** Why the person isn't in yet. `invite`: they can join by the server's invite. `other`: another Discord account would do. */
type Problem = { text: string; invite?: true; other?: true };

/**
 * The gate page, for where the person was going (`back`): why Discord, Join with Discord, and Not now, which goes on
 * without an account (signed in: by signing out). Someone linked whom Discord didn't let in gets the invite, and the page looks
 * again when they come back to it.
 */
function gatePage(to: string, { signedIn, problem, done }: { signedIn: boolean; problem?: Problem; /** Where joining ends for Alto for Mac, which has the browser do it. */ done?: string }): Response {
  const back = sanitizeReturnPath(to);
  const file = fileAt(new URL(back, REDIRECT_ORIGIN).pathname);
  const start = `${DISCORD_START}?${new URLSearchParams({ return: back })}${problem?.other ? "&other" : ""}`;
  const join = (label: string) => `<a class="primary" id="join" data-back="${escape(back)}"${done ? ` data-done="${escape(done)}"` : ""} href="${escape(signedIn ? start : `/api/auth/login?${new URLSearchParams({ return: start })}`)}">${label}</a>`;
  const notNow = signedIn ? `<form method="post" action="/api/auth/logout"><button>Not now</button></form>` : `<a href="/">Not now</a>`;
  const why = file
    ? `${file.text} Alto is a developer preview, so ${signedIn ? "using it" : "signing in"} means joining our Discord, to tell us what breaks. Then the file opens.`
    : "Alto is a developer preview. Join our Discord and tell us what breaks.";
  const body = problem?.invite
    ? `<p>${escape(problem.text)}</p>
<nav><a class="primary" href="${DISCORD_INVITE}" target="_blank" rel="noopener">Open the invite</a><a id="check" data-back="${escape(back)}" href="${escape(checkAt(back))}">I've joined</a></nav>`
    : `<p>${escape(problem?.text ?? why)}</p>
<nav>${join(!signedIn ? "Sign in to open it" : problem?.other ? "Choose a Discord account" : "Join with Discord")}${notNow}</nav>
<p class="small">No Discord account? You can make one on the way. Without one, Alto still works on this device.</p>`;
  const res = page(signedIn ? 403 : 401, `${body}\n<script type="module" src="${SIGN_IN_SCRIPT}"></script>`, file?.title ?? "One step to go");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** Marks a browser that was told, before it signs in: once is enough. */
const TOLD = "alto.discord-told";

/** What signing in takes, said where someone is about to: here, and to an installed app's person in Safari. */
export const SIGN_IN_TAKES = "Alto is a developer preview, so signing in means joining our Discord, to tell us what breaks.";

/**
 * While the gate is on, a browser's first way to sign in or sign up (/api/auth/login): a page saying that joining the
 * Discord comes after, before someone makes an account for nothing. Continue is the same address, which goes on once the
 * browser was told. Null when it was, when it holds a sign-in (`known`), and for a sign-in that a page of the gate, or
 * someone connecting on purpose, asked for on its way to Discord.
 */
export function beforeSignIn(request: Request, env: { ALTO_DISCORD_GATE?: string }, known: boolean): Response | null {
  const url = new URL(request.url);
  if (!discordGateOn(env) || known || request.method !== "GET" || url.pathname !== "/api/auth/login") return null;
  const back = sanitizeReturnPath(url.searchParams.get("return") ?? "/");
  if (back.startsWith(`${DISCORD_START}?`) || cookieOf(request.headers.get("cookie"), TOLD)) return null;
  const res = page(
    200,
    `<p>${SIGN_IN_TAKES} It takes a moment, once.</p>
<nav><a class="primary" id="continue" href="${escape(url.pathname + url.search)}">Continue</a><a href="/">Not now</a></nav>
<p class="small">No Discord account? You can make one on the way. Without one, Alto still works on this device.</p>`,
    "Sign in to Alto",
  );
  res.headers.set("Cache-Control", "no-store");
  res.headers.append("Set-Cookie", `${TOLD}=1; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=31536000${url.protocol === "https:" ? "; Secure" : ""}`);
  return res;
}

const go = (to: string, status = 302) => new Response(null, { status, headers: { Location: to, "Cache-Control": "no-store" } });

/** To sign in first, then on to `path`. */
export const signInFirst = (path: string) => go(`/api/auth/login?${new URLSearchParams({ return: path })}`);

const PROBLEMS: Record<DiscordFinishError | "not-yet", Problem> = {
  declined: { text: "Discord wasn't connected. Alto is a developer preview, so joining is the way in: come and tell us what breaks." },
  expired: { text: "That took too long, or was done already." },
  "other-account": { text: "That Discord sign-in was started by another Alto account." },
  "not-configured": { text: "Joining isn't set up on this Alto yet." },
  discord: { text: "Discord didn't finish that. Please try again." },
  busy: { text: "Discord isn't answering right now. Please try again in a minute." },
  wait: { text: "Many people are joining right now, so Discord asks you to use the invite. Come back here when you're in.", invite: true },
  "not-yet": { text: "Discord doesn't show you in the server yet. Join with the invite, with the same Discord account.", invite: true },
  full: { text: "Your Discord account is in as many servers as Discord allows. Leave one, or use another account.", other: true },
  banned: { text: "This Discord account can't join Alto's server.", other: true },
  join: { text: "Discord didn't let this account join.", other: true },
  used: { text: "This Discord account has let in other Alto accounts lately. Sign in to one of those, or use another Discord account.", other: true },
};

/**
 * /api/auth/discord/start, /callback, /check and /done, or null for another path. `session` resolves the browser's sign-in (with the
 * cookies its renewal sets).
 */
export async function discordAuthRoute(
  request: Request,
  deps: { cloud: DiscordCloud | undefined; session: () => Promise<{ session: Session | null; setCookies: string[] }> },
): Promise<Response | null> {
  const url = new URL(request.url);
  if (![DISCORD_START, DISCORD_CALLBACK, DISCORD_CHECK, DISCORD_DONE].includes(url.pathname)) return null;
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
  const back = url.pathname === DISCORD_DONE ? url.pathname + url.search : sanitizeReturnPath(url.searchParams.get("return") ?? "/");
  if (!deps.cloud) return go(url.pathname === DISCORD_DONE ? "/" : back);
  // Discord comes back to alto-os.com only: a start elsewhere (appos's own host) goes there first.
  if (url.origin !== REDIRECT_ORIGIN && !/^http:\/\/localhost(:\d+)?$/.test(url.origin)) return go(`${REDIRECT_ORIGIN}${url.pathname}${url.search}`);
  const redirect = `${url.origin}${DISCORD_CALLBACK}`;
  const { session, setCookies } = await deps.session();
  const withCookies = (res: Response) => {
    for (const c of setCookies) res.headers.append("Set-Cookie", c);
    res.headers.set("Referrer-Policy", "no-referrer");
    return res;
  };
  if (!session) return withCookies(signInFirst(url.pathname + url.search));
  if (unconfirmed(session)) return withCookies(confirmPage(session));
  const user = userOf(session);
  const done = await doneFor(session);
  const refuse = (problem: Problem, to: string) => withCookies(gatePage(to, { signedIn: true, problem, done }));
  const other = await otherAccount(back, session);
  if (other) return withCookies(other);
  if (url.pathname === DISCORD_DONE) return withCookies((await deps.cloud.discordAccess(user)) === "member" ? donePage() : gatePage(back, { signedIn: true, done }));
  if (url.pathname === DISCORD_CHECK) {
    const access = await deps.cloud.discordAccess(user, true);
    return access === "member" ? withCookies(go(back)) : access === "left" ? refuse(PROBLEMS["not-yet"], back) : withCookies(gatePage(back, { signedIn: true, done }));
  }
  if (url.pathname === DISCORD_START) {
    const pickOther = url.searchParams.has("other");
    if (!pickOther && (await deps.cloud.discordAccess(user)) === "member") return withCookies(go(back));
    const consent = await deps.cloud.discordBegin(user, back, redirect, pickOther);
    return consent ? withCookies(go(consent)) : refuse(PROBLEMS["not-configured"], back);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  // No code: declined on Discord's page (error=access_denied), or anything else Discord sent instead of one.
  const finished = await deps.cloud.discordFinish(user, state ?? "", code ?? "", redirect);
  if (finished.error) {
    // Reloaded, or Back after it worked: they are in.
    if (finished.error === "expired" && (await deps.cloud.discordAccess(user)) === "member") return withCookies(go("/"));
    return refuse(PROBLEMS[finished.error], finished.back ?? "/");
  }
  seen.delete(user);
  return withCookies(go(sanitizeReturnPath(finished.back), 303));
}
