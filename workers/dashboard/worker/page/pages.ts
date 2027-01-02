import { cookieOf } from "../../../cloud/identity/auth/cookies";
import { EXPLORE, isLandingFile, isProgramFile, membersOnly, refusal } from "../../members-only";
import { pageAt, wordsAt } from "../../explore/pages";
import { miniRoot, type MiniApp } from "../../src/mini/apps";
import { isGuestPage, isNowhere } from "../../src/shell/shell-paths";
import { SIGNED_IN_COOKIE } from "../../../../packages/protocol/src/cloud-headers";
import { cachedResponse, type CachedAsset } from "../../../../packages/protocol/src/cached-asset";
import { syncBrokerCookie } from "../dbat/dbat";
import { guestIn } from "../../guest";
import { discordGateOn, sharedFilePage } from "../sign-in/discord-gate";
import type { Env, Ctx } from "../env";
import { signInReady, gatedSession, names, hasTokenCookie, dbatSession, extraMembers } from "../sign-in/session";
import { isPageLoad } from "../request";
import { unread, withCookies, notFound } from "../answers";
import { appFile } from "../store/app-files";
import { extractShellLinks, loadShellHtml, loadFirstPage, firstHome } from "./shell-html";
import { passed, passedCookie } from "../sign-in/passed";
import { noteRefusedSignIn } from "../sign-in/gates";
import { takesBrotli } from "../built";

/** What sites and newsletters add to a link to say where it was: it asks nothing of Home. Any other name may (a store tab, a sign-in's error). */
const CAMPAIGN = /^(?:utm_\w+|ref|fbclid|gclid|gbraid|wbraid|dclid|msclkid|twclid|ttclid|li_fat_id|igshid|igsh|mc_cid|mc_eid)$/;

/**
 * Whether Home is asked for by a browser with no sign-in and no draft of a guest's: it may be a first visit, and
 * gets Home in the page. Whoever arranged their Home without an account has nothing here that says so: the page looks
 * at what this browser has and shows it to nobody it isn't for.
 */
const mayBeFirst = (request: Request, env: Env): boolean =>
  [...new URL(request.url).searchParams.keys()].every((name) => CAMPAIGN.test(name)) && takesBrotli(request) && !hasTokenCookie(request, names(request, env)) && !guestIn(request) && !passed(request) && cookieOf(request.headers.get("cookie"), SIGNED_IN_COOKIE) === undefined;

/** The page of an app by itself, as the build has it, kept per isolate as the shell's is. */
const miniPages = new Map<string, CachedAsset>();
async function loadMiniPage(env: Env, app: MiniApp, url: string): Promise<CachedAsset | undefined> {
  const kept = miniPages.get(app.path);
  if (kept) return kept;
  const r = await env.ASSETS.fetch(new Request(new URL(miniRoot(app), url)));
  const body = await r.arrayBuffer();
  const html = new TextDecoder().decode(body);
  // The assets answer a page they don't have with the shell's.
  if (!r.ok || !html.includes(`href="${miniRoot(app)}manifest.webmanifest"`)) return undefined;
  const link = extractShellLinks(html);
  const page = { body, contentType: "text/html; charset=utf-8", etag: r.headers.get("ETag") ?? undefined, headers: link ? { Link: link } : undefined };
  miniPages.set(app.path, page);
  return page;
}

/**
 * A page load at /app/<name>/ or under it: that app's own page, for whom ALTO_MINI names, past the gates every page has.
 * Anyone else goes to Alto, and someone signed out signs in first. The page itself holds nothing of anybody's.
 */
