// The Google Calendar connector's developer site (apps/gcal): its sign-in popup and its OAuth callback.
//
// The design has an app sign in through its developer's own site, on the developer's own domain. appOS is this app's
// developer, and its DID, did:web:appos.assistant-ui.workers.dev:apps:gcal, names appOS's domain and the path
// /apps/gcal/, so the pages live there:
//
//   /apps/gcal/signin?client_id=…&challenge=…[&authorize=…]
//       The popup appOS's auth proxy opens (workers/sandbox/src/auth-proxy.ts). It waits for the proxy's word
//       "verified app <did> asks", from the proxy's origin and its opener only, and shows its own consent naming the
//       app. Only the apps APPS lists may go on. Approve runs the code flow at the provider with the app's PKCE
//       challenge and the page's own state.
//   /apps/gcal/callback?code=…&state=…
//       The provider's redirect (the OAuth client's one redirect URI). It checks state, then posts the code to the
//       proxy's origin only, which hands it to the app it checked. The code is useless without the app's PKCE secret and
//       the client secret, which only the connector's own LiveWorker holds (`appos secrets`): the token never passes
//       through a page.
//
// The pages hold nothing secret: the client id comes from the connector (it reads its secrets), and `authorize` names
// the provider, Google unless a local dummy for testing (examples/calendar). Never framed (frame-ancestors 'none'), and no
// Cross-Origin-Opener-Policy, so the popup keeps its opener, the proxy. workers/dashboard/worker.ts serves them.

import { AUTH_PROXY_URL, LOCAL_AUTH_PROXY_URL } from "../sandbox/src/config";
import { handbackScript, scriptWith, signinScript } from "./src/lib/signin-popup";

/** The apps this developer lets sign in here, by DID: the consent names them. */
export const APPS: Record<string, string> = {
  "did:web:appos.assistant-ui.workers.dev:apps:gcal": "Google Calendar connector",
};

/** The pages' paths. */
export const CONNECTOR_PAGES = { signin: "/apps/gcal/signin", callback: "/apps/gcal/callback" } as const;

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

/** The auth proxy's origins: the hosted one, and the local sandbox's for a page on localhost. */
const PROXY = new URL(AUTH_PROXY_URL).origin;
const LOCAL_PROXY = new URL(LOCAL_AUTH_PROXY_URL).origin;
const FLOW = "gcal:flow";

// The page's own part, around the shared popup scripts (src/lib/signin-popup.ts): plain JS, inline with the nonce.
const SIGNIN = String.raw`
const $ = (id) => document.getElementById(id);
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// The provider's sign-in page: Google's, or a dummy on this machine (examples/calendar) for testing.
function authorizeUrl(raw) {
  if (!raw) return GOOGLE;
  try {
    const u = new URL(raw);
    if (u.href === GOOGLE) return GOOGLE;
    if (u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost") && !u.search && !u.hash && !u.username) return u.href;
  } catch {}
  return undefined;
}
const q = new URLSearchParams(location.search);
const clientId = q.get("client_id") ?? "";
const challenge = q.get("challenge") ?? "";
const authorize = authorizeUrl(q.get("authorize"));
const valid = /^[A-Za-z0-9._-]{1,200}$/.test(clientId) && /^[A-Za-z0-9_-]{43}$/.test(challenge) && !!authorize;
function verified(did, proxy) {
  if (!valid) return (document.getElementById("status").textContent = "This sign-in link isn't one the connector made.");
  $("app").textContent = APPS[did];
  $("did").textContent = did;
  $("consent").hidden = false;
  $("approve").onclick = () => {
    const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const p = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: location.origin + CALLBACK,
      scope: SCOPE,
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
    });
    continueTo(did, proxy, state, authorize + "?" + p);
  };
  $("reject").onclick = () => {
    window.opener.postMessage({ type: "appos-auth:result", did, error: "rejected" }, proxy);
    window.close();
  };
}
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function html(page: "signin" | "callback", nonce: string, origin: string): string {
  const local = ["localhost", "127.0.0.1"].includes(new URL(origin).hostname);
  const script =
    page === "signin"
      ? scriptWith(SIGNIN + signinScript, { APPS, SCOPE, GOOGLE: GOOGLE_AUTHORIZE, CALLBACK: CONNECTOR_PAGES.callback, FLOW, PROXIES: local ? [PROXY, LOCAL_PROXY] : [PROXY] })
      : scriptWith(handbackScript, { FLOW, CALLBACK: origin + CONNECTOR_PAGES.callback });
  const body =
    page === "signin"
      ? `<h1>Connect Google Calendar</h1><p class="muted" id="status"></p>
<div id="consent" hidden><p><b id="app"></b> asks to read your Google Calendar: your calendars and events, never to change them.</p>
<p class="muted">appOS checked that this is the app <code id="did"></code>. It keeps your Google sign-in in your own home file of the app, and serves only the apps it lists.</p>
<p><button id="approve">Continue to Google</button> <button id="reject">Cancel</button></p></div>`
      : `<h1>Connect Google Calendar</h1><p id="status">Connecting…</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc("Connect Google Calendar")}</title>
<style>:root{color-scheme:light dark;font:15px/1.45 system-ui,sans-serif}body{margin:0;padding:20px;max-width:520px}h1{font-size:18px;margin:0 0 10px}
code{font-size:12px;word-break:break-all}.muted{opacity:.7;font-size:13px}button{font:inherit;padding:7px 14px;border-radius:8px}</style></head>
<body data-page="${page}">${body}<script nonce="${nonce}">${script}</script></body></html>`;
}

/** The page at `url`, or undefined when it is none of these. */
export function connectorPage(url: URL, method: string): Response | undefined {
  const { pathname } = url;
  const page = pathname === CONNECTOR_PAGES.signin ? "signin" : pathname === CONNECTOR_PAGES.callback ? "callback" : undefined;
  if (!page) return undefined;
  if (method !== "GET" && method !== "HEAD") return new Response("Not found\n", { status: 404 });
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  return new Response(html(page, nonce, url.origin), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      // The callback's address carries the code: no other site learns it.
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
