// The developer's side of appOS's popup sign-in (examples/sign-in, "Sign in with a popup"), as plain scripts a sign-in
// page runs inline: appOS's own connector pages (workers/dashboard/connector-pages.ts) and any publisher's site, such
// as nomOS's (it vendors this file in its kit-extras.js). A fix here reaches both.
//
// signinScript, the popup appOS's auth proxy opens: it says ready to its opener, takes "verified app <did> asks" only
// from that opener on one of PROXIES, refuses an app APPS doesn't list (back to the proxy as a no), and calls the page's
// own `verified(did, proxy)` for the rest. That function goes on with `continueTo(did, proxy, state, url)`, which
// keeps the flow for the callback (this tab's sessionStorage) and goes to the provider.
//
// handbackScript, the provider's return on the same origin: it checks the state against the kept flow, takes the code
// out of the address bar, and posts { code, state, redirectUri } (or a no) to the kept proxy's origin only, its opener,
// which hands it to the app it checked.
//
// Each expects `const` values before it (scriptWith): signin: APPS (DID → name), PROXIES (the proxy origins), FLOW (the
// sessionStorage key), and the page's `verified`; handback: FLOW and CALLBACK (this address, the redirect URI). Both
// write to an element with id "status".

export const signinScript = String.raw`
const say = (t) => (document.getElementById("status").textContent = t);
function continueTo(did, proxy, state, url) {
  sessionStorage.setItem(FLOW, JSON.stringify({ state, did, proxy }));
  location.assign(url);
}
const opener = window.opener;
if (!opener) say("Open this page from the app's sign-in button.");
else {
  addEventListener("message", (e) => {
    // Only appOS's proxy, the window that opened this one: it checked the app's origin before it said this.
    if (e.source !== opener || !PROXIES.includes(e.origin)) return;
    const d = e.data;
    if (d?.type !== "appos-auth:request" || typeof d.did !== "string") return;
    if (!APPS[d.did]) {
      say("This app doesn't sign in here.");
      opener.postMessage({ type: "appos-auth:result", did: d.did, error: "rejected" }, e.origin);
      return;
    }
    verified(d.did, e.origin);
  });
  opener.postMessage({ type: "appos-auth:ready" }, "*");
}`;

export const handbackScript = String.raw`
const say = (t) => (document.getElementById("status").textContent = t);
const q = new URLSearchParams(location.search);
let flow = null;
try { flow = JSON.parse(sessionStorage.getItem(FLOW) ?? "null"); } catch {}
sessionStorage.removeItem(FLOW);
// The code leaves the address bar at once.
history.replaceState(null, "", location.pathname);
const opener = window.opener;
if (!flow || q.get("state") !== flow.state) say("This sign-in wasn't started here. Go back to the app and try again.");
else if (!opener) say("The app's window is gone. Go back to the app and sign in again.");
else if (q.get("error") || !q.get("code")) {
  opener.postMessage({ type: "appos-auth:result", did: flow.did, error: q.get("error") === "access_denied" ? "rejected" : "provider-error" }, flow.proxy);
  say("Not signed in. You can close this window.");
  setTimeout(() => window.close(), 600);
} else {
  // To appOS's proxy only, which hands it to the app it checked.
  opener.postMessage({ type: "appos-auth:result", did: flow.did, result: { code: q.get("code"), state: q.get("state"), redirectUri: CALLBACK } }, flow.proxy);
  say("Signed in. You can close this window.");
  setTimeout(() => window.close(), 300);
}`;

/** `source` with each of `values` as a `const` before it, safe inside an inline <script>. */
export function scriptWith(source: string, values: Record<string, unknown>): string {
  return Object.entries(values)
    .map(([k, v]) => `const ${k} = ${JSON.stringify(v).replace(/</g, "\\u003c")};`)
    .concat(source)
    .join("\n");
}