export async function miniPage(request: Request, env: Env, ctx: Ctx, app: MiniApp): Promise<Response> {
  const url = new URL(request.url);
  // The manifest's scope ends in the slash.
  if (url.pathname === miniRoot(app).slice(0, -1)) return new Response(null, { status: 301, headers: { Location: `${miniRoot(app)}${url.search}` } });
  const to = (path: string) => new Response(null, { status: 302, headers: { Location: path, "Cache-Control": "no-store" } });
  const on = (env.ALTO_MINI ?? "").split(/\s+/).filter(Boolean);
  if (!on.length || !signInReady(env)) return to("/");
  const { session, setCookies, unread: unknown, refusal: no } = await gatedSession(request, env, ctx);
  if (unknown) return withCookies(unread(), setCookies);
  if (no) return withCookies(no, setCookies);
  if (!session) return withCookies(to(`/api/auth/login?${new URLSearchParams({ return: url.pathname + url.search })}`), setCookies);
  if (!on.includes("*") && !on.includes(session.user.id)) return withCookies(to("/"), setCookies);
  const page = await loadMiniPage(env, app, request.url);
  if (!page) return withCookies(to("/"), setCookies);
  const broker = env.CLOUD ? await syncBrokerCookie(request, dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  return withCookies(cachedResponse(page, request), [...setCookies, ...broker, passedCookie(true)]);
}

/**
 * The shell's page and files. With ALTO_MEMBERS_ONLY they are for members, and for
 * a guest, someone signed out, at Home, Explore, the privacy policy, the terms and the pages of what is on the device
 * (GUEST_PAGES): the shell as it is with no account,
 * and its code is served to run it. Signing in is still a member's, and so are the cloud's routes (cloudRoute). A file
 * programs fetch is served to anyone.
 */
export async function shellFile(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  const { pathname } = new URL(request.url);
  const read = request.method === "GET" || request.method === "HEAD";
  // / is Home, the shell: for someone signed out too, as a guest.
  const atHome = pathname === "/" && read && isPageLoad(request);
  // /explore, the docs, Alto for Mac, the privacy policy and the terms are for everyone. They are pages of the shell for
  // whoever has it, a member or a guest; anyone else gets the landing page's own, which draws the same (explore/), and
  // /explore/ is where its files are. The texts are for whatever asks: a program that reads them says nothing of itself.
  const landing = pageAt(pathname);
  const words = wordsAt(pathname);
  const atLanding = landing !== undefined && read && (isPageLoad(request) || words !== undefined);
  // An address nothing can be at: the shell says so, to a guest too.
  const nowhere = read && isPageLoad(request) && isNowhere(pathname);
  // With both gates off anyone may have the shell, but a page load still says so to whoever signed in under an address that
  // isn't confirmed (discordRefusal).
  if (!membersOnly(env) && !discordGateOn(env) && !atLanding && !isPageLoad(request)) return notFound(await appFile(request, env), nowhere);
  if (isProgramFile(pathname) || isLandingFile(pathname)) {
    const res = await appFile(request, env);
    if (!(res.headers.get("Content-Type") ?? "").startsWith("text/html")) return res;
  }
  // A browser whose sign-in passed all below before (PASSED_COOKIE): the page and its scripts go out at once, and
  // the page has it all looked at again (arrived). A guest gets the same ones, and every call to the cloud is checked by itself.
  // Not a link to a cloud file: signed out by now, they get the gate's page there.
  if (read && !membersOnly(env) && signInReady(env) && passed(request) && hasTokenCookie(request, names(request, env)) && !(isPageLoad(request) && sharedFilePage(request, env))) {
    const shell = notFound(await appFile(request, env), nowhere);
    return atLanding && words ? withWords(shell, request, env, words) : shell;
  }
  // Both Home pages are public build assets. Only the gate's answer decides which, if either, can go out.
  const home = atHome ? (signInReady(env) && mayBeFirst(request, env) ? loadFirstPage(env, request.url) : loadShellHtml(env, request.url)) : undefined;
  const { session, setCookies, unread: unknown, unsure, ...found } = await gatedSession(request, env, ctx);
  const members = found.members ?? (membersOnly(env) && !session ? refusal(request, session, env.STORE_EXTRA_MEMBERS, isPageLoad(request)) : null);
  // The Discord gate: for someone signed in, and at a link to a cloud file, for someone signed out too.
  const gate = members ? null : session ? found.refusal : read && isPageLoad(request) && !unsure ? sharedFilePage(request, env) : null;
  const no = members ?? gate;
  // The landing page's own: for someone signed in who may not have the shell, and for what reads a text without loading a page.
  // Not Explore for someone yet to join the Discord: its + sends people to sign in and back to it, so the gate asks them there.
  if (atLanding && (!isPageLoad(request) || (session && no && !(gate && landing === "explore")))) return withCookies(await landingPage(request, env), setCookies);
  // A guest: signed out at Home, one of those pages or one that shows what is on the device
  // (GUEST_PAGES: a board of theirs opens again on a reload), or fetching what they run on (scripts, styles and fonts).
  // Any other page of the shell asks a guest to sign in first, and comes back to it. Someone whose sign-in couldn't be read
  // just now gets the shell too, which says so and reads it again.
  const guest = !session && (atHome || atLanding || (read && isGuestPage(pathname)) || nowhere || unknown || !isPageLoad(request));
  if (members && session) noteRefusedSignIn(request, session, env, ctx);
  // DBAT's broker cookie, next to the sign-in on this host's own pages; left as it is when the sign-in is unsure.
  const broker = env.CLOUD && isPageLoad(request) && signInReady(env) && !unsure ? await syncBrokerCookie(request, no ? null : dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  // A page that is refused is the refusal's own plain page, as a file's is the refusal itself: not the landing page, which nobody signed out is shown in the shell's place.
  const answer = guest ? null : no;
  let shell = answer;
  if (!shell && home) {
    const page = await home;
    if (page && !("scripts" in page)) shell = cachedResponse(page, request);
    else if (page && !session) shell = firstHome(page, request);
  }
  shell ??= notFound(await appFile(request, env), nowhere);
  const mark = session && isPageLoad(request) ? [passedCookie(!no)] : [];
  return withCookies(atLanding && words && !answer ? await withWords(shell, request, env, words) : shell, [...setCookies, ...broker, ...mark]);
}

/**
 * What a page load looks at, asked by the page itself once it is there: its sign-in renewed, the
 * gates, the broker's cookie. The next page load goes by it. `refused`: this one would have been the gate's page.
 */
export async function arrived(request: Request, env: Env, ctx: Ctx): Promise<Response> {
  if (request.headers.get("sec-fetch-site") !== "same-origin") return Response.json({ error: "own-page-only" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  const { session, setCookies, unsure, refusal: no } = await gatedSession(request, env, ctx);
  const broker = env.CLOUD && !unsure ? await syncBrokerCookie(request, no ? null : dbatSession(session), env.CLOUD, extraMembers(env)) : [];
  return withCookies(Response.json({ refused: !!no }, { headers: { "Cache-Control": "no-store" } }), [...setCookies, ...broker, ...(unsure ? [] : [passedCookie(!!session && !no)])]);
}

/** What a page says of itself in its head, for a search engine and for the preview of a link: its own in place of the shell's. */
const SAYS = /<meta (?:name="description"|property="og:(?:title|description|image|image:alt)")[^>]*>/g;
const saysWhat = (tag: string) => /(?:name|property)="[^"]*"/.exec(tag)![0];
/** What a page of the docs says besides, which the shell's has none of. */
const ADDS = /<meta property="og:url"[^>]*>|<script type="application\/ld\+json">[^<]*<\/script>/g;
/**
 * The shell's page at a text of ours (the docs, the privacy policy, the terms), with the text in it too, as the landing
 * page's own has it: whoever reads the page without running its scripts, as a search engine or a
 * provider's review of a sign-in may, still reads all of it. The docs reader also uses its article at startup.
 * `at`: the text's own page in that build. One the docs don't have is a 404, on which the shell shows their list.
 */
async function withWords(shell: Response, request: Request, env: Env, at: string): Promise<Response> {
  if (shell.status !== 200 || request.method !== "GET") return shell;
  const own = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}${at}`, request.url)));
  const theirs = own.ok ? await own.text() : "";
  const words = /<article[\s\S]*<\/article>/.exec(theirs)?.[0];
  const title = /<title>[^<]*<\/title>/.exec(theirs)?.[0];
  if (!words) return notFound(shell, true);
  const says = new Map((theirs.match(SAYS) ?? []).map((tag) => [saysWhat(tag), tag]));
  const docs = at === "docs" || at.startsWith("docs/");
  const page = docs
    ? `<div id="root"><div class="explore-page ex-opening" data-ds-root>${words}</div></div>`
    : `<div id="root"></div><noscript>${words}</noscript>`;
  const html = (await shell.text())
    .replace(/<meta name="alto-doc-style" content="(\/assets\/[^"]+\.css)">/g, docs ? '<link rel="stylesheet" crossorigin href="$1">' : "")
    .replace("<title>Alto</title>", () => title ?? "<title>Alto</title>")
    .replace(SAYS, (tag) => says.get(saysWhat(tag)) ?? tag)
    .replace("</head>", () => (theirs.match(ADDS) ?? []).join("") + "</head>")
    .replace('<div id="root"></div>', () => page);
  const headers = new Headers(shell.headers);
  // Not the shell's own page any more: no cache takes one for the other.
  headers.delete("ETag");
  headers.delete("Content-Length");
  return new Response(html, { status: 200, headers });
}

/**
 * The landing page's own page, from its build at /explore/, with its own files to preload: for
 * someone signed in who may not have the shell, and for what reads a text without loading a page (shellFile).
 */
async function landingPage(request: Request, env: Env): Promise<Response> {
  // A text has a page of its own beside it, with its words in.
  const at = wordsAt(new URL(request.url).pathname);
  let res = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}${at ?? ""}`, request.url)));
  // The assets answer a file they don't have with the shell's page: a page the docs don't have is their list, as a 404.
  const missing = at !== undefined && res.ok && !(await res.clone().text()).includes(`src="${EXPLORE}`);
  if (missing) res = await env.ASSETS.fetch(new Request(new URL(`${EXPLORE}docs`, request.url)));
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  const link = extractShellLinks(await res.clone().text(), EXPLORE);
  if (link) headers.set("Link", link);
  // One page signed in, another signed out: no cache keeps either for the other.
  headers.delete("ETag");
  headers.set("Cache-Control", "private, no-cache");
  return new Response(res.body, { status: missing ? 404 : 200, headers });
}
