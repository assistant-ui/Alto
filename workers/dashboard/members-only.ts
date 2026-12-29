// Alto for members only (workers/dashboard/wrangler.jsonc ALTO_MEMBERS_ONLY, "1" for on; AUI-602): signing
// in and the signed-in cloud routes are for App Store members (workers/dashboard/store.ts). Someone signed out is a
// guest: Home (/), Explore (/explore), the docs (/docs), the privacy policy, the terms and the pages of what is on the device
// (src/shell/shell-paths.ts GUEST_PAGES) are the shell as it is with no account, with the code it runs on (worker.ts shellFile). Any other page of the shell offers a guest sign-in, and someone signed in who is
// no member gets a page that says so (and at those addresses the landing page's own), or 403 for a file. A CLI's sign-in is checked by the cloud, which the dashboard asks to (worker.ts
// membersOnly): 403 not-a-member.
//
// What programs fetch stays as it was, since no session reaches it and each has its own credential or is a signed,
// public file: sign-in itself (/api/auth/*), CLIs and hosts (/api/cloud/cli/*), webhooks, signed uploads, bundles,
// live files by link, app backends by app token, agents' OAuth, files' addresses, and the files below.
import type { Session } from "aui-auth";
import { pageAt } from "./explore/pages";
import { STORE_NAME } from "./src/name";
import { isStoreMember, normalize } from "./store";

/**
 * Files a program fetches with no session: app feeds, DID documents and bundles (hosts and the cloud read them;
 * store-only folders have their own check), the CLI's package and release, and the installed app's manifest and
 * icons, which browsers fetch without cookies.
 */
export function isProgramFile(pathname: string): boolean {
  const p = normalize(pathname);
  return p.startsWith("/apps/") || /^\/(alto|appos)-cli\.(tgz|json)$/.test(p) || p === "/manifest.webmanifest" || p.startsWith("/icons/");
}

/**
 * The landing page and its files (workers/dashboard/explore/, built to dist/explore/), for anyone: it is what whoever
 * may not have the shell gets at /explore (worker.ts shellFile), where the shell has the same as a page of its own.
 * "explore" is a reserved handle, so no file's address is under it.
 */
export const EXPLORE = "/explore/";
export function isLandingFile(pathname: string): boolean {
  return normalize(pathname).startsWith(EXPLORE);
}
/** One of the landing page's own pages (explore/pages.ts): /explore, the docs, the privacy policy and the terms. */
export const isLandingPage = (pathname: string): boolean => pageAt(pathname) !== undefined;

/**
 * The refusal page's one script (script-src 'self'), built with the landing page from explore/members-only.ts: Sign in
 * is the shell's own signIn() (src/account/sign-in/sign-in.ts), once only and keeping the #fragment (a link's key, #k=…). The
 * Discord gate's page (discord-gate.ts) has it too.
 */
export const SIGN_IN_SCRIPT = `${EXPLORE}members-only.js`;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The refusal as a page of its own, in place of the shell's page (worker.ts shellFile) and on dbat.ts's routes. Drawn
 * as the empty states are (the shell's .home-empty): in the middle, Alto's name, a line in the muted ink, and the ways on
 * as outlined pills. Installed apps' sign-in hand-off (handoff.ts) and the Discord gate (discord-gate.ts) draw their pages with it too. `title` is text,
 * escaped here.
 */
export function page(status: number, body: string, title = "Alto"): Response {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Alto</title>
<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
<style>
  :root { color-scheme: light dark; --ground: #fcfcfc; --ink: #171717; --muted: #686868; --line: rgb(0 0 0 / 0.1); --hover: rgb(0 0 0 / 0.04); }
  @media (prefers-color-scheme: dark) { :root { --ground: #111111; --ink: #ededed; --muted: #a0a0a0; --line: rgb(255 255 255 / 0.14); --hover: rgb(255 255 255 / 0.07); } }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; font: 14px/20px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; background: var(--ground); color: var(--muted); }
  main { display: flex; flex-direction: column; align-items: center; gap: 12px; max-width: 22rem; padding: 24px; text-align: center; }
  h1 { margin: 0; color: var(--ink); font-size: 17px; line-height: 24px; font-weight: 500; overflow-wrap: anywhere; }
  p { margin: 0; text-wrap: balance; }
  .small { font-size: 12px; line-height: 16px; }
  nav { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 4px; }
  form:not([hidden]) { display: contents; }
  a, button { display: inline-flex; align-items: center; height: 36px; padding: 0 14px; border: 0; border-radius: 999px; background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink); font: inherit; text-decoration: none; cursor: pointer; }
  a:hover, a:focus-visible, button:hover, button:focus-visible { background: var(--hover); outline: 0; }
  a.primary { background: var(--ink); box-shadow: none; color: var(--ground); }
  a.primary:hover { opacity: 0.88; }
  a.primary:focus-visible { box-shadow: 0 0 0 2px var(--ground), 0 0 0 4px var(--ink); }
</style>
<main>
<h1>${escape(title)}</h1>
${body}
</main>
</html>
`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

/** Whether Alto is for members only: ALTO_MEMBERS_ONLY is "1". */
export const membersOnly = (env: { ALTO_MEMBERS_ONLY?: string }) => env.ALTO_MEMBERS_ONLY === "1";

/**
 * The answer for someone who isn't a member, or null for a member. A page load gets a page: signed out, with Sign
 * in, which comes back to the same path; signed in, with who they are and Sign out (a POST, as the shell's own).
 */
export function refusal(request: Request, session: Session | null | undefined, extraMembers: string | undefined, pageLoad: boolean): Response | null {
  if (session && isStoreMember(session, extraMembers)) return null;
  if (!pageLoad) {
    return session
      ? Response.json({ error: "not-a-member", message: "Alto is private for now, and this account has no access." }, { status: 403, headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "sign-in-required", message: "Alto is private for now. Sign in with an account that has access." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  if (session) {
    const who = session.user.email ? escape(session.user.email) : "This account";
    return page(403, `<p>Alto is private for now. ${who} has no access yet. Signed out, Alto works on this device.</p>\n<nav><a href="/explore">${STORE_NAME}</a><form method="post" action="/api/auth/logout"><button>Sign out</button></form></nav>`);
  }
  const url = new URL(request.url);
  const back = encodeURIComponent(url.pathname + url.search);
  return page(401, `<p>Alto is private for now: a new account has no access yet. Without an account, Alto works on this device.</p>\n<nav><a href="/">Go to Home</a><a id="sign-in" data-deploy-check="refused" href="/api/auth/login?return=${back}">Sign in</a></nav>\n<script type="module" src="${SIGN_IN_SCRIPT}"></script>`);
}
