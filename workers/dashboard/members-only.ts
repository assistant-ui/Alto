// appOS for members only (workers/dashboard/wrangler.jsonc APPOS_MEMBERS_ONLY, set in production for now; AUI-602): the
// shell's page, its code and the signed-in cloud routes answer only App Store members (workers/dashboard/store.ts). Anyone
// else gets a page that offers sign-in (signed out at /, the landing page at /home, which is for everyone), or 401 or 403 for a file. A CLI's sign-in is checked by the cloud, which the
// dashboard asks to (worker.ts membersOnly): 403 not-a-member.
//
// What programs fetch stays as it was, since no session reaches it and each has its own credential or is a signed,
// public file: sign-in itself (/api/auth/*), CLIs and hosts (/api/cloud/cli/*), webhooks, signed uploads, bundles,
// live files by link, app backends by app token, agents' OAuth, files' addresses, and the files below.
import type { Session } from "aui-auth";
import { isStoreMember, normalize } from "./store";

/**
 * Files a program fetches with no session: app feeds, DID documents and bundles (hosts and the cloud read them;
 * store-only folders have their own check), the CLI's package and release, and the installed app's manifest and
 * icons, which browsers fetch without cookies.
 */
export function isProgramFile(pathname: string): boolean {
  const p = normalize(pathname);
  return p.startsWith("/apps/") || p === "/appos-cli.tgz" || p === "/appos-cli.json" || p === "/manifest.webmanifest" || p.startsWith("/icons/");
}

/**
 * The landing page and its files (workers/dashboard/landing/, built to dist/about/), for anyone: everyone gets it at
 * /home (worker.ts shellFile), and Home is at /. "about" is a reserved handle, so no file's address is under it.
 */
export const LANDING = "/about/";
/** The next landing page (workers/dashboard/explore/, built to dist/explore/), for anyone, at /explore. "explore" is reserved too. */
export const EXPLORE = "/explore/";
export function isLandingFile(pathname: string): boolean {
  const p = normalize(pathname);
  return p === "/about" || p.startsWith(LANDING) || p.startsWith(EXPLORE);
}

/**
 * The refusal page's one script (script-src 'self'): Sign in keeps the #fragment (a link's key, #k=…) where the shell's
 * own signIn() does, since the sign-in redirect drops it; the shell puts it back as it starts, for every page (restoreReturnHash, src/main.tsx).
 */
export const SIGN_IN_SCRIPT = "/members-only.js";
export const SIGN_IN_JS = `document.getElementById("sign-in")?.addEventListener("click", () => {
  try {
    if (location.hash) sessionStorage.setItem("appos:return-hash", JSON.stringify({ path: location.pathname + location.search, hash: location.hash }));
  } catch {}
});
`;

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(status: number, body: string): Response {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>appOS</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif; background: #fff; color: #111; }
  main { max-width: 22rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.25rem; margin: 0 0 .5rem; }
  p { margin: 0 0 1.5rem; color: #555; }
  a, button { display: inline-block; font: inherit; padding: .5rem 1.25rem; border: 0; border-radius: .5rem; background: #111; color: #fff; text-decoration: none; cursor: pointer; }
  @media (prefers-color-scheme: dark) { body { background: #111; color: #eee; } p { color: #aaa; } a, button { background: #eee; color: #111; } }
</style>
<main>
<h1>appOS</h1>
${body}
</main>
</html>
`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

/**
 * The answer for someone who isn't a member, or null for a member. A page load gets a page: signed out, with Sign
 * in, which comes back to the same path; signed in, with who they are and Sign out (a POST, as the shell's own).
 */
export function refusal(request: Request, session: Session | null | undefined, extraMembers: string | undefined, pageLoad: boolean): Response | null {
  if (session && isStoreMember(session, extraMembers)) return null;
  if (!pageLoad) {
    return session
      ? Response.json({ error: "not-a-member", message: "appOS is private for now, and this account has no access." }, { status: 403, headers: { "Cache-Control": "no-store" } })
      : Response.json({ error: "sign-in-required", message: "appOS is private for now. Sign in with an account that has access." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  if (session) {
    const who = session.user.email ? escape(session.user.email) : "This account";
    return page(403, `<p>appOS is private for now. ${who} has no access.</p>\n<form method="post" action="/api/auth/logout"><button>Sign out</button></form>`);
  }
  const url = new URL(request.url);
  const back = encodeURIComponent(url.pathname + url.search);
  return page(401, `<p>appOS is private for now. Sign in with an account that has access.</p>\n<a id="sign-in" href="/api/auth/login?return=${back}">Sign in</a>\n<script src="${SIGN_IN_SCRIPT}"></script>`);
}
